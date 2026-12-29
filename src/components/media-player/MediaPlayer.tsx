import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  ChevronRight,
  Disc3,
  Download,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Maximize2,
  Music,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow, { continuous } from '@number-flow/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import SpotlightCard from '@/components/react-bits/SpotlightCard';
import { useToast } from '@/components/ui/ToastProvider';
import { useMediaLibrary } from '@/hooks/useMediaLibrary';
import { useMediaPlayer } from '@/hooks/useMediaPlayer';
import { getTranslations } from '@/i18n/translations';
import { LOCAL_IDB_PREFIX, saveLocalMediaFile } from '@/utils/localMediaStore';
import { loadYtmAuth, rateYtmVideo } from '@/utils/youtubeMusic';
import { MediaSourcesPanel } from './MediaSourcesPanel';
import { YouTubeEmbedPlayer } from './YouTubeEmbedPlayer';
import {
  createDirectTrack,
  parseJsonPlaylist,
  parseM3U,
  parsePlaylistOrUrl,
  SAMPLE_DEMO_STREAMS
} from '@/utils/playlistParser';
import type { Locale, MediaKind, MediaTrack } from '@/types';
import styles from './MediaPlayer.module.css';

export interface MediaPlayerProps {
  locale: Locale;
  resolvedTheme: 'light' | 'dark';
  mediaPlayer: ReturnType<typeof useMediaPlayer>;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export function MediaPlayer({ locale, resolvedTheme, mediaPlayer }: MediaPlayerProps) {
  const t = getTranslations(locale).mediaPlayer;
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playlistFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderFileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    mediaRef,
    mediaHandlers,
    queue,
    currentTrack,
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
  } = mediaPlayer;

  const {
    folders,
    playlists,
    createFolder,
    renameFolder,
    deleteFolder,
    createPlaylist,
    saveTrackToPlaylist,
    addTracksToPlaylist,
    updatePlaylistTrack,
    removeTrackFromPlaylist,
    deletePlaylist,
    getFolderPath,
    getFolderLabel
  } = useMediaLibrary();

  const [rightTab, setRightTab] = useState<'queue' | 'playlists' | 'sources'>('queue');
  const [viewMode, setViewMode] = useState<'music' | 'video'>('music');
  const [searchQuery, setSearchQuery] = useState('');

  // Edit track modal state
  const [editingTarget, setEditingTarget] = useState<{
    track: MediaTrack;
    playlistId?: string;
  } | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editArtist, setEditArtist] = useState('');
  const [editAlbum, setEditAlbum] = useState('');
  const [editGroup, setEditGroup] = useState('');
  const [editArtwork, setEditArtwork] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [editKind, setEditKind] = useState<MediaKind>('audio');

  // Save track / queue to playlist modal state
  const [saveModalMode, setSaveModalMode] = useState<
    { type: 'track'; track: MediaTrack } | { type: 'queue' } | null
  >(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('');
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [newPlaylistFolderId, setNewPlaylistFolderId] = useState<string>('');
  const [inlineFolderName, setInlineFolderName] = useState('');

  // Library folder navigation & create-folder modal
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderNameInput, setFolderNameInput] = useState('');

  // Destination for Add URL / Playlist modal
  const [addDestType, setAddDestType] = useState<'queue' | 'existing-playlist' | 'new-playlist'>('queue');
  const [addTargetPlaylistId, setAddTargetPlaylistId] = useState<string>('');
  const [addTargetFolderId, setAddTargetFolderId] = useState<string>('');
  const [addNewPlaylistName, setAddNewPlaylistName] = useState<string>('');
  const [addInlineFolderName, setAddInlineFolderName] = useState<string>('');

  const [ytRating, setYtRating] = useState<'like' | 'dislike' | 'none'>('none');

  // Auto-switch between Video Player and Audio/Music Player based on the active stream
  useEffect(() => {
    setViewMode(hasVideoTrack && !currentTrack?.youtubeVideoId ? 'video' : 'music');
    setYtRating('none');
  }, [currentTrack?.id, currentTrack?.youtubeVideoId, hasVideoTrack]);

  const handleRateYouTube = async (rating: 'like' | 'dislike') => {
    if (!currentTrack?.youtubeVideoId) return;
    const auth = loadYtmAuth();
    if (!auth.accessToken) {
      showToast({
        variant: 'warning',
        title: 'Google Sign-In required',
        description: 'Sign in via Sources → YouTube / YT Music to rate songs.'
      });
      return;
    }
    const next = ytRating === rating ? 'none' : rating;
    setYtRating(next);
    try {
      await rateYtmVideo(currentTrack.youtubeVideoId, next, auth);
      showToast({
        variant: 'success',
        title: next === 'like' ? 'Added to Liked Music' : next === 'dislike' ? 'Disliked' : 'Rating cleared'
      });
    } catch (err) {
      showToast({ variant: 'error', title: 'YouTube API Error', description: String(err) });
    }
  };
  const [selectedGroup, setSelectedGroup] = useState<string>('__all__');
  const [modalOpen, setModalOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customArtist, setCustomArtist] = useState('');
  const [parsing, setParsing] = useState(false);

  const spotlightColor =
    resolvedTheme === 'dark' ? 'rgba(129, 120, 242, 0.24)' : 'rgba(91, 80, 214, 0.14)';

  const groups = useMemo(() => {
    const set = new Set<string>();
    for (const track of queue) {
      if (track.group) set.add(track.group);
    }
    return Array.from(set);
  }, [queue]);

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return queue.filter((track) => {
      if (selectedGroup !== '__all__' && track.group !== selectedGroup) return false;
      if (!q) return true;
      return (
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        (track.group?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [queue, searchQuery, selectedGroup]);

  const showVideoSurface = viewMode === 'video' && hasVideoTrack && Boolean(currentTrack);
  const progressMax = !isLive && duration > 0 ? Math.max(duration, currentTime) : 100;
  const progressValue = !isLive && duration > 0 ? Math.min(currentTime, progressMax) : 0;

  const openAddModal = (override?: {
    type: 'queue' | 'existing-playlist' | 'new-playlist';
    folderId?: string | null;
    playlistId?: string;
  }) => {
    if (override) {
      setAddDestType(override.type);
      setAddTargetFolderId(override.folderId ?? '');
      setAddTargetPlaylistId(override.playlistId ?? playlists[0]?.id ?? '');
    } else if (rightTab === 'playlists' && activePlaylistId) {
      setAddDestType('existing-playlist');
      setAddTargetPlaylistId(activePlaylistId);
      setAddTargetFolderId(currentFolderId ?? '');
    } else if (rightTab === 'playlists' && currentFolderId) {
      setAddDestType('new-playlist');
      setAddTargetFolderId(currentFolderId);
      setAddTargetPlaylistId(playlists[0]?.id ?? '');
    } else {
      setAddDestType('queue');
      setAddTargetFolderId(currentFolderId ?? '');
      setAddTargetPlaylistId(playlists[0]?.id ?? '');
    }
    setAddNewPlaylistName('');
    setAddInlineFolderName('');
    setModalOpen(true);
  };

  const handleCreateAddInlineFolder = () => {
    const clean = addInlineFolderName.trim();
    if (!clean) return;
    const created = createFolder(clean, addTargetFolderId || null);
    setAddTargetFolderId(created.id);
    setAddInlineFolderName('');
  };

  const inferPlaylistNameFromInput = (raw: string): string => {
    const trimmed = raw.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const u = new URL(trimmed);
        return u.hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
    }
    return `Playlist ${playlists.length + 1}`;
  };

  const handleAddSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) {
      showToast({ variant: 'warning', title: t.invalidInput });
      return;
    }

    setParsing(true);
    try {
      const result = await parsePlaylistOrUrl(inputText, customTitle, customArtist);
      if (result.error || result.tracks.length === 0) {
        showToast({
          variant: 'error',
          title: t.invalidInput,
          description: result.error
        });
        return;
      }

      if (addDestType === 'existing-playlist' && addTargetPlaylistId) {
        addTracksToPlaylist(addTargetPlaylistId, result.tracks);
        const target = playlists.find((p) => p.id === addTargetPlaylistId);
        showToast({
          variant: 'success',
          title: t.trackSavedToast,
          description: `${result.tracks.length} → ${target?.name ?? 'Playlist'}`
        });
      } else if (addDestType === 'new-playlist') {
        const name = addNewPlaylistName.trim() || inferPlaylistNameFromInput(inputText);
        const created = createPlaylist(name, addTargetFolderId || null, result.tracks);
        showToast({
          variant: 'success',
          title: t.playlistSavedToast,
          description: `${created.name} (${result.tracks.length})`
        });
      } else {
        addTracks(result.tracks, queue.length === 0);
        showToast({
          variant: 'success',
          title: t.addedToast,
          description: `${result.tracks.length} ${result.tracks.length === 1 ? 'track' : 'tracks'}`
        });
      }

      setInputText('');
      setCustomTitle('');
      setCustomArtist('');
      setModalOpen(false);
    } finally {
      setParsing(false);
    }
  };

  const importFilesAsTracks = async (files: FileList): Promise<MediaTrack[]> => {
    const imported: MediaTrack[] = [];
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.m3u') || lower.endsWith('.m3u8')) {
        const text = await file.text();
        imported.push(...parseM3U(text));
      } else if (lower.endsWith('.json')) {
        try {
          const text = await file.text();
          imported.push(...parseJsonPlaylist(text));
        } catch {
          showToast({ variant: 'error', title: t.invalidInput, description: file.name });
        }
      } else if (
        lower.endsWith('.mp3') ||
        lower.endsWith('.aac') ||
        lower.endsWith('.m4a') ||
        lower.endsWith('.mp4') ||
        lower.endsWith('.webm') ||
        lower.endsWith('.wav') ||
        lower.endsWith('.ogg') ||
        lower.endsWith('.flac')
      ) {
        const persistentUrl = await saveLocalMediaFile(file);
        const cleanName = file.name.replace(/\.[^.]+$/, '');
        const track = createDirectTrack(persistentUrl, cleanName, 'Local Audio');
        track.kind = lower.endsWith('.mp4') || lower.endsWith('.webm') ? 'video' : 'audio';
        track.format = lower.endsWith('.mp3')
          ? 'mp3'
          : lower.endsWith('.aac') || lower.endsWith('.m4a')
            ? 'aac'
            : lower.endsWith('.mp4') || lower.endsWith('.webm')
              ? 'mp4'
              : 'stream';
        imported.push(track);
      }
    }
    return imported;
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const imported = await importFilesAsTracks(files);
    e.target.value = '';

    if (imported.length > 0) {
      addTracks(imported, queue.length === 0);
      showToast({
        variant: 'success',
        title: t.addedToast,
        description: `${imported.length} ${imported.length === 1 ? 'track' : 'tracks'}`
      });
    } else {
      showToast({ variant: 'warning', title: t.invalidInput });
    }
  };

  const handlePlaylistFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !activePlaylist) return;
    const imported = await importFilesAsTracks(files);
    e.target.value = '';

    if (imported.length > 0) {
      addTracksToPlaylist(activePlaylist.id, imported);
      showToast({
        variant: 'success',
        title: t.trackSavedToast,
        description: `${imported.length} → ${activePlaylist.name}`
      });
    } else {
      showToast({ variant: 'warning', title: t.invalidInput });
    }
  };

  const handleFolderFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const firstFileName = files[0].name.replace(/\.[^.]+$/, '') || 'Imported Playlist';
    const imported = await importFilesAsTracks(files);
    e.target.value = '';

    if (imported.length > 0) {
      const created = createPlaylist(firstFileName, currentFolderId, imported);
      showToast({
        variant: 'success',
        title: t.playlistSavedToast,
        description: `${created.name} (${imported.length})`
      });
    } else {
      showToast({ variant: 'warning', title: t.invalidInput });
    }
  };

  const handleLoadDemo = () => {
    const fresh = SAMPLE_DEMO_STREAMS.map((item) => ({
      ...item,
      id: `${item.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    }));
    addTracks(fresh, queue.length === 0);
    showToast({
      variant: 'success',
      title: t.addedToast,
      description: `${fresh.length} streams`
    });
  };

  const handleExportJson = () => {
    if (queue.length === 0) return;
    const payload = JSON.stringify(
      {
        name: 'Larico Media Playlist',
        exportedAt: new Date().toISOString(),
        tracks: queue.map(({ title, artist, album, url, artwork, duration, kind, format, group }) => ({
          title,
          artist,
          album,
          url,
          artwork,
          duration,
          kind,
          format,
          group
        }))
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'larico-playlist.json';
    a.click();
    URL.revokeObjectURL(href);
  };

  const openEditTrack = (track: MediaTrack, playlistId?: string) => {
    setEditingTarget({ track, playlistId });
    setEditTitle(track.title);
    setEditArtist(track.artist);
    setEditAlbum(track.album ?? '');
    setEditGroup(track.group ?? '');
    setEditArtwork(track.artwork ?? '');
    setEditUrl(track.url);
    setEditKind(track.kind);
  };

  const handleSaveEditTrack = (e: FormEvent) => {
    e.preventDefault();
    if (!editingTarget) return;
    const patch: Partial<MediaTrack> = {
      title: editTitle.trim() || editingTarget.track.title,
      artist: editArtist.trim() || 'Stream',
      album: editAlbum.trim() || undefined,
      group: editGroup.trim() || undefined,
      artwork: editArtwork.trim() || undefined,
      url: editUrl.trim() || editingTarget.track.url,
      kind: editKind
    };
    if (editingTarget.playlistId) {
      updatePlaylistTrack(editingTarget.playlistId, editingTarget.track.id, patch);
    } else {
      updateTrack(editingTarget.track.id, patch);
    }
    showToast({ variant: 'success', title: t.trackUpdatedToast });
    setEditingTarget(null);
  };

  const openSaveTrackModal = (track: MediaTrack) => {
    setSaveModalMode({ type: 'track', track });
    setSelectedPlaylistId(playlists[0]?.id ?? '');
    setNewPlaylistName('');
    setNewPlaylistFolderId(currentFolderId ?? '');
    setInlineFolderName('');
  };

  const openSaveQueueModal = () => {
    setSaveModalMode({ type: 'queue' });
    setNewPlaylistName('');
    setNewPlaylistFolderId(currentFolderId ?? '');
    setInlineFolderName('');
  };

  const handleCreateInlineFolder = () => {
    const clean = inlineFolderName.trim();
    if (!clean) return;
    const created = createFolder(clean, newPlaylistFolderId || null);
    setNewPlaylistFolderId(created.id);
    setInlineFolderName('');
  };

  const handleSaveToPlaylistSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!saveModalMode) return;

    const targetFolderId = newPlaylistFolderId || null;

    if (saveModalMode.type === 'queue') {
      const name = newPlaylistName.trim() || `Playlist ${playlists.length + 1}`;
      createPlaylist(name, targetFolderId, queue);
      showToast({ variant: 'success', title: t.playlistSavedToast, description: name });
      setSaveModalMode(null);
      return;
    }

    if (newPlaylistName.trim()) {
      const created = createPlaylist(newPlaylistName.trim(), targetFolderId, [saveModalMode.track]);
      showToast({ variant: 'success', title: t.trackSavedToast, description: created.name });
      setSaveModalMode(null);
      return;
    }

    if (selectedPlaylistId) {
      saveTrackToPlaylist(selectedPlaylistId, saveModalMode.track);
      const target = playlists.find((p) => p.id === selectedPlaylistId);
      showToast({ variant: 'success', title: t.trackSavedToast, description: target?.name });
      setSaveModalMode(null);
    }
  };

  const handleCreateFolderSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = folderNameInput.trim();
    if (!clean) return;
    createFolder(clean, currentFolderId);
    setFolderNameInput('');
    setFolderModalOpen(false);
  };

  const currentFolderPath = useMemo(
    () => getFolderPath(currentFolderId),
    [currentFolderId, getFolderPath]
  );
  const childFolders = useMemo(
    () => folders.filter((f) => f.parentId === currentFolderId),
    [folders, currentFolderId]
  );
  const currentPlaylists = useMemo(
    () => playlists.filter((p) => p.folderId === currentFolderId),
    [playlists, currentFolderId]
  );
  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) ?? null,
    [playlists, activePlaylistId]
  );

  return (
    <section className={styles.container}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".m3u,.m3u8,.json,.mp3,.aac,.m4a,.mp4,.webm,.wav,.ogg,.flac"
        multiple
        className={styles.hiddenInput}
        onChange={handleFileChange}
      />
      <input
        ref={playlistFileInputRef}
        type="file"
        accept=".m3u,.m3u8,.json,.mp3,.aac,.m4a,.mp4,.webm,.wav,.ogg,.flac"
        multiple
        className={styles.hiddenInput}
        onChange={handlePlaylistFileChange}
      />
      <input
        ref={folderFileInputRef}
        type="file"
        accept=".m3u,.m3u8,.json,.mp3,.aac,.m4a,.mp4,.webm,.wav,.ogg,.flac"
        multiple
        className={styles.hiddenInput}
        onChange={handleFolderFileChange}
      />

      {/* Top Toolbar */}
      <header className={styles.header}>
        <div className={styles.headerTitleBlock}>
          <div className={styles.titleRow}>
            <h1 className={styles.title}>{t.title}</h1>
            <div className={styles.formatPills}>
              <span className={styles.formatPill}>M3U</span>
              <span className={styles.formatPill}>M3U8</span>
              <span className={styles.formatPill}>JSON</span>
              <span className={styles.formatPill}>MP3</span>
              <span className={styles.formatPill}>AAC</span>
              <span className={styles.formatPill}>MP4</span>
            </div>
          </div>
          <p className={styles.subtitle}>{t.subtitle}</p>
        </div>

        <div className={styles.headerActions}>
          <Button
            type="button"
            hoverScale={1.02}
            tapScale={0.97}
            className={styles.secondaryBtn}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={15} />
            <span>{t.importFile}</span>
          </Button>
          <Button
            type="button"
            hoverScale={1.02}
            tapScale={0.97}
            className={styles.primaryBtn}
            onClick={() => openAddModal()}
          >
            <Plus size={15} />
            <span>{t.addStream}</span>
          </Button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className={styles.workspace}>
        {/* Left: Music / Video Stage + Transport */}
        <SpotlightCard
          className={styles.stageCard}
          theme={resolvedTheme}
          spotlightColor={spotlightColor}
        >
          <div className={styles.stageTopBar}>
            <span className={styles.nowPlayingLabel}>
              <Radio size={14} className={isPlaying ? styles.pulseIcon : undefined} />
              <span>{t.nowPlaying}</span>
            </span>

            {hasVideoTrack && currentTrack && (
              <div className={styles.stageTopActions}>
                <div className={styles.viewSwitcher}>
                  <button
                    type="button"
                    className={`${styles.viewSwitchBtn} ${
                      viewMode === 'music' ? styles.viewSwitchBtnActive : ''
                    }`}
                    onClick={() => setViewMode('music')}
                  >
                    <Music size={13} />
                    <span>{t.musicView}</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.viewSwitchBtn} ${
                      viewMode === 'video' ? styles.viewSwitchBtnActive : ''
                    }`}
                    onClick={() => setViewMode('video')}
                  >
                    <Film size={13} />
                    <span>{t.videoView}</span>
                  </button>
                </div>
                {viewMode === 'video' && (
                  <>
                    <button
                      type="button"
                      className={styles.stageActionIconBtn}
                      onClick={() => void togglePictureInPicture()}
                      title="Picture-in-Picture"
                    >
                      <PictureInPicture2 size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.stageActionIconBtn}
                      onClick={() => void toggleFullscreen()}
                      title="Fullscreen"
                    >
                      <Maximize2 size={14} />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Media Surface */}
          <div className={styles.stageVisual}>
            <video
              ref={mediaRef}
              className={`${styles.videoElement} ${
                showVideoSurface && !currentTrack?.youtubeVideoId
                  ? styles.videoVisible
                  : styles.videoHidden
              }`}
              playsInline
              controls={false}
              {...mediaHandlers}
            />

            {currentTrack?.youtubeVideoId && (
              <YouTubeEmbedPlayer
                videoId={currentTrack.youtubeVideoId}
                isPlaying={isPlaying}
                volume={volume}
                isMuted={isMuted}
                playbackRate={playbackRate}
                seekTarget={ytSeekTarget}
                className={
                  showVideoSurface ? styles.videoElement : styles.ytAudioCompliant
                }
                onPlaying={() => {
                  setIsPlaying(true);
                  setIsBuffering(false);
                  setPlaybackError(null);
                }}
                onPaused={() => setIsPlaying(false)}
                onBuffering={() => setIsBuffering(true)}
                onProgress={(cur, dur) => {
                  setCurrentTime(cur);
                  if (dur > 0) setDuration(dur);
                }}
                onEnded={playNext}
                onError={() => {
                  setIsPlaying(false);
                  setIsBuffering(false);
                  setPlaybackError('YouTube playback error or embed restricted.');
                }}
              />
            )}

            {!showVideoSurface && (
              <div className={styles.musicStage}>
                {currentTrack ? (
                  <>
                    <div className={styles.discWrap}>
                      <div
                        className={`${styles.discRing} ${
                          isPlaying ? styles.discSpinning : ''
                        }`}
                      >
                        {currentTrack.artwork ? (
                          <img
                            src={currentTrack.artwork}
                            alt={currentTrack.title}
                            className={styles.artworkImg}
                          />
                        ) : (
                          <div className={styles.artworkFallback}>
                            <Disc3 size={52} />
                          </div>
                        )}
                      </div>
                      {isPlaying && (
                        <div className={styles.eqBars} aria-hidden="true">
                          <span />
                          <span />
                          <span />
                          <span />
                        </div>
                      )}
                    </div>

                    <div className={styles.trackMeta}>
                      <div className={styles.trackBadges}>
                        <span className={styles.kindBadge}>
                          {currentTrack.format.toUpperCase()}
                        </span>
                        {currentTrack.group && (
                          <span className={styles.groupBadge}>{currentTrack.group}</span>
                        )}
                        {isLive && <span className={styles.liveBadge}>{t.liveBadge}</span>}
                      </div>
                      <h2 className={styles.trackTitle}>{currentTrack.title}</h2>
                      <p className={styles.trackArtist}>
                        {currentTrack.artist}
                        {currentTrack.album ? ` · ${currentTrack.album}` : ''}
                      </p>
                    </div>
                  </>
                ) : (
                  <div className={styles.emptyStage}>
                    <div className={styles.emptyDisc}>
                      <Music size={34} />
                    </div>
                    <h2 className={styles.emptyTitle}>{t.emptyTitle}</h2>
                    <p className={styles.emptyDesc}>{t.emptyDesc}</p>
                    <div className={styles.emptyActions}>
                      <Button
                        type="button"
                        hoverScale={1.02}
                        tapScale={0.97}
                        className={styles.primaryBtn}
                        onClick={() => openAddModal()}
                      >
                        <Plus size={15} />
                        <span>{t.addStream}</span>
                      </Button>
                      <Button
                        type="button"
                        hoverScale={1.02}
                        tapScale={0.97}
                        className={styles.secondaryBtn}
                        onClick={handleLoadDemo}
                      >
                        <Sparkles size={15} />
                        <span>{t.loadDemo}</span>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {playbackError && (
            <div className={styles.errorBanner} role="alert">
              {playbackError}
            </div>
          )}

          {/* Seek & Transport Controls */}
          <div className={styles.controlsBlock}>
            <div className={styles.seekRow}>
              <span className={styles.timeText}>{formatTime(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={progressMax}
                step={0.5}
                value={progressValue}
                disabled={!currentTrack || isLive}
                onChange={(e) => seekTo(Number(e.target.value))}
                className={styles.seekSlider}
                aria-label="Seek"
              />
              <span className={styles.timeText}>
                {isLive ? t.liveBadge : formatTime(duration)}
              </span>
            </div>

            <div className={styles.transportRow}>
              <button
                type="button"
                className={`${styles.iconControlBtn} ${
                  shuffle ? styles.iconControlActive : ''
                }`}
                onClick={() => setShuffle((s) => !s)}
                title="Shuffle"
              >
                <Shuffle size={17} />
              </button>

              <button
                type="button"
                className={styles.iconControlBtn}
                onClick={playPrevious}
                disabled={queue.length === 0}
                title="Previous"
              >
                <SkipBack size={20} />
              </button>

              <button
                type="button"
                className={styles.iconControlBtn}
                onClick={() => seekBy(-10)}
                disabled={!currentTrack || isLive}
                title="-10s"
              >
                <RotateCcw size={16} />
              </button>

              <Button
                type="button"
                hoverScale={1.05}
                tapScale={0.94}
                className={styles.playPauseBtn}
                onClick={togglePlay}
                disabled={queue.length === 0}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 size={22} className={styles.spin} />
                ) : isPlaying ? (
                  <Pause size={22} />
                ) : (
                  <Play size={22} className={styles.playIconOffset} />
                )}
              </Button>

              <button
                type="button"
                className={styles.iconControlBtn}
                onClick={() => seekBy(10)}
                disabled={!currentTrack || isLive}
                title="+10s"
              >
                <RotateCw size={16} />
              </button>

              <button
                type="button"
                className={styles.iconControlBtn}
                onClick={playNext}
                disabled={queue.length === 0}
                title="Next"
              >
                <SkipForward size={20} />
              </button>

              <button
                type="button"
                className={`${styles.iconControlBtn} ${
                  repeat !== 'off' ? styles.iconControlActive : ''
                }`}
                onClick={cycleRepeat}
                title={`Repeat: ${repeat}`}
              >
                {repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
              </button>
            </div>

            <div className={styles.bottomControls}>
              <div className={styles.volumeGroup}>
                <button
                  type="button"
                  className={styles.iconControlBtn}
                  onClick={toggleMute}
                  title={isMuted ? 'Unmute' : 'Mute'}
                >
                  {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  className={styles.volumeSlider}
                  aria-label="Volume"
                />
                <span className={styles.volumePct}>
                  <NumberFlow
                    value={Math.round((isMuted ? 0 : volume) * 100)}
                    suffix="%"
                    plugins={[continuous]}
                  />
                </span>
              </div>

              <div className={styles.utilityRight}>
                {currentTrack?.youtubeVideoId && (
                  <>
                    <button
                      type="button"
                      className={`${styles.iconControlBtn} ${
                        ytRating === 'like' ? styles.iconControlActive : ''
                      }`}
                      onClick={() => void handleRateYouTube('like')}
                      title="Thumbs Up"
                    >
                      <ThumbsUp size={15} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconControlBtn} ${
                        ytRating === 'dislike' ? styles.favoriteActive : ''
                      }`}
                      onClick={() => void handleRateYouTube('dislike')}
                      title="Thumbs Down"
                    >
                      <ThumbsDown size={15} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.iconControlBtn} ${
                        autoplaySimilar ? styles.iconControlActive : ''
                      }`}
                      onClick={() => setAutoplaySimilar((v) => !v)}
                      title="Autoplay similar songs"
                    >
                      <Sparkles size={15} />
                    </button>
                  </>
                )}

                {currentTrack && (
                  <button
                    type="button"
                    className={`${styles.iconControlBtn} ${
                      currentTrack.favorite ? styles.favoriteActive : ''
                    }`}
                    onClick={() => toggleFavorite(currentTrack.id)}
                    title="Favorite"
                  >
                    <Heart
                      size={16}
                      fill={currentTrack.favorite ? 'currentColor' : 'none'}
                    />
                  </button>
                )}

                <div className={styles.speedRow} title={t.speedLabel}>
                  {SPEED_OPTIONS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      className={`${styles.speedBtn} ${
                        playbackRate === rate ? styles.speedBtnActive : ''
                      }`}
                      onClick={() => setPlaybackRate(rate)}
                    >
                      {rate}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </SpotlightCard>

        {/* Right: Queue, Playlists & Sources Panel */}
        <aside className={styles.sidePanel}>
          <div className={styles.panelTabs3}>
            <button
              type="button"
              className={`${styles.panelTabBtn} ${
                rightTab === 'queue' ? styles.panelTabBtnActive : ''
              }`}
              onClick={() => setRightTab('queue')}
            >
              <ListMusic size={15} />
              <span>{t.queueTab}</span>
              <span className={styles.countBadge}>
                <NumberFlow value={queue.length} plugins={[continuous]} />
              </span>
            </button>
            <button
              type="button"
              className={`${styles.panelTabBtn} ${
                rightTab === 'playlists' ? styles.panelTabBtnActive : ''
              }`}
              onClick={() => setRightTab('playlists')}
            >
              <Folder size={15} />
              <span>{t.playlistsTab}</span>
              <span className={styles.countBadge}>
                <NumberFlow value={playlists.length} plugins={[continuous]} />
              </span>
            </button>
            <button
              type="button"
              className={`${styles.panelTabBtn} ${
                rightTab === 'sources' ? styles.panelTabBtnActive : ''
              }`}
              onClick={() => setRightTab('sources')}
            >
              <FolderOpen size={15} />
              <span>{t.sourcesTab}</span>
            </button>
          </div>

          {rightTab === 'queue' ? (
            <div className={styles.queueBody}>
              <div className={styles.searchBox}>
                <Search size={14} className={styles.searchIcon} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className={styles.searchInput}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className={styles.clearSearchBtn}
                    onClick={() => setSearchQuery('')}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              {groups.length > 0 && (
                <div className={styles.groupChips}>
                  <button
                    type="button"
                    className={`${styles.groupChip} ${
                      selectedGroup === '__all__' ? styles.groupChipActive : ''
                    }`}
                    onClick={() => setSelectedGroup('__all__')}
                  >
                    {t.allGroups}
                  </button>
                  {groups.map((grp) => (
                    <button
                      key={grp}
                      type="button"
                      className={`${styles.groupChip} ${
                        selectedGroup === grp ? styles.groupChipActive : ''
                      }`}
                      onClick={() => setSelectedGroup(grp)}
                    >
                      {grp}
                    </button>
                  ))}
                </div>
              )}

              <div className={styles.trackList}>
                {filteredQueue.length === 0 ? (
                  <div className={styles.emptyQueue}>
                    <p>{queue.length === 0 ? t.noTracks : t.noMatches}</p>
                    {queue.length === 0 && (
                      <button
                        type="button"
                        className={styles.inlineLinkBtn}
                        onClick={handleLoadDemo}
                      >
                        <Sparkles size={13} />
                        <span>{t.loadDemo}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  filteredQueue.map((track) => {
                    const isActive = currentTrack?.id === track.id;
                    return (
                      <div
                        key={track.id}
                        className={`${styles.trackItem} ${
                          isActive ? styles.trackItemActive : ''
                        }`}
                      >
                        <button
                          type="button"
                          className={styles.trackSelectBtn}
                          onClick={() => playTrack(track.id)}
                        >
                          <span className={styles.trackThumb}>
                            {track.artwork ? (
                              <img src={track.artwork} alt="" className={styles.trackThumbImg} />
                            ) : track.kind === 'video' ? (
                              <Film size={15} />
                            ) : (
                              <Music size={15} />
                            )}
                          </span>
                          <span className={styles.trackInfo}>
                            <span className={styles.trackItemTitle}>{track.title}</span>
                            <span className={styles.trackItemSub}>
                              {track.artist} · {track.format.toUpperCase()}
                            </span>
                          </span>
                        </button>
                        <div className={styles.trackItemActions}>
                          {track.duration ? (
                            <span className={styles.trackDur}>{formatTime(track.duration)}</span>
                          ) : null}
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => openEditTrack(track)}
                            title={t.editTrackTitle}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => openSaveTrackModal(track)}
                            title={t.saveToPlaylistTitle}
                          >
                            <BookmarkPlus size={13} />
                          </button>
                          <button
                            type="button"
                            className={`${styles.trackActionBtn} ${
                              track.favorite ? styles.favoriteActive : ''
                            }`}
                            onClick={() => toggleFavorite(track.id)}
                            title="Favorite"
                          >
                            <Heart
                              size={13}
                              fill={track.favorite ? 'currentColor' : 'none'}
                            />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => removeTrack(track.id)}
                            title="Remove"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {queue.length > 0 && (
                <div className={styles.queueFooter}>
                  <button
                    type="button"
                    className={styles.footerBtn}
                    onClick={openSaveQueueModal}
                  >
                    <Save size={13} />
                    <span>{t.saveQueueBtn}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.footerBtn}
                    onClick={handleExportJson}
                  >
                    <Download size={13} />
                    <span>{t.exportJson}</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.footerBtn} ${styles.footerBtnDanger}`}
                    onClick={clearQueue}
                  >
                    <Trash2 size={13} />
                    <span>{t.clearQueue}</span>
                  </button>
                </div>
              )}
            </div>
          ) : rightTab === 'playlists' ? (
            <div className={styles.libraryBody}>
              {activePlaylist ? (
                <>
                  <div className={styles.libraryBar}>
                    <button
                      type="button"
                      className={styles.backBtn}
                      onClick={() => setActivePlaylistId(null)}
                    >
                      <ArrowLeft size={14} />
                      <span>{activePlaylist.name}</span>
                    </button>
                    <div className={styles.libraryBarActions}>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() =>
                          openAddModal({
                            type: 'existing-playlist',
                            playlistId: activePlaylist.id
                          })
                        }
                        title={t.addUrlShort}
                      >
                        <Plus size={12} />
                        <span>{t.addUrlShort}</span>
                      </button>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() => playlistFileInputRef.current?.click()}
                        title={t.importFile}
                      >
                        <Upload size={12} />
                        <span>{t.importFile}</span>
                      </button>
                      <button
                        type="button"
                        className={styles.miniPrimaryBtn}
                        onClick={() => replaceQueue(activePlaylist.tracks, true)}
                        disabled={activePlaylist.tracks.length === 0}
                      >
                        <Play size={12} />
                        <span>{t.loadPlayBtn}</span>
                      </button>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() => addTracks(activePlaylist.tracks, queue.length === 0)}
                        disabled={activePlaylist.tracks.length === 0}
                        title={t.appendQueueBtn}
                      >
                        <ListPlus size={13} />
                      </button>
                    </div>
                  </div>
                  <div className={styles.trackList}>
                    {activePlaylist.tracks.map((track) => (
                      <div key={track.id} className={styles.trackItem}>
                        <button
                          type="button"
                          className={styles.trackSelectBtn}
                          onClick={() => {
                            addTracks([track], true);
                            playTrack(track.id);
                          }}
                        >
                          <span className={styles.trackThumb}>
                            {track.artwork ? (
                              <img src={track.artwork} alt="" className={styles.trackThumbImg} />
                            ) : track.kind === 'video' ? (
                              <Film size={15} />
                            ) : (
                              <Music size={15} />
                            )}
                          </span>
                          <span className={styles.trackInfo}>
                            <span className={styles.trackItemTitle}>{track.title}</span>
                            <span className={styles.trackItemSub}>
                              {track.artist} · {track.format.toUpperCase()}
                            </span>
                          </span>
                        </button>
                        <div className={styles.trackItemActions}>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => openEditTrack(track, activePlaylist.id)}
                            title={t.editTrackTitle}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => removeTrackFromPlaylist(activePlaylist.id, track.id)}
                            title="Remove"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  {/* Folder Breadcrumb & Actions */}
                  <div className={styles.libraryBar}>
                    <div className={styles.breadcrumb}>
                      <button
                        type="button"
                        className={`${styles.crumbBtn} ${
                          currentFolderId === null ? styles.crumbBtnActive : ''
                        }`}
                        onClick={() => setCurrentFolderId(null)}
                      >
                        {t.playlistsTab}
                      </button>
                      {currentFolderPath.map((fld) => (
                        <span key={fld.id} className={styles.crumbSep}>
                          <ChevronRight size={12} />
                          <button
                            type="button"
                            className={`${styles.crumbBtn} ${
                              currentFolderId === fld.id ? styles.crumbBtnActive : ''
                            }`}
                            onClick={() => setCurrentFolderId(fld.id)}
                          >
                            {fld.name}
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className={styles.libraryBarActions}>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() =>
                          openAddModal({
                            type: 'new-playlist',
                            folderId: currentFolderId
                          })
                        }
                        title={t.addUrlShort}
                      >
                        <Plus size={12} />
                        <span>{t.addUrlShort}</span>
                      </button>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() => folderFileInputRef.current?.click()}
                        title={t.importFile}
                      >
                        <Upload size={12} />
                      </button>
                      <button
                        type="button"
                        className={styles.miniSecondaryBtn}
                        onClick={() => setFolderModalOpen(true)}
                        title={currentFolderId ? t.newSubfolderBtn : t.newFolderBtn}
                      >
                        <FolderPlus size={13} />
                        <span>{currentFolderId ? t.newSubfolderBtn : t.newFolderBtn}</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.trackList}>
                    {childFolders.map((fld) => (
                      <div key={fld.id} className={styles.folderRow}>
                        <button
                          type="button"
                          className={styles.trackSelectBtn}
                          onClick={() => setCurrentFolderId(fld.id)}
                        >
                          <span className={styles.folderThumb}>
                            <Folder size={15} />
                          </span>
                          <span className={styles.trackInfo}>
                            <span className={styles.trackItemTitle}>{fld.name}</span>
                            <span className={styles.trackItemSub}>
                              {folders.filter((f) => f.parentId === fld.id).length} ·{' '}
                              {playlists.filter((p) => p.folderId === fld.id).length} playlists
                            </span>
                          </span>
                        </button>
                        <div className={styles.trackItemActions}>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => {
                              const next = window.prompt(t.folderLabel, fld.name);
                              if (next) renameFolder(fld.id, next);
                            }}
                            title="Rename"
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => deleteFolder(fld.id)}
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}

                    {currentPlaylists.map((pls) => (
                      <div key={pls.id} className={styles.trackItem}>
                        <button
                          type="button"
                          className={styles.trackSelectBtn}
                          onClick={() => setActivePlaylistId(pls.id)}
                        >
                          <span className={styles.trackThumb}>
                            <ListMusic size={15} />
                          </span>
                          <span className={styles.trackInfo}>
                            <span className={styles.trackItemTitle}>{pls.name}</span>
                            <span className={styles.trackItemSub}>
                              {pls.tracks.length} {t.tracksCountLabel}
                            </span>
                          </span>
                        </button>
                        <div className={styles.trackItemActions}>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => replaceQueue(pls.tracks, true)}
                            title={t.loadPlayBtn}
                          >
                            <Play size={13} />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => addTracks(pls.tracks, queue.length === 0)}
                            title={t.appendQueueBtn}
                          >
                            <ListPlus size={13} />
                          </button>
                          <button
                            type="button"
                            className={styles.trackActionBtn}
                            onClick={() => deletePlaylist(pls.id)}
                            title="Delete"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}

                    {childFolders.length === 0 && currentPlaylists.length === 0 && (
                      <div className={styles.emptyQueue}>
                        <p>{t.emptyLibrary}</p>
                        {queue.length > 0 && (
                          <button
                            type="button"
                            className={styles.inlineLinkBtn}
                            onClick={openSaveQueueModal}
                          >
                            <Save size={13} />
                            <span>{t.saveQueueBtn}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : (
            <MediaSourcesPanel
              locale={locale}
              onPlayTracks={(tracks) => {
                if (tracks.length === 1) {
                  addTracks(tracks, true);
                  playTrack(tracks[0].id);
                } else {
                  replaceQueue(tracks, true);
                }
              }}
              onAppendTracks={(tracks) => {
                addTracks(tracks, queue.length === 0);
                showToast({
                  variant: 'success',
                  title: t.addedToast,
                  description: `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`
                });
              }}
              onImportToLibrary={(playlistName, tracks) => {
                const created = createPlaylist(playlistName, currentFolderId, tracks);
                showToast({
                  variant: 'success',
                  title: t.playlistSavedToast,
                  description: `${created.name} (${tracks.length})`
                });
              }}
            />
          )}
        </aside>
      </div>

      {/* Add URL / Playlist Modal */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            className={styles.modalBackdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setModalOpen(false)}
          >
            <motion.div
              className={styles.modalCard}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalHeader}>
                <h3 className={styles.modalTitle}>{t.modalTitle}</h3>
                <button
                  type="button"
                  className={styles.closeModalBtn}
                  onClick={() => setModalOpen(false)}
                >
                  <X size={16} />
                </button>
              </div>
              <p className={styles.modalHint}>{t.modalHint}</p>

              <form className={styles.modalForm} onSubmit={handleAddSubmit}>
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.inputLabel}</span>
                  <textarea
                    rows={4}
                    className={styles.modalTextarea}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder={t.inputPlaceholder}
                    autoFocus
                  />
                </label>

                <div className={styles.modalRow}>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.titleLabel}</span>
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder={t.titlePlaceholder}
                    />
                  </label>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.artistLabel}</span>
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={customArtist}
                      onChange={(e) => setCustomArtist(e.target.value)}
                      placeholder={t.artistPlaceholder}
                    />
                  </label>
                </div>

                {/* Destination Picker */}
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.destinationLabel}</span>
                  <select
                    className={styles.modalInput}
                    value={addDestType}
                    onChange={(e) =>
                      setAddDestType(
                        e.target.value as 'queue' | 'existing-playlist' | 'new-playlist'
                      )
                    }
                  >
                    <option value="queue">{t.destQueue}</option>
                    {playlists.length > 0 && (
                      <option value="existing-playlist">{t.destExistingPlaylist}</option>
                    )}
                    <option value="new-playlist">{t.destNewPlaylist}</option>
                  </select>
                </label>

                {addDestType === 'existing-playlist' && playlists.length > 0 && (
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.selectPlaylistLabel}</span>
                    <select
                      className={styles.modalInput}
                      value={addTargetPlaylistId}
                      onChange={(e) => setAddTargetPlaylistId(e.target.value)}
                    >
                      {playlists.map((p) => {
                        const path = getFolderLabel(p.folderId);
                        return (
                          <option key={p.id} value={p.id}>
                            {path ? `${path} / ${p.name}` : p.name} ({p.tracks.length})
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}

                {addDestType === 'new-playlist' && (
                  <>
                    <div className={styles.modalRow}>
                      <label className={styles.modalField}>
                        <span className={styles.modalLabel}>{t.playlistNameLabel}</span>
                        <input
                          type="text"
                          className={styles.modalInput}
                          value={addNewPlaylistName}
                          onChange={(e) => setAddNewPlaylistName(e.target.value)}
                          placeholder={t.playlistNamePlaceholder}
                        />
                      </label>
                      <label className={styles.modalField}>
                        <span className={styles.modalLabel}>{t.folderLabel}</span>
                        <select
                          className={styles.modalInput}
                          value={addTargetFolderId}
                          onChange={(e) => setAddTargetFolderId(e.target.value)}
                        >
                          <option value="">{t.rootFolder}</option>
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {getFolderLabel(f.id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className={styles.inlineFolderRow}>
                      <input
                        type="text"
                        className={styles.modalInput}
                        value={addInlineFolderName}
                        onChange={(e) => setAddInlineFolderName(e.target.value)}
                        placeholder={t.folderNamePlaceholder}
                      />
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        onClick={handleCreateAddInlineFolder}
                      >
                        <FolderPlus size={14} />
                        <span>{addTargetFolderId ? t.newSubfolderBtn : t.newFolderBtn}</span>
                      </button>
                    </div>
                  </>
                )}

                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setModalOpen(false)}
                  >
                    {t.cancelBtn}
                  </button>
                  <Button
                    type="submit"
                    disabled={parsing}
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.primaryBtn}
                  >
                    {parsing ? <Loader2 size={15} className={styles.spin} /> : <Plus size={15} />}
                    <span>{parsing ? t.parsing : t.addBtn}</span>
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Edit Item Modal */}
      <AnimatePresence>
        {editingTarget && (
          <motion.div
            className={styles.modalBackdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setEditingTarget(null)}
          >
            <motion.div
              className={styles.modalCard}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalHeader}>
                <h3 className={styles.modalTitle}>{t.editTrackTitle}</h3>
                <button
                  type="button"
                  className={styles.closeModalBtn}
                  onClick={() => setEditingTarget(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <form className={styles.modalForm} onSubmit={handleSaveEditTrack}>
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.titleLabel}</span>
                  <input
                    type="text"
                    className={styles.modalInput}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    required
                  />
                </label>
                <div className={styles.modalRow}>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.artistLabel}</span>
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={editArtist}
                      onChange={(e) => setEditArtist(e.target.value)}
                    />
                  </label>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.groupLabel}</span>
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={editGroup}
                      onChange={(e) => setEditGroup(e.target.value)}
                    />
                  </label>
                </div>
                <div className={styles.modalRow}>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.albumLabel}</span>
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={editAlbum}
                      onChange={(e) => setEditAlbum(e.target.value)}
                    />
                  </label>
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.mediaTypeLabel}</span>
                    <select
                      className={styles.modalInput}
                      value={editKind}
                      onChange={(e) => setEditKind(e.target.value as MediaKind)}
                    >
                      <option value="audio">{t.audioType}</option>
                      <option value="video">{t.videoType}</option>
                    </select>
                  </label>
                </div>
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.artworkLabel}</span>
                  <input
                    type="text"
                    className={styles.modalInput}
                    value={editArtwork}
                    onChange={(e) => setEditArtwork(e.target.value)}
                  />
                </label>
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.urlLabel}</span>
                  {editUrl.startsWith(LOCAL_IDB_PREFIX) ? (
                    <input
                      type="text"
                      className={styles.modalInput}
                      value="Local File (Offline IndexedDB)"
                      disabled
                    />
                  ) : (
                    <input
                      type="text"
                      className={styles.modalInput}
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      required
                    />
                  )}
                </label>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setEditingTarget(null)}
                  >
                    {t.cancelBtn}
                  </button>
                  <Button
                    type="submit"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.primaryBtn}
                  >
                    <Save size={15} />
                    <span>{t.saveBtn}</span>
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Save Track / Queue to Playlist Modal */}
      <AnimatePresence>
        {saveModalMode && (
          <motion.div
            className={styles.modalBackdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSaveModalMode(null)}
          >
            <motion.div
              className={styles.modalCard}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalHeader}>
                <h3 className={styles.modalTitle}>
                  {saveModalMode.type === 'queue' ? t.saveQueueTitle : t.saveToPlaylistTitle}
                </h3>
                <button
                  type="button"
                  className={styles.closeModalBtn}
                  onClick={() => setSaveModalMode(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <form className={styles.modalForm} onSubmit={handleSaveToPlaylistSubmit}>
                {saveModalMode.type === 'track' && playlists.length > 0 && (
                  <label className={styles.modalField}>
                    <span className={styles.modalLabel}>{t.selectPlaylistLabel}</span>
                    <select
                      className={styles.modalInput}
                      value={selectedPlaylistId}
                      onChange={(e) => setSelectedPlaylistId(e.target.value)}
                    >
                      {playlists.map((p) => {
                        const path = getFolderLabel(p.folderId);
                        return (
                          <option key={p.id} value={p.id}>
                            {path ? `${path} / ${p.name}` : p.name} ({p.tracks.length})
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}

                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>
                    {saveModalMode.type === 'track' && playlists.length > 0
                      ? t.orCreatePlaylist
                      : t.playlistNameLabel}
                  </span>
                  <input
                    type="text"
                    className={styles.modalInput}
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder={t.playlistNamePlaceholder}
                    required={saveModalMode.type === 'queue' || playlists.length === 0}
                  />
                </label>

                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.folderLabel}</span>
                  <select
                    className={styles.modalInput}
                    value={newPlaylistFolderId}
                    onChange={(e) => setNewPlaylistFolderId(e.target.value)}
                  >
                    <option value="">{t.rootFolder}</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {getFolderLabel(f.id)}
                      </option>
                    ))}
                  </select>
                </label>

                <div className={styles.inlineFolderRow}>
                  <input
                    type="text"
                    className={styles.modalInput}
                    value={inlineFolderName}
                    onChange={(e) => setInlineFolderName(e.target.value)}
                    placeholder={t.folderNamePlaceholder}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={handleCreateInlineFolder}
                  >
                    <FolderPlus size={14} />
                    <span>{newPlaylistFolderId ? t.newSubfolderBtn : t.newFolderBtn}</span>
                  </button>
                </div>

                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setSaveModalMode(null)}
                  >
                    {t.cancelBtn}
                  </button>
                  <Button
                    type="submit"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.primaryBtn}
                  >
                    <Save size={15} />
                    <span>{t.saveBtn}</span>
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Create Folder / Subfolder Modal */}
      <AnimatePresence>
        {folderModalOpen && (
          <motion.div
            className={styles.modalBackdrop}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setFolderModalOpen(false)}
          >
            <motion.div
              className={styles.modalCard}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.modalHeader}>
                <h3 className={styles.modalTitle}>
                  {currentFolderId ? t.newSubfolderBtn : t.createFolderTitle}
                </h3>
                <button
                  type="button"
                  className={styles.closeModalBtn}
                  onClick={() => setFolderModalOpen(false)}
                >
                  <X size={16} />
                </button>
              </div>
              <form className={styles.modalForm} onSubmit={handleCreateFolderSubmit}>
                <label className={styles.modalField}>
                  <span className={styles.modalLabel}>{t.folderLabel}</span>
                  <input
                    type="text"
                    className={styles.modalInput}
                    value={folderNameInput}
                    onChange={(e) => setFolderNameInput(e.target.value)}
                    placeholder={t.folderNamePlaceholder}
                    autoFocus
                    required
                  />
                </label>
                <div className={styles.modalActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => setFolderModalOpen(false)}
                  >
                    {t.cancelBtn}
                  </button>
                  <Button
                    type="submit"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.primaryBtn}
                  >
                    <FolderPlus size={15} />
                    <span>{t.saveBtn}</span>
                  </Button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
