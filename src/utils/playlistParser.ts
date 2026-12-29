import { invoke } from '@tauri-apps/api/core';
import { resolveYouTubeUrlNoAuth } from '@/utils/youtubeMusic';
import type { MediaKind, MediaSourceFormat, MediaTrack } from '@/types';

async function fetchTextWithFallback(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('mpegurl') && (ct.startsWith('audio/') || ct.startsWith('video/'))) {
        controller.abort();
        throw new Error('BINARY_MEDIA_STREAM');
      }
      return await res.text();
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'BINARY_MEDIA_STREAM') {
      throw err;
    }
    // Fall through to Tauri native fetch if running in desktop app
  } finally {
    clearTimeout(timer);
  }
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return await invoke<string>('fetch_media_text', { url });
  }
  throw new Error('Failed to fetch URL (CORS or network error)');
}

function findUnquotedComma(str: string): number {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ',') {
      return i;
    }
  }
  return -1;
}

function createTrackId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `trk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function detectFormatFromUrl(url: string): MediaSourceFormat {
  const clean = url.split('?')[0].split('#')[0].toLowerCase().trim();
  if (clean.endsWith('.m3u8')) return 'm3u8';
  if (clean.endsWith('.m3u')) return 'm3u';
  if (clean.endsWith('.json')) return 'json';
  if (clean.endsWith('.mp3')) return 'mp3';
  if (clean.endsWith('.aac') || clean.endsWith('.m4a')) return 'aac';
  if (clean.endsWith('.mp4') || clean.endsWith('.m4v') || clean.endsWith('.webm')) return 'mp4';
  return 'stream';
}

export function detectKindFromUrl(url: string, format?: MediaSourceFormat): MediaKind {
  const fmt = format ?? detectFormatFromUrl(url);
  if (fmt === 'mp4') return 'video';
  const clean = url.split('?')[0].toLowerCase();
  if (clean.endsWith('.webm') || clean.endsWith('.mov') || clean.endsWith('.mkv')) {
    return 'video';
  }
  return 'audio';
}

function resolveMaybeRelativeUrl(target: string, baseUrl?: string): string {
  const trimmed = target.trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  if (!baseUrl) return trimmed;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function extractAttr(line: string, attr: string): string | undefined {
  const regex = new RegExp(`${attr}=(?:"([^"]*)"|'([^']*)'|([^\\s,]+))`, 'i');
  const match = line.match(regex);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function splitArtistAndTitle(rawTitle: string): { artist: string; title: string } {
  const cleaned = rawTitle.trim();
  const sepIndex = cleaned.indexOf(' - ');
  if (sepIndex > 0 && sepIndex < cleaned.length - 3) {
    return {
      artist: cleaned.slice(0, sepIndex).trim(),
      title: cleaned.slice(sepIndex + 3).trim()
    };
  }
  return {
    artist: 'Live / Stream',
    title: cleaned || 'Untitled Stream'
  };
}

/**
 * Checks whether an M3U8 text is an actual HLS media/master stream manifest
 * (contains segment or stream tags) rather than a channel/track playlist.
 */
export function isHlsManifest(text: string): boolean {
  return (
    /#EXT-X-STREAM-INF/i.test(text) ||
    /#EXT-X-TARGETDURATION/i.test(text) ||
    /#EXT-X-MEDIA-SEQUENCE/i.test(text)
  );
}

export function parseM3U(content: string, baseUrl?: string): MediaTrack[] {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const tracks: MediaTrack[] = [];
  let pendingMeta: {
    title?: string;
    artist?: string;
    artwork?: string;
    group?: string;
    duration?: number;
  } | null = null;

  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice('#EXTINF:'.length);
      const commaIdx = findUnquotedComma(rest);
      const metaPart = commaIdx >= 0 ? rest.slice(0, commaIdx) : rest;
      const rawTitle = commaIdx >= 0 ? rest.slice(commaIdx + 1).trim() : '';

      const durMatch = metaPart.match(/^(-?\d+(?:\.\d+)?)/);
      const parsedDur = durMatch ? Number(durMatch[1]) : undefined;
      const duration = parsedDur && parsedDur > 0 ? parsedDur : undefined;

      const artwork =
        extractAttr(metaPart, 'tvg-logo') ||
        extractAttr(metaPart, 'logo') ||
        extractAttr(metaPart, 'artwork');
      const group = extractAttr(metaPart, 'group-title') || extractAttr(metaPart, 'group');
      const explicitArtist = extractAttr(metaPart, 'artist');

      const { artist, title } = explicitArtist
        ? { artist: explicitArtist, title: rawTitle || 'Untitled' }
        : splitArtistAndTitle(rawTitle);

      pendingMeta = {
        title,
        artist,
        artwork,
        group,
        duration
      };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    const resolvedUrl = resolveMaybeRelativeUrl(line, baseUrl);
    if (!resolvedUrl) continue;

    const format = detectFormatFromUrl(resolvedUrl);
    const kind = detectKindFromUrl(resolvedUrl, format);
    const fallbackName =
      resolvedUrl.split('/').pop()?.split('?')[0] || 'Untitled Stream';

    tracks.push({
      id: createTrackId(),
      title: pendingMeta?.title || fallbackName,
      artist: pendingMeta?.artist || 'Stream',
      url: resolvedUrl,
      artwork: pendingMeta?.artwork,
      duration: pendingMeta?.duration,
      group: pendingMeta?.group,
      format,
      kind
    });

    pendingMeta = null;
  }

  return tracks;
}

export function parseJsonPlaylist(content: string, baseUrl?: string): MediaTrack[] {
  const parsed = JSON.parse(content) as unknown;
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? ((parsed as Record<string, unknown>).tracks as unknown[]) ??
        ((parsed as Record<string, unknown>).items as unknown[]) ??
        ((parsed as Record<string, unknown>).playlist as unknown[]) ??
        ((parsed as Record<string, unknown>).channels as unknown[]) ??
        []
      : [];

  if (!Array.isArray(list)) return [];

  const tracks: MediaTrack[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const obj = item as Record<string, unknown>;
    const rawUrl =
      (typeof obj.url === 'string' && obj.url) ||
      (typeof obj.src === 'string' && obj.src) ||
      (typeof obj.stream === 'string' && obj.stream) ||
      (typeof obj.streamUrl === 'string' && obj.streamUrl) ||
      '';

    const resolvedUrl = resolveMaybeRelativeUrl(rawUrl, baseUrl);
    if (!resolvedUrl) continue;

    const format = detectFormatFromUrl(resolvedUrl);
    const explicitType =
      typeof obj.type === 'string'
        ? obj.type.toLowerCase()
        : typeof obj.kind === 'string'
          ? obj.kind.toLowerCase()
          : '';
    const kind: MediaKind =
      explicitType === 'video'
        ? 'video'
        : explicitType === 'audio'
          ? 'audio'
          : detectKindFromUrl(resolvedUrl, format);

    const title =
      (typeof obj.title === 'string' && obj.title.trim()) ||
      (typeof obj.name === 'string' && obj.name.trim()) ||
      resolvedUrl.split('/').pop()?.split('?')[0] ||
      'Untitled Track';

    const artist =
      (typeof obj.artist === 'string' && obj.artist.trim()) ||
      (typeof obj.author === 'string' && obj.author.trim()) ||
      'Stream';

    const album = typeof obj.album === 'string' ? obj.album.trim() : undefined;
    const artwork =
      (typeof obj.artwork === 'string' && obj.artwork.trim()) ||
      (typeof obj.cover === 'string' && obj.cover.trim()) ||
      (typeof obj.image === 'string' && obj.image.trim()) ||
      (typeof obj.logo === 'string' && obj.logo.trim()) ||
      undefined;
    const group =
      (typeof obj.group === 'string' && obj.group.trim()) ||
      (typeof obj.genre === 'string' && obj.genre.trim()) ||
      undefined;
    const duration =
      typeof obj.duration === 'number' && Number.isFinite(obj.duration) && obj.duration > 0
        ? obj.duration
        : undefined;

    tracks.push({
      id: createTrackId(),
      title,
      artist,
      album,
      url: resolvedUrl,
      artwork,
      duration,
      group,
      format,
      kind
    });
  }

  return tracks;
}

export function createDirectTrack(
  url: string,
  customTitle?: string,
  customArtist?: string
): MediaTrack {
  const trimmed = url.trim();
  const format = detectFormatFromUrl(trimmed);
  const kind = detectKindFromUrl(trimmed, format);
  const inferredName =
    trimmed.split('/').pop()?.split('?')[0]?.replace(/\.[^.]+$/, '') || 'Direct Stream';

  return {
    id: createTrackId(),
    title: customTitle?.trim() || decodeURIComponent(inferredName),
    artist: customArtist?.trim() || format.toUpperCase(),
    url: trimmed,
    format,
    kind
  };
}

export async function parsePlaylistOrUrl(
  input: string,
  customTitle?: string,
  customArtist?: string
): Promise<{ tracks: MediaTrack[]; error?: string }> {
  const trimmed = input.trim();
  if (!trimmed) {
    return { tracks: [], error: 'Empty input' };
  }

  // Raw JSON playlist pasted
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const tracks = parseJsonPlaylist(trimmed);
      return tracks.length > 0
        ? { tracks }
        : { tracks: [], error: 'No valid tracks found in JSON' };
    } catch {
      return { tracks: [], error: 'Invalid JSON format' };
    }
  }

  // Raw M3U / M3U8 playlist pasted
  if (trimmed.startsWith('#EXTM3U') || trimmed.includes('#EXTINF:')) {
    const tracks = parseM3U(trimmed);
    return tracks.length > 0
      ? { tracks }
      : { tracks: [], error: 'No valid entries found in M3U' };
  }

  // URL input
  if (!/^https?:\/\//i.test(trimmed)) {
    return { tracks: [], error: 'URL must start with http:// or https://' };
  }

  // YouTube / YouTube Music song or live link
  if (
    /youtube\.com|youtu\.be|music\.youtube\.com/i.test(trimmed)
  ) {
    const ytTrack = await resolveYouTubeUrlNoAuth(trimmed);
    if (ytTrack) {
      if (customTitle?.trim()) ytTrack.title = customTitle.trim();
      if (customArtist?.trim()) ytTrack.artist = customArtist.trim();
      return { tracks: [ytTrack] };
    }
  }

  const format = detectFormatFromUrl(trimmed);

  if (format === 'json') {
    try {
      const text = await fetchTextWithFallback(trimmed);
      const tracks = parseJsonPlaylist(text, trimmed);
      return tracks.length > 0
        ? { tracks }
        : { tracks: [], error: 'No valid tracks found in JSON playlist' };
    } catch (err) {
      return { tracks: [], error: `Failed to load JSON playlist: ${String(err)}` };
    }
  }

  if (format === 'm3u') {
    try {
      const text = await fetchTextWithFallback(trimmed);
      const tracks = parseM3U(text, trimmed);
      return tracks.length > 0
        ? { tracks }
        : { tracks: [], error: 'No valid entries found in M3U playlist' };
    } catch (err) {
      return { tracks: [], error: `Failed to load M3U playlist: ${String(err)}` };
    }
  }

  if (format === 'm3u8' || format === 'stream') {
    // An .m3u8 or extensionless URL (like https://iptv.llc) can be a direct stream,
    // an HLS manifest, an M3U channel playlist, or a JSON playlist.
    try {
      const text = await fetchTextWithFallback(trimmed);
      const head = text.trimStart();
      if ((head.startsWith('#EXTM3U') || head.includes('#EXTINF:')) && !isHlsManifest(text)) {
        const tracks = parseM3U(text, trimmed);
        if (tracks.length > 0) return { tracks };
      }
      if (head.startsWith('{') || head.startsWith('[')) {
        try {
          const tracks = parseJsonPlaylist(text, trimmed);
          if (tracks.length > 0) return { tracks };
        } catch {
          // Not valid JSON playlist
        }
      }
      if (isHlsManifest(text)) {
        const track = createDirectTrack(trimmed, customTitle, customArtist);
        track.format = 'm3u8';
        return { tracks: [track] };
      }
    } catch {
      // Binary audio/video stream or CORS-blocked; fall through to direct stream
    }
  }

  return {
    tracks: [createDirectTrack(trimmed, customTitle, customArtist)]
  };
}

export const SAMPLE_DEMO_STREAMS: MediaTrack[] = [
  {
    id: 'demo-hls-bipbop',
    title: 'Apple HLS Test Stream (Audio/Video)',
    artist: 'HLS M3U8 Adaptive',
    album: 'Phase 1 Demo',
    url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
    duration: 600,
    kind: 'video',
    format: 'm3u8',
    group: 'HLS'
  },
  {
    id: 'demo-mp3-soundhelix-1',
    title: 'SoundHelix Song 1',
    artist: 'T. Schürger',
    album: 'Electronic Demo',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
    duration: 372,
    kind: 'audio',
    format: 'mp3',
    group: 'MP3'
  },
  {
    id: 'demo-mp3-soundhelix-2',
    title: 'SoundHelix Song 2',
    artist: 'T. Schürger',
    album: 'Electronic Demo',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
    duration: 425,
    kind: 'audio',
    format: 'mp3',
    group: 'MP3'
  }
];
