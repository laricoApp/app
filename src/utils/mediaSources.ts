import { invoke } from '@tauri-apps/api/core';
import type { MediaServerConnection, MediaTrack } from '@/types';

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function fetchJsonWithFallback<T>(
  url: string,
  headers?: Record<string, string>
): Promise<T> {
  try {
    const res = await fetch(url, { headers });
    if (res.ok) {
      return (await res.json()) as T;
    }
    throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    if (isTauriRuntime() && !headers) {
      const text = await invoke<string>('fetch_media_text', { url });
      return JSON.parse(text) as T;
    }
    throw err;
  }
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// 1. Radio Online (Radio-Browser open directory, no API key required)
// ---------------------------------------------------------------------------

interface RadioBrowserStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  url: string;
  favicon: string;
  country: string;
  tags: string;
  codec: string;
}

export async function searchRadioStations(query: string, limit = 25): Promise<MediaTrack[]> {
  const q = query.trim();
  const endpoint = q
    ? `https://de1.api.radio-browser.info/json/stations/search?name=${encodeURIComponent(q)}&limit=${limit}&hidebroken=true&order=votes&reverse=true`
    : `https://de1.api.radio-browser.info/json/stations/topvote/${limit}`;

  const stations = await fetchJsonWithFallback<RadioBrowserStation[]>(endpoint);
  return stations
    .filter((s) => Boolean(s.url_resolved || s.url))
    .map((s) => {
      const streamUrl = (s.url_resolved || s.url).trim();
      const codec = (s.codec || '').toLowerCase();
      const format = streamUrl.toLowerCase().includes('.m3u8')
        ? 'm3u8'
        : codec.includes('aac')
          ? 'aac'
          : codec.includes('mp3')
            ? 'mp3'
            : 'stream';

      return {
        id: makeId('rad'),
        title: s.name.trim() || 'Radio Station',
        artist: [s.country, s.tags.split(',')[0]].filter(Boolean).join(' · ') || 'Live Radio',
        url: streamUrl,
        artwork: s.favicon?.trim() || undefined,
        kind: 'audio',
        format,
        group: 'Radio'
      };
    });
}

// ---------------------------------------------------------------------------
// 2. Jellyfin
// ---------------------------------------------------------------------------

interface JellyfinItemsResponse {
  Items?: {
    Id: string;
    Name: string;
    Type: string;
    Album?: string;
    Artists?: string[];
    RunTimeTicks?: number;
    ImageTags?: { Primary?: string };
  }[];
}

export async function searchJellyfin(
  conn: MediaServerConnection,
  query: string
): Promise<MediaTrack[]> {
  const base = conn.url.trim().replace(/\/+$/, '');
  const apiKey = encodeURIComponent(conn.secret.trim());
  const searchParam = query.trim() ? `&SearchTerm=${encodeURIComponent(query.trim())}` : '';
  const url = `${base}/Items?IncludeItemTypes=Audio,MusicVideo,Video&Recursive=true&Limit=40${searchParam}&api_key=${apiKey}`;

  const data = await fetchJsonWithFallback<JellyfinItemsResponse>(url);
  const items = data.Items ?? [];

  return items.map((item) => {
    const isVideo = item.Type === 'Video' || item.Type === 'MusicVideo';
    const streamUrl = isVideo
      ? `${base}/Videos/${item.Id}/stream?static=true&api_key=${apiKey}`
      : `${base}/Audio/${item.Id}/stream?static=true&api_key=${apiKey}`;
    const artwork = item.ImageTags?.Primary
      ? `${base}/Items/${item.Id}/Images/Primary?maxWidth=400&api_key=${apiKey}`
      : undefined;

    return {
      id: makeId('jf'),
      title: item.Name,
      artist: item.Artists?.join(', ') || 'Jellyfin',
      album: item.Album,
      url: streamUrl,
      artwork,
      duration: item.RunTimeTicks ? Math.round(item.RunTimeTicks / 10_000_000) : undefined,
      kind: isVideo ? 'video' : 'audio',
      format: isVideo ? 'mp4' : 'stream',
      group: 'Jellyfin'
    };
  });
}

// ---------------------------------------------------------------------------
// 3. Navidrome / Subsonic
// ---------------------------------------------------------------------------

interface SubsonicSong {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverArt?: string;
  suffix?: string;
}

interface SubsonicResponse {
  'subsonic-response'?: {
    status: string;
    error?: { message: string };
    searchResult3?: { song?: SubsonicSong[] };
    randomSongs?: { song?: SubsonicSong[] };
  };
}

export async function searchNavidrome(
  conn: MediaServerConnection,
  query: string
): Promise<MediaTrack[]> {
  const base = conn.url.trim().replace(/\/+$/, '');
  const u = encodeURIComponent((conn.username || '').trim());
  const p = encodeURIComponent(conn.secret.trim());
  const authParams = `u=${u}&p=${p}&v=1.16.1&c=larico&f=json`;
  const q = query.trim();
  const url = q
    ? `${base}/rest/search3.view?${authParams}&query=${encodeURIComponent(q)}&songCount=40&albumCount=0&artistCount=0`
    : `${base}/rest/getRandomSongs.view?${authParams}&size=30`;

  const res = await fetchJsonWithFallback<SubsonicResponse>(url);
  const sub = res['subsonic-response'];
  if (!sub || sub.status !== 'ok') {
    throw new Error(sub?.error?.message || 'Subsonic / Navidrome error');
  }

  const songs = sub.searchResult3?.song ?? sub.randomSongs?.song ?? [];
  return songs.map((song) => {
    const suffix = (song.suffix || '').toLowerCase();
    const format = suffix === 'mp3' ? 'mp3' : suffix === 'aac' || suffix === 'm4a' ? 'aac' : 'stream';
    return {
      id: makeId('nav'),
      title: song.title,
      artist: song.artist || 'Navidrome',
      album: song.album,
      url: `${base}/rest/stream.view?${authParams}&id=${encodeURIComponent(song.id)}`,
      artwork: song.coverArt
        ? `${base}/rest/getCoverArt.view?${authParams}&id=${encodeURIComponent(song.coverArt)}&size=400`
        : undefined,
      duration: song.duration,
      kind: 'audio',
      format,
      group: 'Navidrome'
    };
  });
}

// ---------------------------------------------------------------------------
// 4. Plex
// ---------------------------------------------------------------------------

interface PlexSearchResponse {
  MediaContainer?: {
    Hub?: {
      Metadata?: {
        ratingKey: string;
        title: string;
        grandparentTitle?: string;
        parentTitle?: string;
        type?: string;
        thumb?: string;
        duration?: number;
        Media?: {
          Part?: { key: string }[];
        }[];
      }[];
    }[];
  };
}

export async function searchPlex(
  conn: MediaServerConnection,
  query: string
): Promise<MediaTrack[]> {
  const base = conn.url.trim().replace(/\/+$/, '');
  const token = encodeURIComponent(conn.secret.trim());
  const q = encodeURIComponent(query.trim() || 'a');
  const url = `${base}/hubs/search?query=${q}&limit=30&X-Plex-Token=${token}`;

  const data = await fetchJsonWithFallback<PlexSearchResponse>(url, {
    Accept: 'application/json'
  });

  const tracks: MediaTrack[] = [];
  for (const hub of data.MediaContainer?.Hub ?? []) {
    for (const meta of hub.Metadata ?? []) {
      const partKey = meta.Media?.[0]?.Part?.[0]?.key;
      if (!partKey) continue;
      const isVideo = meta.type === 'movie' || meta.type === 'episode' || meta.type === 'clip';
      tracks.push({
        id: makeId('plex'),
        title: meta.title,
        artist: meta.grandparentTitle || 'Plex',
        album: meta.parentTitle,
        url: `${base}${partKey}?X-Plex-Token=${token}`,
        artwork: meta.thumb ? `${base}${meta.thumb}?X-Plex-Token=${token}` : undefined,
        duration: meta.duration ? Math.round(meta.duration / 1000) : undefined,
        kind: isVideo ? 'video' : 'audio',
        format: isVideo ? 'mp4' : 'stream',
        group: 'Plex'
      });
    }
  }
  return tracks;
}

// ---------------------------------------------------------------------------
// 5. Streaming Platforms (YouTube, SoundCloud, Spotify, Yandex Music, Pandora)
// ---------------------------------------------------------------------------

export interface EmbeddedServiceResult {
  provider: 'youtube' | 'soundcloud' | 'spotify' | 'yandex' | 'pandora';
  title: string;
  author: string;
  thumbnail?: string;
  embedUrl?: string;
  externalUrl: string;
}

function extractYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace('/', '') || null;
    }
    if (u.searchParams.get('v')) {
      return u.searchParams.get('v');
    }
    const parts = u.pathname.split('/').filter(Boolean);
    if ((parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
      return parts[1];
    }
  } catch {
    // Ignore
  }
  return null;
}

function extractSpotifyEmbedUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (!u.hostname.includes('spotify.com')) return null;
    if (u.pathname.startsWith('/embed/')) return rawUrl;
    return `https://open.spotify.com/embed${u.pathname}`;
  } catch {
    return null;
  }
}

export async function resolveStreamingServiceUrl(
  provider: EmbeddedServiceResult['provider'],
  rawUrl: string
): Promise<EmbeddedServiceResult> {
  const cleanUrl = rawUrl.trim();

  if (provider === 'youtube') {
    const ytId = extractYouTubeId(cleanUrl);
    const embedUrl = ytId
      ? `https://www.youtube.com/embed/${ytId}?autoplay=1`
      : undefined;
    try {
      const oembed = await fetchJsonWithFallback<{
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      }>(`https://www.youtube.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`);
      return {
        provider,
        title: oembed.title || 'YouTube Media',
        author: oembed.author_name || 'YouTube',
        thumbnail: oembed.thumbnail_url,
        embedUrl,
        externalUrl: cleanUrl
      };
    } catch {
      return {
        provider,
        title: 'YouTube Media',
        author: 'YouTube',
        embedUrl,
        externalUrl: cleanUrl
      };
    }
  }

  if (provider === 'soundcloud') {
    const embedUrl = `https://w.soundcloud.com/player/?url=${encodeURIComponent(cleanUrl)}&auto_play=true&visual=true`;
    try {
      const oembed = await fetchJsonWithFallback<{
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      }>(`https://soundcloud.com/oembed?url=${encodeURIComponent(cleanUrl)}&format=json`);
      return {
        provider,
        title: oembed.title || 'SoundCloud Track',
        author: oembed.author_name || 'SoundCloud',
        thumbnail: oembed.thumbnail_url,
        embedUrl,
        externalUrl: cleanUrl
      };
    } catch {
      return {
        provider,
        title: 'SoundCloud Track',
        author: 'SoundCloud',
        embedUrl,
        externalUrl: cleanUrl
      };
    }
  }

  if (provider === 'spotify') {
    const embedUrl = extractSpotifyEmbedUrl(cleanUrl) ?? undefined;
    try {
      const oembed = await fetchJsonWithFallback<{
        title?: string;
        thumbnail_url?: string;
      }>(`https://open.spotify.com/oembed?url=${encodeURIComponent(cleanUrl)}`);
      return {
        provider,
        title: oembed.title || 'Spotify',
        author: 'Spotify',
        thumbnail: oembed.thumbnail_url,
        embedUrl,
        externalUrl: cleanUrl
      };
    } catch {
      return {
        provider,
        title: 'Spotify',
        author: 'Spotify',
        embedUrl,
        externalUrl: cleanUrl
      };
    }
  }

  return {
    provider,
    title: provider === 'yandex' ? 'Yandex Music' : 'Pandora',
    author: provider === 'yandex' ? 'Yandex Music' : 'Pandora',
    externalUrl: cleanUrl
  };
}
