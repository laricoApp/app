import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import Hls from 'hls.js';
import { LOCAL_IDB_PREFIX, resolveLocalMediaUrl } from '@/utils/localMediaStore';
import { fetchYtmSimilarTracks, loadYtmAuth } from '@/utils/youtubeMusic';
import type { MediaTrack, RepeatMode } from '@/types';

const MEDIA_QUEUE_KEY = 'larico_media_queue_v1';
const MEDIA_VOLUME_KEY = 'larico_media_volume_v1';

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function loadSavedQueue(): MediaTrack[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MEDIA_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MediaTrack[]) : [];
  } catch {
    return [];
  }
}

function loadSavedVolume(): number {
  if (typeof window === 'undefined') return 0.85;
  try {
    const raw = window.localStorage.getItem(MEDIA_VOLUME_KEY);
    const val = raw ? Number(raw) : 0.85;
    return Number.isFinite(val) ? Math.min(1, Math.max(0, val)) : 0.85;
  } catch {
    return 0.85;
  }
}

function describeMediaError(el: HTMLVideoElement | null): string {
  const err = el?.error;
  if (!err) return 'Stream failed to load';
  switch (err.code) {
    case MediaError.MEDIA_ERR_ABORTED:
      return 'Playback aborted';
    case MediaError.MEDIA_ERR_NETWORK:
      return 'Network or CORS error while loading stream';
    case MediaError.MEDIA_ERR_DECODE:
      return 'Audio/video decode error';
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
      return 'Stream format not supported or blocked by CORS/Mixed Content';
    default:
      return err.message || 'Unable to play stream';
  }
}

export function useMediaPlayer() {
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const usedProxyRef = useRef<boolean>(false);
  const triedHlsRef = useRef<boolean>(false);
  const activeObjectUrlRef = useRef<string | null>(null);

  const [queue, setQueue] = useState<MediaTrack[]>(loadSavedQueue);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(() => {
    const saved = loadSavedQueue();
    return saved[0]?.id ?? null;
  });
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [hasVideoTrack, setHasVideoTrack] = useState(false);
  const [volume, setVolumeState] = useState(loadSavedVolume);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('all');
  const [autoplaySimilar, setAutoplaySimilar] = useState(true);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [ytSeekTarget, setYtSeekTarget] = useState<{ seconds: number; seq: number } | null>(null);

  const currentIndex = queue.findIndex((t) => t.id === currentTrackId);
  const currentTrack = currentIndex >= 0 ? queue[currentIndex] : null;

  useEffect(() => {
    try {
      window.localStorage.setItem(MEDIA_QUEUE_KEY, JSON.stringify(queue));
    } catch {
      // Ignore quota errors
    }
  }, [queue]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MEDIA_VOLUME_KEY, String(volume));
    } catch {
      // Ignore quota errors
    }
    if (mediaRef.current) {
      mediaRef.current.volume = isMuted ? 0 : volume;
    }
  }, [volume, isMuted]);

  const destroyHls = useCallback(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  const attachSource = useCallback(
    (url: string, forceHls: boolean, track: MediaTrack, autoplay: boolean) => {
      const el = mediaRef.current;
      if (!el) return;

      destroyHls();
      const isHls =
        forceHls ||
        track.format === 'm3u8' ||
        track.url.split('?')[0].toLowerCase().endsWith('.m3u8');

      if (isHls && Hls.isSupported()) {
        triedHlsRef.current = true;
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(el);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (autoplay) {
            void el.play().catch(() => {
              setIsPlaying(false);
              setIsBuffering(false);
            });
          }
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            if (
              data.type === Hls.ErrorTypes.NETWORK_ERROR &&
              !usedProxyRef.current &&
              isTauriRuntime() &&
              (track.url.startsWith('http://') || track.url.startsWith('https://'))
            ) {
              usedProxyRef.current = true;
              void invoke<number>('get_media_proxy_port')
                .then((port) => {
                  const proxied = `http://127.0.0.1:${port}/stream?url=${encodeURIComponent(track.url)}`;
                  attachSource(proxied, isHls, track, true);
                })
                .catch(() => {
                  setPlaybackError(data.details || 'HLS network error');
                  setIsPlaying(false);
                  setIsBuffering(false);
                });
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            setPlaybackError(data.details || 'HLS stream error');
            setIsPlaying(false);
            setIsBuffering(false);
            destroyHls();
          }
        });
      } else {
        el.src = url;
        el.load();
        if (autoplay) {
          void el.play().catch(() => {
            setIsPlaying(false);
            setIsBuffering(false);
          });
        }
      }

      el.playbackRate = playbackRate;
      el.volume = isMuted ? 0 : volume;
    },
    [destroyHls, isMuted, playbackRate, volume]
  );

  const loadAndPlayTrack = useCallback(
    async (track: MediaTrack, autoplay = true) => {
      const el = mediaRef.current;
      if (!el) return;

      destroyHls();
      usedProxyRef.current = false;
      triedHlsRef.current = false;
      setPlaybackError(null);
      setCurrentTime(0);
      setDuration(track.duration ?? 0);
      setIsLive(false);
      setHasVideoTrack(track.kind === 'video');
      setIsBuffering(autoplay);

      if (track.youtubeVideoId) {
        if (el) {
          el.removeAttribute('src');
        }
        setHasVideoTrack(true);
        setIsLive(false);
        setIsPlaying(autoplay);
        setIsBuffering(false);
        return;
      }

      if (track.url.startsWith(LOCAL_IDB_PREFIX)) {
        try {
          const blobUrl = await resolveLocalMediaUrl(track.url);
          activeObjectUrlRef.current = blobUrl;
          attachSource(blobUrl, false, track, autoplay);
        } catch (err) {
          setIsPlaying(false);
          setIsBuffering(false);
          setPlaybackError(err instanceof Error ? err.message : 'Local file unavailable');
        }
        return;
      }

      // In Tauri, http:// streams are often blocked as mixed content; route directly via local proxy
      if (isTauriRuntime() && track.url.startsWith('http://')) {
        try {
          usedProxyRef.current = true;
          const port = await invoke<number>('get_media_proxy_port');
          const proxied = `http://127.0.0.1:${port}/stream?url=${encodeURIComponent(track.url)}`;
          attachSource(proxied, false, track, autoplay);
          return;
        } catch {
          usedProxyRef.current = false;
        }
      }

      attachSource(track.url, false, track, autoplay);
    },
    [attachSource, destroyHls]
  );

  // Sync when currentTrackId changes
  const lastLoadedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentTrack) {
      destroyHls();
      if (mediaRef.current) {
        mediaRef.current.removeAttribute('src');
      }
      lastLoadedIdRef.current = null;
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setHasVideoTrack(false);
      setPlaybackError(null);
      return;
    }

    if (lastLoadedIdRef.current !== currentTrack.id) {
      const shouldAutoplay = lastLoadedIdRef.current !== null || isPlaying;
      lastLoadedIdRef.current = currentTrack.id;
      void loadAndPlayTrack(currentTrack, shouldAutoplay);
    }
  }, [currentTrack, destroyHls, isPlaying, loadAndPlayTrack]);

  useEffect(() => {
    return () => {
      destroyHls();
    };
  }, [destroyHls]);

  const playTrack = useCallback(
    (trackId: string) => {
      const target = queue.find((t) => t.id === trackId);
      if (!target) return;
      if (currentTrackId === trackId) {
        if (target.youtubeVideoId) {
          setIsPlaying((p) => !p);
          return;
        }
        const el = mediaRef.current;
        if (el) {
          if (el.paused) {
            setPlaybackError(null);
            if (!el.getAttribute('src') && !hlsRef.current) {
              void loadAndPlayTrack(target, true);
            } else {
              void el.play().catch(() => {
                void loadAndPlayTrack(target, true);
              });
            }
          } else {
            el.pause();
          }
        }
        return;
      }
      lastLoadedIdRef.current = null;
      setIsPlaying(true);
      setCurrentTrackId(trackId);
    },
    [currentTrackId, loadAndPlayTrack, queue]
  );

  const togglePlay = useCallback(() => {
    if (!currentTrack) {
      if (queue.length > 0) {
        setIsPlaying(true);
        setCurrentTrackId(queue[0].id);
      }
      return;
    }
    if (currentTrack.youtubeVideoId) {
      setIsPlaying((p) => !p);
      return;
    }
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      setPlaybackError(null);
      if (!el.getAttribute('src') && !hlsRef.current) {
        void loadAndPlayTrack(currentTrack, true);
      } else {
        void el.play().catch(() => {
          void loadAndPlayTrack(currentTrack, true);
        });
      }
    } else {
      el.pause();
    }
  }, [currentTrack, loadAndPlayTrack, queue]);

  const playNext = useCallback(() => {
    if (queue.length === 0) return;
    if (shuffle && queue.length > 1) {
      const candidates = queue.filter((t) => t.id !== currentTrackId);
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      if (pick) {
        lastLoadedIdRef.current = null;
        setIsPlaying(true);
        setCurrentTrackId(pick.id);
      }
      return;
    }
    const nextIdx = currentIndex + 1;
    if (nextIdx < queue.length) {
      lastLoadedIdRef.current = null;
      setIsPlaying(true);
      setCurrentTrackId(queue[nextIdx].id);
    } else if (autoplaySimilar && currentTrack?.youtubeVideoId) {
      const auth = loadYtmAuth();
      if (auth.accessToken || auth.apiKey) {
        void fetchYtmSimilarTracks(currentTrack, auth)
          .then((similar) => {
            if (similar.length > 0) {
              setQueue((prev) => [...prev, ...similar]);
              lastLoadedIdRef.current = null;
              setIsPlaying(true);
              setCurrentTrackId(similar[0].id);
            } else {
              setIsPlaying(false);
            }
          })
          .catch(() => setIsPlaying(false));
        return;
      }
      setIsPlaying(false);
    } else if (repeat === 'all') {
      const first = queue[0];
      if (first.id === currentTrackId) {
        void loadAndPlayTrack(first, true);
      } else {
        lastLoadedIdRef.current = null;
        setIsPlaying(true);
        setCurrentTrackId(first.id);
      }
    } else {
      setIsPlaying(false);
    }
  }, [autoplaySimilar, currentIndex, currentTrack, currentTrackId, loadAndPlayTrack, queue, repeat, shuffle]);

  const playPrevious = useCallback(() => {
    if (queue.length === 0) return;
    if (mediaRef.current && mediaRef.current.currentTime > 3 && !isLive) {
      mediaRef.current.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const prevIdx = currentIndex - 1;
    if (prevIdx >= 0) {
      lastLoadedIdRef.current = null;
      setIsPlaying(true);
      setCurrentTrackId(queue[prevIdx].id);
    } else if (repeat === 'all') {
      const last = queue[queue.length - 1];
      if (last.id === currentTrackId) {
        void loadAndPlayTrack(last, true);
      } else {
        lastLoadedIdRef.current = null;
        setIsPlaying(true);
        setCurrentTrackId(last.id);
      }
    }
  }, [currentIndex, currentTrackId, isLive, loadAndPlayTrack, queue, repeat]);

  const seekTo = useCallback(
    (seconds: number) => {
      if (!Number.isFinite(seconds)) return;
      const clamped = Math.max(0, seconds);
      if (currentTrack?.youtubeVideoId) {
        setYtSeekTarget((prev) => ({ seconds: clamped, seq: (prev?.seq ?? 0) + 1 }));
        setCurrentTime(clamped);
        return;
      }
      const el = mediaRef.current;
      if (!el) return;
      el.currentTime = clamped;
      setCurrentTime(el.currentTime);
    },
    [currentTrack]
  );

  const seekBy = useCallback(
    (deltaSeconds: number) => {
      if (isLive) return;
      if (currentTrack?.youtubeVideoId) {
        const maxDur = duration > 0 ? duration : Infinity;
        const next = Math.min(maxDur, Math.max(0, currentTime + deltaSeconds));
        setYtSeekTarget((prev) => ({ seconds: next, seq: (prev?.seq ?? 0) + 1 }));
        setCurrentTime(next);
        return;
      }
      const el = mediaRef.current;
      if (!el) return;
      const maxDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
      const next = Math.min(maxDur, Math.max(0, el.currentTime + deltaSeconds));
      el.currentTime = next;
      setCurrentTime(next);
    },
    [currentTime, currentTrack, duration, isLive]
  );

  const togglePictureInPicture = useCallback(async () => {
    const el = mediaRef.current as
      | (HTMLVideoElement & {
          webkitSupportsPresentationMode?: (mode: string) => boolean;
          webkitSetPresentationMode?: (mode: string) => void;
          webkitPresentationMode?: string;
        })
      | null;
    if (!el || !hasVideoTrack) return;

    try {
      // Standard W3C Picture-in-Picture (Chrome / Edge / WebView2)
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        return;
      }
      if (document.pictureInPictureEnabled && typeof el.requestPictureInPicture === 'function') {
        await el.requestPictureInPicture();
        return;
      }

      // Safari / macOS WKWebView Picture-in-Picture
      if (
        typeof el.webkitSetPresentationMode === 'function' &&
        (!el.webkitSupportsPresentationMode ||
          el.webkitSupportsPresentationMode('picture-in-picture'))
      ) {
        const nextMode =
          el.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture';
        el.webkitSetPresentationMode(nextMode);
      }
    } catch {
      // Ignore PiP unsupported / user-gesture errors
    }
  }, [hasVideoTrack]);

  const toggleFullscreen = useCallback(async () => {
    const el = mediaRef.current as
      | (HTMLVideoElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
          webkitEnterFullscreen?: () => void;
        })
      | null;
    if (!el || !hasVideoTrack) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
      } else if (typeof el.webkitEnterFullscreen === 'function') {
        el.webkitEnterFullscreen();
      }
    } catch {
      // Ignore fullscreen errors
    }
  }, [hasVideoTrack]);

  const setVolume = useCallback((val: number) => {
    const clamped = Math.min(1, Math.max(0, val));
    setVolumeState(clamped);
    if (clamped > 0) setIsMuted(false);
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
    if (mediaRef.current) {
      mediaRef.current.playbackRate = rate;
    }
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeat((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const addTracks = useCallback(
    (tracks: MediaTrack[], playFirst = false) => {
      if (tracks.length === 0) return;
      setQueue((prev) => [...prev, ...tracks]);
      if (playFirst || !currentTrackId) {
        lastLoadedIdRef.current = null;
        setIsPlaying(playFirst);
        setCurrentTrackId(tracks[0].id);
      }
    },
    [currentTrackId]
  );

  const removeTrack = useCallback(
    (trackId: string) => {
      setQueue((prev) => {
        const idx = prev.findIndex((t) => t.id === trackId);
        const next = prev.filter((t) => t.id !== trackId);
        if (trackId === currentTrackId) {
          const replacement = next[idx] ?? next[idx - 1] ?? null;
          lastLoadedIdRef.current = null;
          setCurrentTrackId(replacement?.id ?? null);
        }
        return next;
      });
    },
    [currentTrackId]
  );

  const toggleFavorite = useCallback((trackId: string) => {
    setQueue((prev) =>
      prev.map((t) => (t.id === trackId ? { ...t, favorite: !t.favorite } : t))
    );
  }, []);

  const clearQueue = useCallback(() => {
    destroyHls();
    setQueue([]);
    setCurrentTrackId(null);
    setIsPlaying(false);
  }, [destroyHls]);

  const updateTrack = useCallback((trackId: string, patch: Partial<MediaTrack>) => {
    setQueue((prev) =>
      prev.map((t) => (t.id === trackId ? { ...t, ...patch } : t))
    );
  }, []);

  const replaceQueue = useCallback(
    (tracks: MediaTrack[], autoplay = true) => {
      destroyHls();
      const cloned = tracks.map((t) => ({ ...t }));
      setQueue(cloned);
      lastLoadedIdRef.current = null;
      if (cloned.length > 0) {
        setIsPlaying(autoplay);
        setCurrentTrackId(cloned[0].id);
      } else {
        setIsPlaying(false);
        setCurrentTrackId(null);
      }
    },
    [destroyHls]
  );

  // HTMLMediaElement event handlers
  const mediaHandlers = {
    onPlay: () => {
      setIsPlaying(true);
      setIsBuffering(false);
      setPlaybackError(null);
    },
    onPause: () => {
      setIsPlaying(false);
    },
    onWaiting: () => {
      setIsBuffering(true);
    },
    onCanPlay: () => {
      setIsBuffering(false);
    },
    onTimeUpdate: () => {
      const el = mediaRef.current;
      if (!el) return;
      setCurrentTime(el.currentTime);
    },
    onLoadedMetadata: () => {
      const el = mediaRef.current;
      if (!el) return;
      const dur = el.duration;
      const live = !Number.isFinite(dur) || dur === Infinity;
      setIsLive(live);
      if (!live && dur > 0) setDuration(dur);
      setHasVideoTrack(el.videoWidth > 0 && el.videoHeight > 0);
    },
    onLoadedData: () => {
      const el = mediaRef.current;
      if (!el) return;
      if (el.videoWidth > 0 && el.videoHeight > 0) {
        setHasVideoTrack(true);
      }
    },
    onResize: () => {
      const el = mediaRef.current;
      if (!el) return;
      setHasVideoTrack(el.videoWidth > 0 && el.videoHeight > 0);
    },
    onEnded: () => {
      if (repeat === 'one' && mediaRef.current) {
        mediaRef.current.currentTime = 0;
        void mediaRef.current.play().catch(() => {});
        return;
      }
      playNext();
    },
    onError: () => {
      const el = mediaRef.current;
      if (!currentTrack || (!el?.getAttribute('src') && !hlsRef.current)) {
        return;
      }

      // 1. In Tauri, retry via local loopback proxy to bypass CORS/Mixed-Content/ICY issues
      if (
        !usedProxyRef.current &&
        isTauriRuntime() &&
        (currentTrack.url.startsWith('http://') || currentTrack.url.startsWith('https://'))
      ) {
        usedProxyRef.current = true;
        setIsBuffering(true);
        void invoke<number>('get_media_proxy_port')
          .then((port) => {
            const proxied = `http://127.0.0.1:${port}/stream?url=${encodeURIComponent(currentTrack.url)}`;
            attachSource(proxied, false, currentTrack, true);
          })
          .catch(() => {
            setIsPlaying(false);
            setIsBuffering(false);
            setPlaybackError(describeMediaError(el));
          });
        return;
      }

      // 2. If extensionless stream failed natively, try HLS via hls.js once
      if (
        !triedHlsRef.current &&
        currentTrack.format === 'stream' &&
        Hls.isSupported()
      ) {
        triedHlsRef.current = true;
        const targetUrl =
          usedProxyRef.current && el?.getAttribute('src')
            ? el.getAttribute('src')!
            : currentTrack.url;
        attachSource(targetUrl, true, currentTrack, true);
        return;
      }

      setIsPlaying(false);
      setIsBuffering(false);
      setPlaybackError(describeMediaError(el));
    }
  };

  // Browser & OS MediaSession API integration (macOS Now Playing, iOS/Android lock screen, Windows SMTC, media keys)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    if (!currentTrack) {
      ms.metadata = null;
      ms.playbackState = 'none';
      try {
        ms.setPositionState();
      } catch {
        // Ignore
      }
      return;
    }

    const artworkUrl = currentTrack.artwork || '/icon-192.png';
    try {
      ms.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist || 'Larico App',
        album: currentTrack.album || currentTrack.group || 'Larico Media Player',
        artwork: [
          { src: artworkUrl, sizes: '96x96' },
          { src: artworkUrl, sizes: '128x128' },
          { src: artworkUrl, sizes: '192x192' },
          { src: artworkUrl, sizes: '256x256' },
          { src: artworkUrl, sizes: '384x384' },
          { src: artworkUrl, sizes: '512x512' }
        ]
      });
    } catch {
      // Ignore MediaMetadata errors
    }

    ms.playbackState = isPlaying ? 'playing' : 'paused';
  }, [currentTrack, isPlaying]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (!currentTrack || isLive || !Number.isFinite(duration) || duration <= 0) {
      try {
        ms.setPositionState();
      } catch {
        // Ignore
      }
      return;
    }
    try {
      ms.setPositionState({
        duration,
        playbackRate,
        position: Math.min(Math.max(0, currentTime), duration)
      });
    } catch {
      // Ignore invalid position state
    }
  }, [currentTrack, currentTime, duration, isLive, playbackRate]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;

    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      [
        'play',
        () => {
          const el = mediaRef.current;
          if (!el) return;
          if (el.paused) {
            togglePlay();
          }
        }
      ],
      ['pause', () => mediaRef.current?.pause()],
      ['previoustrack', () => playPrevious()],
      ['nexttrack', () => playNext()],
      [
        'seekbackward',
        (details) => {
          seekBy(-(details?.seekOffset ?? 10));
        }
      ],
      [
        'seekforward',
        (details) => {
          seekBy(details?.seekOffset ?? 10);
        }
      ],
      [
        'seekto',
        (details) => {
          if (typeof details?.seekTime === 'number') {
            seekTo(details.seekTime);
          }
        }
      ],
      [
        'stop',
        () => {
          if (mediaRef.current) {
            mediaRef.current.pause();
            mediaRef.current.currentTime = 0;
          }
        }
      ]
    ];

    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Action not supported on this platform
      }
    }

    return () => {
      for (const [action] of handlers) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          // Ignore
        }
      }
    };
  }, [playNext, playPrevious, seekBy, seekTo, togglePlay]);

  // Hardware media key fallback (desktop keyboards, remotes, car/Bluetooth HID)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentTrack && queue.length === 0) return;
      switch (e.key) {
        case 'MediaPlayPause':
          e.preventDefault();
          togglePlay();
          break;
        case 'MediaTrackNext':
          e.preventDefault();
          playNext();
          break;
        case 'MediaTrackPrevious':
          e.preventDefault();
          playPrevious();
          break;
        case 'MediaStop':
          e.preventDefault();
          if (mediaRef.current) {
            mediaRef.current.pause();
            mediaRef.current.currentTime = 0;
          }
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTrack, playNext, playPrevious, queue.length, togglePlay]);

  return {
    mediaRef,
    mediaHandlers,
    queue,
    currentTrack,
    currentIndex,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    isLive,
    hasVideoTrack,
    volume,
    isMuted,
    playbackRate,
    shuffle,
    repeat,
    autoplaySimilar,
    playbackError,
    ytSeekTarget,
    setShuffle,
    setAutoplaySimilar,
    setIsPlaying,
    setIsBuffering,
    setCurrentTime,
    setDuration,
    setPlaybackError,
    cycleRepeat,
    playTrack,
    togglePlay,
    playNext,
    playPrevious,
    seekTo,
    seekBy,
    togglePictureInPicture,
    toggleFullscreen,
    setVolume,
    toggleMute,
    setPlaybackRate,
    addTracks,
    removeTrack,
    toggleFavorite,
    clearQueue,
    updateTrack,
    replaceQueue
  };
}
