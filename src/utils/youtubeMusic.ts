import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { MediaTrack } from '@/types';

const YTM_STORAGE_KEY = 'larico_ytm_auth_v1';
const YTM_OAUTH_STATE_KEY = 'larico_ytm_oauth_state';
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes to protect daily 10k API quota

export interface YtmAuthState {
  clientId: string;
  apiKey: string;
  accessToken: string;
  userEmail?: string;
}

export interface YtmPlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
  thumbnail?: string;
}

export interface YtmChannelInfo {
  id: string;
  title: string;
  customUrl?: string;
  thumbnail?: string;
}

export class YtmApiError extends Error {
  status: number;
  code: 'unauthorized' | 'quota_exceeded' | 'rate_limited' | 'api_error';

  constructor(
    message: string,
    status: number,
    code: 'unauthorized' | 'quota_exceeded' | 'rate_limited' | 'api_error'
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const responseCache = new Map<string, { data: unknown; expiresAt: number }>();
const inFlightMap = new Map<string, Promise<unknown>>();

export function invalidateYtmCache(prefix?: string): void {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.startsWith(prefix)) {
      responseCache.delete(key);
    }
  }
}

export function loadYtmAuth(): YtmAuthState {
  if (typeof window === 'undefined') {
    return { clientId: '', apiKey: '', accessToken: '' };
  }
  try {
    const raw = window.localStorage.getItem(YTM_STORAGE_KEY);
    if (!raw) return { clientId: '', apiKey: '', accessToken: '' };
    const parsed = JSON.parse(raw) as Partial<YtmAuthState>;
    return {
      clientId: parsed.clientId ?? '',
      apiKey: parsed.apiKey ?? '',
      accessToken: parsed.accessToken ?? '',
      userEmail: parsed.userEmail
    };
  } catch {
    return { clientId: '', apiKey: '', accessToken: '' };
  }
}

export function saveYtmAuth(state: YtmAuthState): void {
  try {
    window.localStorage.setItem(YTM_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace('/', '').split('/')[0] || null;
    }
    const v = u.searchParams.get('v');
    if (v) return v;
    const parts = u.pathname.split('/').filter(Boolean);
    if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
      return parts[1];
    }
  } catch {
    // Ignore
  }
  return null;
}

export function makeYouTubeTrack(params: {
  videoId: string;
  title: string;
  artist: string;
  thumbnail?: string;
  album?: string;
  duration?: number;
}): MediaTrack {
  return {
    id: `ytm_${params.videoId}_${Math.random().toString(36).slice(2, 6)}`,
    title: params.title,
    artist: params.artist,
    album: params.album,
    url: `https://music.youtube.com/watch?v=${params.videoId}`,
    artwork:
      params.thumbnail || `https://i.ytimg.com/vi/${params.videoId}/hqdefault.jpg`,
    duration: params.duration,
    kind: 'video',
    format: 'stream',
    group: 'YouTube Music',
    youtubeVideoId: params.videoId
  };
}

function generateOAuthState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function startYouTubeGoogleSignIn(clientId: string): Promise<void> {
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new Error('Google OAuth Client ID is required');
  }

  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const redirectUri = isTauri
    ? 'http://127.0.0.1:17420/'
    : `${window.location.origin}${window.location.pathname}`;

  let state = generateOAuthState();
  if (isTauri) {
    window.localStorage.setItem('larico_pending_oauth_provider', 'youtube');
    state = await invoke<string>('start_oauth_loopback');
  } else {
    try {
      window.sessionStorage.setItem(YTM_OAUTH_STATE_KEY, state);
    } catch {
      // Ignore
    }
  }

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', cleanId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/youtube');
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'consent select_account');

  if (isTauri) {
    await openUrl(authUrl.toString());
    return;
  }

  window.location.assign(authUrl.toString());
}

export async function revokeYouTubeGoogleToken(token: string): Promise<void> {
  if (!token) return;
  invalidateYtmCache();
  try {
    await fetch(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`,
      { method: 'POST' }
    );
  } catch {
    // Best-effort revocation
  }
}

function parseIsoDuration(iso?: string): number | undefined {
  if (!iso) return undefined;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return undefined;
  const h = Number(m[1] || 0);
  const min = Number(m[2] || 0);
  const s = Number(m[3] || 0);
  const total = h * 3600 + min * 60 + s;
  return total > 0 ? total : undefined;
}

async function ytApiFetch<T>(
  path: string,
  auth: { accessToken?: string; apiKey?: string },
  init?: RequestInit,
  cacheTtlMs = 0
): Promise<T> {
  const isGet = !init?.method || init.method.toUpperCase() === 'GET';
  const cacheKey = `${auth.accessToken ? 'tok' : 'key'}:${path}`;

  if (isGet && cacheTtlMs > 0) {
    const hit = responseCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data as T;
    }
    const existingFlight = inFlightMap.get(cacheKey);
    if (existingFlight) {
      return (await existingFlight) as T;
    }
  }

  const run = async (): Promise<T> => {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    const headers: Record<string, string> = {
      ...(init?.headers as Record<string, string> | undefined)
    };

    if (auth.accessToken) {
      headers.Authorization = `Bearer ${auth.accessToken}`;
    } else if (auth.apiKey) {
      url.searchParams.set('key', auth.apiKey);
    } else {
      throw new YtmApiError(
        'Sign in with Google or provide a YouTube Data API key',
        401,
        'unauthorized'
      );
    }

    const res = await fetch(url.toString(), { ...init, headers });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      const lower = txt.toLowerCase();
      if (res.status === 401) {
        invalidateYtmCache();
        throw new YtmApiError('Google session expired. Please sign in again.', 401, 'unauthorized');
      }
      if (res.status === 403 && lower.includes('quota')) {
        throw new YtmApiError('YouTube API daily quota exceeded. Try again later.', 403, 'quota_exceeded');
      }
      if (res.status === 429) {
        throw new YtmApiError('Rate limited by YouTube API. Slowing down requests.', 429, 'rate_limited');
      }
      throw new YtmApiError(`YouTube API ${res.status}: ${txt.slice(0, 140)}`, res.status, 'api_error');
    }

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as T) : (undefined as T);

    if (isGet && cacheTtlMs > 0) {
      responseCache.set(cacheKey, {
        data: parsed,
        expiresAt: Date.now() + cacheTtlMs
      });
    }
    return parsed;
  };

  if (isGet && cacheTtlMs > 0) {
    const promise = run().finally(() => {
      inFlightMap.delete(cacheKey);
    });
    inFlightMap.set(cacheKey, promise);
    return await promise;
  }

  return await run();
}

interface YtVideoItem {
  id: string | { videoId?: string };
  snippet?: {
    title?: string;
    channelTitle?: string;
    thumbnails?: { high?: { url?: string }; medium?: { url?: string }; default?: { url?: string } };
    resourceId?: { videoId?: string };
  };
  contentDetails?: {
    duration?: string;
  };
}

function mapYtItemsToTracks(items: YtVideoItem[]): MediaTrack[] {
  const tracks: MediaTrack[] = [];
  for (const item of items) {
    const videoId =
      item.snippet?.resourceId?.videoId ||
      (typeof item.id === 'string' ? item.id : item.id?.videoId) ||
      '';
    if (!videoId) continue;
    const sn = item.snippet;
    const thumb =
      sn?.thumbnails?.high?.url ||
      sn?.thumbnails?.medium?.url ||
      sn?.thumbnails?.default?.url;
    tracks.push(
      makeYouTubeTrack({
        videoId,
        title: sn?.title || 'YouTube Track',
        artist: sn?.channelTitle || 'YouTube Music',
        thumbnail: thumb,
        duration: parseIsoDuration(item.contentDetails?.duration)
      })
    );
  }
  return tracks;
}

export async function fetchYtmMyChannels(auth: YtmAuthState): Promise<YtmChannelInfo[]> {
  const data = await ytApiFetch<{
    items?: {
      id: string;
      snippet?: {
        title?: string;
        customUrl?: string;
        thumbnails?: { default?: { url?: string }; medium?: { url?: string } };
      };
    }[];
  }>('channels?part=snippet&mine=true&maxResults=25', auth, undefined, DEFAULT_CACHE_TTL_MS);

  return (data.items ?? []).map((ch) => ({
    id: ch.id,
    title: ch.snippet?.title || 'YouTube Channel',
    customUrl: ch.snippet?.customUrl,
    thumbnail: ch.snippet?.thumbnails?.default?.url || ch.snippet?.thumbnails?.medium?.url
  }));
}

export async function fetchYtmDiscoverFeed(auth: YtmAuthState): Promise<MediaTrack[]> {
  const data = await ytApiFetch<{ items?: YtVideoItem[] }>(
    'videos?part=snippet,contentDetails&chart=mostPopular&videoCategoryId=10&maxResults=25',
    auth,
    undefined,
    DEFAULT_CACHE_TTL_MS * 2
  );
  return mapYtItemsToTracks(data.items ?? []);
}

export async function searchYtmTracks(
  query: string,
  auth: YtmAuthState
): Promise<MediaTrack[]> {
  const data = await ytApiFetch<{ items?: YtVideoItem[] }>(
    `search?part=snippet&type=video&videoCategoryId=10&maxResults=20&q=${encodeURIComponent(query.trim())}`,
    auth,
    undefined,
    DEFAULT_CACHE_TTL_MS
  );
  return mapYtItemsToTracks(data.items ?? []);
}

export async function fetchYtmLikedMusic(auth: YtmAuthState): Promise<MediaTrack[]> {
  const data = await ytApiFetch<{ items?: YtVideoItem[] }>(
    'videos?part=snippet,contentDetails&myRating=like&maxResults=30',
    auth,
    undefined,
    DEFAULT_CACHE_TTL_MS
  );
  return mapYtItemsToTracks(data.items ?? []);
}

export async function fetchYtmPlaylists(auth: YtmAuthState): Promise<YtmPlaylistSummary[]> {
  const data = await ytApiFetch<{
    items?: {
      id: string;
      snippet?: {
        title?: string;
        thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
      };
      contentDetails?: { itemCount?: number };
    }[];
  }>(
    'playlists?part=snippet,contentDetails&mine=true&maxResults=30',
    auth,
    undefined,
    DEFAULT_CACHE_TTL_MS
  );

  return (data.items ?? []).map((p) => ({
    id: p.id,
    title: p.snippet?.title || 'Playlist',
    itemCount: p.contentDetails?.itemCount ?? 0,
    thumbnail: p.snippet?.thumbnails?.medium?.url || p.snippet?.thumbnails?.default?.url
  }));
}

export async function fetchYtmPlaylistItems(
  playlistId: string,
  auth: YtmAuthState
): Promise<MediaTrack[]> {
  const data = await ytApiFetch<{ items?: YtVideoItem[] }>(
    `playlistItems?part=snippet&playlistId=${encodeURIComponent(playlistId)}&maxResults=50`,
    auth,
    undefined,
    DEFAULT_CACHE_TTL_MS
  );
  return mapYtItemsToTracks(data.items ?? []);
}

export async function createYtmPlaylist(
  title: string,
  auth: YtmAuthState,
  privacyStatus: 'private' | 'unlisted' | 'public' = 'private'
): Promise<YtmPlaylistSummary> {
  const data = await ytApiFetch<{
    id: string;
    snippet?: { title?: string };
  }>('playlists?part=snippet,status', auth, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snippet: { title: title.trim() || 'Larico Music Playlist' },
      status: { privacyStatus }
    })
  });
  invalidateYtmCache('tok:playlists');
  return {
    id: data.id,
    title: data.snippet?.title || title,
    itemCount: 0
  };
}

export async function rateYtmVideo(
  videoId: string,
  rating: 'like' | 'dislike' | 'none',
  auth: YtmAuthState
): Promise<void> {
  await ytApiFetch<void>(
    `videos/rate?id=${encodeURIComponent(videoId)}&rating=${rating}`,
    auth,
    { method: 'POST' }
  );
  invalidateYtmCache('tok:videos?part=snippet,contentDetails&myRating=like');
}

export async function addYtmVideoToPlaylist(
  playlistId: string,
  videoId: string,
  auth: YtmAuthState
): Promise<void> {
  await ytApiFetch<void>('playlistItems?part=snippet', auth, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snippet: {
        playlistId,
        resourceId: {
          kind: 'youtube#video',
          videoId
        }
      }
    })
  });
  invalidateYtmCache(`tok:playlistItems?part=snippet&playlistId=${encodeURIComponent(playlistId)}`);
  invalidateYtmCache('tok:playlists');
}

export async function fetchYtmSimilarTracks(
  seedTrack: MediaTrack,
  auth: YtmAuthState
): Promise<MediaTrack[]> {
  const q = `${seedTrack.artist} ${seedTrack.title}`.trim();
  const tracks = await searchYtmTracks(q, auth);
  return tracks.filter((t) => t.youtubeVideoId !== seedTrack.youtubeVideoId).slice(0, 8);
}

export async function resolveYouTubeUrlNoAuth(rawUrl: string): Promise<MediaTrack | null> {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) return null;
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`
    );
    if (res.ok) {
      const data = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return makeYouTubeTrack({
        videoId,
        title: data.title || 'YouTube Music',
        artist: data.author_name || 'YouTube',
        thumbnail: data.thumbnail_url
      });
    }
  } catch {
    // Fallback
  }
  return makeYouTubeTrack({
    videoId,
    title: 'YouTube Music',
    artist: 'YouTube'
  });
}
