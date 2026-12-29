import { useEffect, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  Check,
  Compass,
  Copy,
  Download,
  Heart,
  KeyRound,
  ListMusic,
  ListPlus,
  Loader2,
  LogIn,
  LogOut,
  Music,
  Play,
  Plus,
  Save,
  Search,
  X
} from 'lucide-react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { useToast } from '@/components/ui/ToastProvider';
import {
  addYtmVideoToPlaylist,
  createYtmPlaylist,
  fetchYtmDiscoverFeed,
  fetchYtmLikedMusic,
  fetchYtmMyChannels,
  fetchYtmPlaylistItems,
  fetchYtmPlaylists,
  loadYtmAuth,
  resolveYouTubeUrlNoAuth,
  revokeYouTubeGoogleToken,
  saveYtmAuth,
  searchYtmTracks,
  startYouTubeGoogleSignIn,
  YtmApiError,
  type YtmAuthState,
  type YtmChannelInfo,
  type YtmPlaylistSummary
} from '@/utils/youtubeMusic';
import type { Locale, MediaTrack } from '@/types';
import styles from './MediaSourcesPanel.module.css';

export interface YouTubeMusicPanelProps {
  locale: Locale;
  onPlayTracks: (tracks: MediaTrack[]) => void;
  onAppendTracks: (tracks: MediaTrack[]) => void;
  onImportToLibrary?: (playlistName: string, tracks: MediaTrack[]) => void;
}

export function YouTubeMusicPanel({
  locale,
  onPlayTracks,
  onAppendTracks,
  onImportToLibrary
}: YouTubeMusicPanelProps) {
  const { showToast } = useToast();
  const [auth, setAuth] = useState<YtmAuthState>(loadYtmAuth);
  const [showConfig, setShowConfig] = useState(false);
  const [ytTab, setYtTab] = useState<'discover' | 'search' | 'liked' | 'playlists'>(
    'discover'
  );
  const [quickUrl, setQuickUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tracks, setTracks] = useState<MediaTrack[]>([]);
  const [playlists, setPlaylists] = useState<YtmPlaylistSummary[]>([]);
  const [channels, setChannels] = useState<YtmChannelInfo[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string>('');
  const [selectedPlaylist, setSelectedPlaylist] = useState<YtmPlaylistSummary | null>(
    null
  );

  // Save track to existing/new YouTube playlist picker
  const [saveTargetTrack, setSaveTargetTrack] = useState<MediaTrack | null>(null);
  const [targetYtPlaylistId, setTargetYtPlaylistId] = useState<string>('');
  const [newYtPlaylistTitle, setNewYtPlaylistTitle] = useState<string>('');
  const [copiedUri, setCopiedUri] = useState(false);

  const redirectUri =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? 'http://127.0.0.1:17420/'
      : typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : 'http://127.0.0.1:17420/';

  const handleCopyRedirectUri = () => {
    void navigator.clipboard.writeText(redirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  useEffect(() => {
    saveYtmAuth(auth);
  }, [auth]);

  useEffect(() => {
    const onToken = (e: Event) => {
      const token = (e as CustomEvent<string>).detail;
      if (token) {
        setAuth((prev) => ({ ...prev, accessToken: token }));
        setShowConfig(false);
      }
    };
    window.addEventListener('larico-ytm-token', onToken);
    return () => window.removeEventListener('larico-ytm-token', onToken);
  }, []);

  const hasApiAccess = Boolean(auth.accessToken || auth.apiKey);

  const handleApiError = (err: unknown) => {
    if (err instanceof YtmApiError && err.code === 'unauthorized' && auth.accessToken) {
      setAuth((prev) => ({ ...prev, accessToken: '' }));
    }
    setErrorMsg(err instanceof Error ? err.message : String(err));
  };

  const loadDiscover = async () => {
    if (!hasApiAccess) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const feed = await fetchYtmDiscoverFeed(auth);
      setTracks(feed);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const loadLiked = async () => {
    if (!auth.accessToken) {
      setTracks([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const liked = await fetchYtmLikedMusic(auth);
      setTracks(liked);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const loadPlaylists = async () => {
    if (!auth.accessToken) {
      setPlaylists([]);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const pls = await fetchYtmPlaylists(auth);
      setPlaylists(pls);
      if (pls.length > 0 && !targetYtPlaylistId) {
        setTargetYtPlaylistId(pls[0].id);
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!auth.accessToken) {
      setChannels([]);
      setSelectedChannelId('');
      return;
    }
    void fetchYtmMyChannels(auth)
      .then((list) => {
        setChannels(list);
        if (list.length > 0) setSelectedChannelId(list[0].id);
      })
      .catch(() => {
        // Ignore if channel scope unavailable
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.accessToken]);

  useEffect(() => {
    setSelectedPlaylist(null);
    if (ytTab === 'discover' && hasApiAccess) {
      void loadDiscover();
    } else if (ytTab === 'liked') {
      void loadLiked();
    } else if (ytTab === 'playlists') {
      void loadPlaylists();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ytTab, auth.accessToken, auth.apiKey]);

  const handleQuickPlayUrl = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const track = await resolveYouTubeUrlNoAuth(quickUrl);
      if (!track) {
        setErrorMsg('Invalid YouTube / YouTube Music URL');
        return;
      }
      onPlayTracks([track]);
      setQuickUrl('');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSaveUrlToYt = async () => {
    if (!quickUrl.trim() || !auth.accessToken) return;
    setLoading(true);
    try {
      const track = await resolveYouTubeUrlNoAuth(quickUrl);
      if (!track) {
        setErrorMsg('Invalid YouTube / YouTube Music URL');
        return;
      }
      await openSaveToYtPicker(track);
      setQuickUrl('');
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim() || !hasApiAccess) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const found = await searchYtmTracks(searchQuery, auth);
      setTracks(found);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!auth.clientId.trim()) {
      setShowConfig(true);
      showToast({
        variant: 'warning',
        title: 'Client ID required',
        description: 'Enter your Google OAuth Client ID below first.'
      });
      return;
    }
    setLoading(true);
    try {
      await startYouTubeGoogleSignIn(auth.clientId);
      showToast({
        variant: 'info',
        title: 'Google Sign-In opened',
        description: 'Complete sign-in in your browser.'
      });
    } catch (err) {
      showToast({
        variant: 'error',
        title: 'Google Sign-In failed',
        description: String(err)
      });
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignOut = async () => {
    const oldToken = auth.accessToken;
    setAuth((prev) => ({ ...prev, accessToken: '' }));
    setPlaylists([]);
    setSelectedPlaylist(null);
    await revokeYouTubeGoogleToken(oldToken);
    showToast({ variant: 'info', title: 'Disconnected from Google / YouTube' });
  };

  const handleOpenPlaylist = async (pl: YtmPlaylistSummary) => {
    setSelectedPlaylist(pl);
    setLoading(true);
    setErrorMsg(null);
    try {
      const items = await fetchYtmPlaylistItems(pl.id, auth);
      setTracks(items);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const handleImportPlaylistToLibrary = async (
    pl: YtmPlaylistSummary,
    preloadedTracks?: MediaTrack[]
  ) => {
    if (!onImportToLibrary) return;
    setLoading(true);
    try {
      const items = preloadedTracks ?? (await fetchYtmPlaylistItems(pl.id, auth));
      if (items.length === 0) {
        showToast({ variant: 'warning', title: 'Playlist has no tracks' });
        return;
      }
      onImportToLibrary(pl.title, items);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  const openSaveToYtPicker = async (track: MediaTrack) => {
    if (!auth.accessToken) return;
    setSaveTargetTrack(track);
    setNewYtPlaylistTitle('');
    if (playlists.length === 0) {
      try {
        const pls = await fetchYtmPlaylists(auth);
        setPlaylists(pls);
        if (pls.length > 0) setTargetYtPlaylistId(pls[0].id);
      } catch (err) {
        handleApiError(err);
      }
    } else if (!targetYtPlaylistId) {
      setTargetYtPlaylistId(playlists[0].id);
    }
  };

  const handleConfirmSaveToYt = async (e: FormEvent) => {
    e.preventDefault();
    if (!saveTargetTrack?.youtubeVideoId || !auth.accessToken) return;

    setLoading(true);
    try {
      let playlistId = targetYtPlaylistId;
      let playlistName =
        playlists.find((p) => p.id === playlistId)?.title ?? 'YouTube Playlist';

      if (newYtPlaylistTitle.trim()) {
        const created = await createYtmPlaylist(newYtPlaylistTitle.trim(), auth);
        playlistId = created.id;
        playlistName = created.title;
        setPlaylists((prev) => [created, ...prev]);
      }

      if (!playlistId) {
        showToast({ variant: 'warning', title: 'Select or create a playlist' });
        return;
      }

      await addYtmVideoToPlaylist(playlistId, saveTargetTrack.youtubeVideoId, auth);
      showToast({
        variant: 'success',
        title: 'Saved to YouTube Playlist',
        description: `${saveTargetTrack.title} → ${playlistName}`
      });
      setSaveTargetTrack(null);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={styles.detailWrap}>
      {/* Quick Play or Save Any YouTube / YT Music Song or Live Link */}
      <form className={styles.searchForm} onSubmit={handleQuickPlayUrl}>
        <input
          type="url"
          className={styles.input}
          value={quickUrl}
          onChange={(e) => setQuickUrl(e.target.value)}
          placeholder="Paste YouTube / YT Music song or live URL..."
        />
        <Button type="submit" className={styles.miniPrimaryBtn} disabled={loading} title="Play">
          <Play size={13} />
        </Button>
        {auth.accessToken && (
          <button
            type="button"
            className={styles.miniSecondaryBtn}
            onClick={() => void handleQuickSaveUrlToYt()}
            disabled={loading || !quickUrl.trim()}
            title="Save URL to YouTube Playlist"
          >
            <BookmarkPlus size={13} />
          </button>
        )}
      </form>

      {/* Google Sign-In & API Key Bar */}
      <div className={styles.resultsHeader}>
        <button
          type="button"
          className={styles.miniSecondaryBtn}
          onClick={() => setShowConfig((v) => !v)}
        >
          <KeyRound size={12} />
          <span>
            {auth.accessToken ? 'Google Connected' : 'Google Sign-In / API'}
          </span>
        </button>

        {auth.accessToken ? (
          <div className={styles.resultsActions}>
            <button
              type="button"
              className={styles.miniSecondaryBtn}
              onClick={() => void handleGoogleSignIn()}
              disabled={loading}
              title={locale === 'es' ? 'Cambiar canal / cuenta' : 'Switch channel / account'}
            >
              <LogIn size={12} />
              <span>{locale === 'es' ? 'Cambiar canal' : 'Switch'}</span>
            </button>
            <button
              type="button"
              className={styles.disconnectBtn}
              onClick={() => void handleGoogleSignOut()}
            >
              <LogOut size={12} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.miniPrimaryBtn}
            onClick={() => void handleGoogleSignIn()}
            disabled={loading}
          >
            <LogIn size={12} />
            <span>Sign in with Google</span>
          </button>
        )}
      </div>

      {auth.accessToken && channels.length > 0 && (
        <div className={styles.resultsHeader}>
          {channels.length === 1 ? (
            <div className={styles.resultsActions}>
              {channels[0].thumbnail && (
                <img
                  src={channels[0].thumbnail}
                  alt=""
                  className={styles.resultThumbImg}
                  style={{ width: 20, height: 20, borderRadius: '999px' }}
                />
              )}
              <span className={styles.resultsCount}>
                {channels[0].title}
                {channels[0].customUrl ? ` (${channels[0].customUrl})` : ''}
              </span>
            </div>
          ) : (
            <select
              className={styles.input}
              value={selectedChannelId}
              onChange={(e) => setSelectedChannelId(e.target.value)}
            >
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.title} {ch.customUrl ? `(${ch.customUrl})` : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {showConfig && (
        <div className={styles.serverForm}>
          <input
            type="text"
            className={styles.input}
            value={auth.clientId}
            onChange={(e) => setAuth((prev) => ({ ...prev, clientId: e.target.value }))}
            placeholder="Google OAuth Client ID (for Sign-In, Likes, Playlists)"
          />
          <input
            type="password"
            className={styles.input}
            value={auth.apiKey}
            onChange={(e) => setAuth((prev) => ({ ...prev, apiKey: e.target.value }))}
            placeholder="YouTube Data API v3 Key (optional for Discover/Search)"
          />
          <div className={styles.guideBox}>
            <div className={styles.guideTitle}>
              {locale === 'es'
                ? 'Cómo conectar tu cuenta de Google / YouTube'
                : 'How to connect your Google / YouTube account'}
            </div>
            <ol className={styles.guideList}>
              <li>
                {locale === 'es'
                  ? 'Abre console.cloud.google.com → Crea o elige un proyecto → APIs y servicios → Habilita "YouTube Data API v3".'
                  : 'Open console.cloud.google.com → Create/select a project → APIs & Services → Enable "YouTube Data API v3".'}
              </li>
              <li>
                {locale === 'es'
                  ? 'En "Pantalla de consentimiento de OAuth" elige "Externo" y agrega tu correo en "Usuarios de prueba" (mientras esté en modo Prueba).'
                  : 'In "OAuth consent screen", choose "External" and add your email under "Test users" (while in Testing mode).'}
              </li>
              <li>
                {locale === 'es'
                  ? 'En "Credenciales" → "+ Crear credenciales" → "ID de cliente de OAuth" → Tipo de aplicación: "Aplicación web" (Web application).'
                  : 'In "Credentials" → "+ Create Credentials" → "OAuth client ID" → Application type: "Web application".'}
              </li>
              <li>
                {locale === 'es'
                  ? 'En "URIs de redireccionamiento autorizados" agrega exactamente esta URI:'
                  : 'Under "Authorized redirect URIs", add this exact URI:'}
                <div className={styles.uriRow}>
                  <code className={styles.uriCode}>{redirectUri}</code>
                  <button
                    type="button"
                    className={styles.uriCopyBtn}
                    onClick={handleCopyRedirectUri}
                    title="Copy Redirect URI"
                  >
                    {copiedUri ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              </li>
              <li>
                {locale === 'es'
                  ? 'Copia el Client ID generado, pégalo arriba y pulsa "Sign in with Google". (La API Key es opcional solo para Discover/Search sin sesión).'
                  : 'Copy the generated Client ID, paste it above, and click "Sign in with Google". (API Key is optional for Discover/Search without sign-in).'}
              </li>
            </ol>
          </div>
        </div>
      )}

      {/* Save to Existing / New YouTube Playlist Inline Picker */}
      {saveTargetTrack && (
        <form className={styles.embedCard} onSubmit={handleConfirmSaveToYt}>
          <div className={styles.resultsHeader}>
            <span className={styles.resultTitle}>
              Save "{saveTargetTrack.title}" to YT Playlist
            </span>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setSaveTargetTrack(null)}
            >
              <X size={13} />
            </button>
          </div>
          {playlists.length > 0 && (
            <select
              className={styles.input}
              value={targetYtPlaylistId}
              onChange={(e) => setTargetYtPlaylistId(e.target.value)}
            >
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.itemCount})
                </option>
              ))}
            </select>
          )}
          <div className={styles.searchForm}>
            <input
              type="text"
              className={styles.input}
              value={newYtPlaylistTitle}
              onChange={(e) => setNewYtPlaylistTitle(e.target.value)}
              placeholder="Or new YouTube playlist name..."
            />
            <Button type="submit" className={styles.miniPrimaryBtn} disabled={loading}>
              <Save size={12} />
              <span>Save</span>
            </Button>
          </div>
        </form>
      )}

      {/* YouTube Music Feed Tabs */}
      <div className={styles.ytTabs}>
        <button
          type="button"
          className={`${styles.ytTabBtn} ${ytTab === 'discover' ? styles.ytTabBtnActive : ''}`}
          onClick={() => setYtTab('discover')}
        >
          <Compass size={12} />
          <span>Discover</span>
        </button>
        <button
          type="button"
          className={`${styles.ytTabBtn} ${ytTab === 'search' ? styles.ytTabBtnActive : ''}`}
          onClick={() => setYtTab('search')}
        >
          <Search size={12} />
          <span>Search</span>
        </button>
        <button
          type="button"
          className={`${styles.ytTabBtn} ${ytTab === 'liked' ? styles.ytTabBtnActive : ''}`}
          onClick={() => setYtTab('liked')}
        >
          <Heart size={12} />
          <span>Liked</span>
        </button>
        <button
          type="button"
          className={`${styles.ytTabBtn} ${ytTab === 'playlists' ? styles.ytTabBtnActive : ''}`}
          onClick={() => setYtTab('playlists')}
        >
          <ListMusic size={12} />
          <span>Playlists</span>
        </button>
      </div>

      {ytTab === 'search' && (
        <form className={styles.searchForm} onSubmit={handleSearch}>
          <input
            type="text"
            className={styles.input}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search songs, artists, live sets..."
          />
          <Button type="submit" className={styles.miniPrimaryBtn} disabled={!hasApiAccess}>
            <Search size={13} />
          </Button>
        </form>
      )}

      {selectedPlaylist && (
        <div className={styles.resultsHeader}>
          <button
            type="button"
            className={styles.backBtn}
            onClick={() => setSelectedPlaylist(null)}
          >
            ← {selectedPlaylist.title}
          </button>
          {tracks.length > 0 && (
            <div className={styles.resultsActions}>
              {onImportToLibrary && (
                <button
                  type="button"
                  className={styles.miniSecondaryBtn}
                  onClick={() =>
                    void handleImportPlaylistToLibrary(selectedPlaylist, tracks)
                  }
                  title="Import to Local Playlists"
                >
                  <Download size={12} />
                </button>
              )}
              <button
                type="button"
                className={styles.miniPrimaryBtn}
                onClick={() => onPlayTracks(tracks)}
              >
                <Play size={12} />
                <span>Play All</span>
              </button>
            </div>
          )}
        </div>
      )}

      <div className={styles.resultsList}>
        {loading ? (
          <div className={styles.centerState}>
            <Loader2 size={18} className={styles.spin} />
          </div>
        ) : errorMsg ? (
          <div className={styles.errorText}>{errorMsg}</div>
        ) : ytTab === 'playlists' && !selectedPlaylist ? (
          !auth.accessToken ? (
            <div className={styles.centerState}>
              Sign in with Google to view, import, and save to your YouTube Music playlists & saved albums.
            </div>
          ) : playlists.length === 0 ? (
            <div className={styles.centerState}>No playlists found.</div>
          ) : (
            playlists.map((pl) => (
              <div key={pl.id} className={styles.resultRow}>
                <button
                  type="button"
                  className={styles.resultMainBtn}
                  onClick={() => void handleOpenPlaylist(pl)}
                >
                  <span className={styles.resultThumb}>
                    {pl.thumbnail ? (
                      <img src={pl.thumbnail} alt="" className={styles.resultThumbImg} />
                    ) : (
                      <ListMusic size={14} />
                    )}
                  </span>
                  <span className={styles.resultMeta}>
                    <span className={styles.resultTitle}>{pl.title}</span>
                    <span className={styles.resultSub}>{pl.itemCount} tracks</span>
                  </span>
                </button>
                {onImportToLibrary && (
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => void handleImportPlaylistToLibrary(pl)}
                    title="Import Playlist to Library"
                  >
                    <Download size={14} />
                  </button>
                )}
              </div>
            ))
          )
        ) : !hasApiAccess && (ytTab === 'discover' || ytTab === 'search') ? (
          <div className={styles.centerState}>
            Paste any YouTube / YT Music URL above to play immediately, or add a Google Client ID / API key for Discover & Search.
          </div>
        ) : !auth.accessToken && ytTab === 'liked' ? (
          <div className={styles.centerState}>
            Sign in with Google to access your Liked Music.
          </div>
        ) : tracks.length === 0 ? (
          <div className={styles.centerState}>No tracks loaded yet.</div>
        ) : (
          tracks.map((track) => (
            <div key={track.id} className={styles.resultRow}>
              <button
                type="button"
                className={styles.resultMainBtn}
                onClick={() => onPlayTracks([track])}
              >
                <span className={styles.resultThumb}>
                  {track.artwork ? (
                    <img src={track.artwork} alt="" className={styles.resultThumbImg} />
                  ) : (
                    <Music size={14} />
                  )}
                </span>
                <span className={styles.resultMeta}>
                  <span className={styles.resultTitle}>{track.title}</span>
                  <span className={styles.resultSub}>{track.artist}</span>
                </span>
              </button>
              {auth.accessToken && (
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => void openSaveToYtPicker(track)}
                  title="Save to YouTube Playlist"
                >
                  <Plus size={14} />
                </button>
              )}
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => onAppendTracks([track])}
                title="Add to Queue"
              >
                <ListPlus size={14} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
