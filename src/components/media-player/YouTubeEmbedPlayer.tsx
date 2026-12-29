import { useEffect, useRef } from 'react';

interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  loadVideoById: (videoId: string) => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement,
        opts: {
          videoId: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (e: { target: YTPlayer }) => void;
            onStateChange?: (e: { data: number; target: YTPlayer }) => void;
            onError?: () => void;
          };
        }
      ) => YTPlayer;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

export interface YouTubeEmbedPlayerProps {
  videoId: string;
  isPlaying: boolean;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  seekTarget: { seconds: number; seq: number } | null;
  className?: string;
  onPlaying: () => void;
  onPaused: () => void;
  onBuffering: () => void;
  onProgress: (currentTime: number, duration: number) => void;
  onEnded: () => void;
  onError: () => void;
}

export function YouTubeEmbedPlayer({
  videoId,
  isPlaying,
  volume,
  isMuted,
  playbackRate,
  seekTarget,
  className,
  onPlaying,
  onPaused,
  onBuffering,
  onProgress,
  onEnded,
  onError
}: YouTubeEmbedPlayerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const readyRef = useRef(false);
  const callbacksRef = useRef({
    onPlaying,
    onPaused,
    onBuffering,
    onProgress,
    onEnded,
    onError
  });
  callbacksRef.current = {
    onPlaying,
    onPaused,
    onBuffering,
    onProgress,
    onEnded,
    onError
  };

  useEffect(() => {
    let cancelled = false;
    readyRef.current = false;

    void loadYouTubeIframeApi().then(() => {
      if (cancelled || !hostRef.current || !window.YT?.Player) return;

      const mountNode = document.createElement('div');
      hostRef.current.innerHTML = '';
      hostRef.current.appendChild(mountNode);

      const player = new window.YT.Player(mountNode, {
        videoId,
        playerVars: {
          autoplay: isPlaying ? 1 : 0,
          controls: 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            readyRef.current = true;
            e.target.setVolume(Math.round(volume * 100));
            if (isMuted) e.target.mute();
            else e.target.unMute();
            e.target.setPlaybackRate(playbackRate);
            if (isPlaying) e.target.playVideo();
          },
          onStateChange: (e) => {
            const st = e.data;
            if (st === 1) callbacksRef.current.onPlaying();
            else if (st === 2) callbacksRef.current.onPaused();
            else if (st === 3) callbacksRef.current.onBuffering();
            else if (st === 0) callbacksRef.current.onEnded();
          },
          onError: () => {
            callbacksRef.current.onError();
          }
        }
      });
      playerRef.current = player;
    });

    const interval = window.setInterval(() => {
      if (!readyRef.current || !playerRef.current) return;
      try {
        const cur = playerRef.current.getCurrentTime();
        const dur = playerRef.current.getDuration();
        if (Number.isFinite(cur)) {
          callbacksRef.current.onProgress(cur, Number.isFinite(dur) ? dur : 0);
        }
      } catch {
        // Ignore while unmounting
      }
    }, 500);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      readyRef.current = false;
      try {
        playerRef.current?.destroy();
      } catch {
        // Ignore
      }
      playerRef.current = null;
    };
    // Re-initialize only when videoId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  useEffect(() => {
    if (!readyRef.current || !playerRef.current) return;
    if (isPlaying) playerRef.current.playVideo();
    else playerRef.current.pauseVideo();
  }, [isPlaying]);

  useEffect(() => {
    if (!readyRef.current || !playerRef.current) return;
    playerRef.current.setVolume(Math.round(volume * 100));
    if (isMuted) playerRef.current.mute();
    else playerRef.current.unMute();
  }, [volume, isMuted]);

  useEffect(() => {
    if (!readyRef.current || !playerRef.current) return;
    try {
      playerRef.current.setPlaybackRate(playbackRate);
    } catch {
      // Ignore
    }
  }, [playbackRate]);

  useEffect(() => {
    if (!seekTarget || !readyRef.current || !playerRef.current) return;
    playerRef.current.seekTo(seekTarget.seconds, true);
  }, [seekTarget]);

  return <div ref={hostRef} className={className} />;
}
