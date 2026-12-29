import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderSearch,
  HardDrive,
  ListPlus,
  Loader2,
  Music,
  Play,
  Radio,
  Search,
  Server
} from 'lucide-react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { useToast } from '@/components/ui/ToastProvider';
import { getTranslations } from '@/i18n/translations';
import { saveLocalMediaFile } from '@/utils/localMediaStore';
import { createDirectTrack } from '@/utils/playlistParser';
import {
  resolveStreamingServiceUrl,
  searchJellyfin,
  searchNavidrome,
  searchPlex,
  searchRadioStations,
  type EmbeddedServiceResult
} from '@/utils/mediaSources';
import { YouTubeMusicPanel } from './YouTubeMusicPanel';
import type {
  Locale,
  MediaServerConnection,
  MediaSourceProviderId,
  MediaSourcesConfig,
  MediaTrack
} from '@/types';
import styles from './MediaSourcesPanel.module.css';

const SOURCES_CONFIG_KEY = 'larico_media_sources_v1';

function loadSourcesConfig(): MediaSourcesConfig {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SOURCES_CONFIG_KEY);
    return raw ? (JSON.parse(raw) as MediaSourcesConfig) : {};
  } catch {
    return {};
  }
}

export interface MediaSourcesPanelProps {
  locale: Locale;
  onPlayTracks: (tracks: MediaTrack[]) => void;
  onAppendTracks: (tracks: MediaTrack[]) => void;
  onImportToLibrary?: (playlistName: string, tracks: MediaTrack[]) => void;
}

const STREAMING_PLATFORMS: {
  id: 'youtube' | 'soundcloud' | 'spotify' | 'yandex' | 'pandora';
  label: string;
  placeholder: string;
}[] = [
  {
    id: 'youtube',
    label: 'YouTube / YT Music',
    placeholder: 'https://www.youtube.com/watch?v=...'
  },
  {
    id: 'soundcloud',
    label: 'SoundCloud',
    placeholder: 'https://soundcloud.com/artist/track'
  },
  {
    id: 'spotify',
    label: 'Spotify',
    placeholder: 'https://open.spotify.com/track/...'
  },
  {
    id: 'yandex',
    label: 'Yandex Music',
    placeholder: 'https://music.yandex.com/album/...'
  },
  {
    id: 'pandora',
    label: 'Pandora',
    placeholder: 'https://www.pandora.com/station/...'
  }
];

export function MediaSourcesPanel({
  locale,
  onPlayTracks,
  onAppendTracks,
  onImportToLibrary
}: MediaSourcesPanelProps) {
  const t = getTranslations(locale).mediaPlayer;
  const { showToast } = useToast();
  const folderScanRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<MediaSourcesConfig>(loadSourcesConfig);
  const [activeProvider, setActiveProvider] = useState<MediaSourceProviderId | null>(null);

  // Search / results state
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<MediaTrack[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Server connection form state
  const [srvUrl, setSrvUrl] = useState('');
  const [srvUser, setSrvUser] = useState('');
  const [srvSecret, setSrvSecret] = useState('');

  // Streaming platform embed state
  const [platformUrl, setPlatformUrl] = useState('');
  const [embeddedResult, setEmbeddedResult] = useState<EmbeddedServiceResult | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SOURCES_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // Ignore quota errors
    }
  }, [config]);

  const openProvider = (id: MediaSourceProviderId) => {
    setActiveProvider(id);
    setResults([]);
    setErrorMsg(null);
    setQuery('');
    setEmbeddedResult(null);
    setPlatformUrl('');

    if (id === 'jellyfin' || id === 'navidrome' || id === 'plex') {
      const existing = config[id];
      setSrvUrl(existing?.url ?? '');
      setSrvUser(existing?.username ?? '');
      setSrvSecret(existing?.secret ?? '');
    }

    if (id === 'radio') {
      void runRadioSearch('');
    }
  };

  const runRadioSearch = async (q: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const tracks = await searchRadioStations(q);
      setResults(tracks);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleServerConnectOrSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (
      activeProvider !== 'jellyfin' &&
      activeProvider !== 'navidrome' &&
      activeProvider !== 'plex'
    ) {
      return;
    }

    const conn: MediaServerConnection = {
      url: srvUrl.trim(),
      username: srvUser.trim() || undefined,
      secret: srvSecret.trim(),
      connected: true
    };
    if (!conn.url || !conn.secret) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      let tracks: MediaTrack[] = [];
      if (activeProvider === 'jellyfin') {
        tracks = await searchJellyfin(conn, query);
      } else if (activeProvider === 'navidrome') {
        tracks = await searchNavidrome(conn, query);
      } else if (activeProvider === 'plex') {
        tracks = await searchPlex(conn, query);
      }
      setConfig((prev) => ({ ...prev, [activeProvider]: conn }));
      setResults(tracks);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnectServer = (id: 'jellyfin' | 'navidrome' | 'plex') => {
    setConfig((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setSrvUrl('');
    setSrvUser('');
    setSrvSecret('');
    setResults([]);
  };

  const handleLocalFolderScan = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setLoading(true);
    setErrorMsg(null);
    const scanned: MediaTrack[] = [];
    try {
      for (const file of Array.from(files)) {
        const lower = file.name.toLowerCase();
        if (
          lower.endsWith('.mp3') ||
          lower.endsWith('.aac') ||
          lower.endsWith('.m4a') ||
          lower.endsWith('.mp4') ||
          lower.endsWith('.webm') ||
          lower.endsWith('.wav') ||
          lower.endsWith('.ogg') ||
          lower.endsWith('.flac')
        ) {
          const url = await saveLocalMediaFile(file);
          const cleanName = file.name.replace(/\.[^.]+$/, '');
          const track = createDirectTrack(url, cleanName, 'Local Library');
          track.kind = lower.endsWith('.mp4') || lower.endsWith('.webm') ? 'video' : 'audio';
          track.format = lower.endsWith('.mp3')
            ? 'mp3'
            : lower.endsWith('.aac') || lower.endsWith('.m4a')
              ? 'aac'
              : lower.endsWith('.mp4') || lower.endsWith('.webm')
                ? 'mp4'
                : 'stream';
          track.group = 'Local Audio';
          scanned.push(track);
        }
      }
      setResults(scanned);
      if (scanned.length === 0) {
        setErrorMsg(t.sourcesNoResults);
      } else {
        showToast({
          variant: 'success',
          title: t.addedToast,
          description: `${scanned.length} ${t.tracksCountLabel}`
        });
      }
    } finally {
      e.target.value = '';
      setLoading(false);
    }
  };

  const handlePlatformResolve = async (e: FormEvent) => {
    e.preventDefault();
    if (
      activeProvider !== 'youtube' &&
      activeProvider !== 'soundcloud' &&
      activeProvider !== 'spotify' &&
      activeProvider !== 'yandex' &&
      activeProvider !== 'pandora'
    ) {
      return;
    }
    if (!platformUrl.trim()) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const resolved = await resolveStreamingServiceUrl(activeProvider, platformUrl);
      setEmbeddedResult(resolved);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setLoading(false);
    }
  };

  const renderTrackResults = () => (
    <div className={styles.resultsWrap}>
      {results.length > 0 && (
        <div className={styles.resultsHeader}>
          <span className={styles.resultsCount}>
            {results.length} {t.tracksCountLabel}
          </span>
          <div className={styles.resultsActions}>
            <button
              type="button"
              className={styles.miniPrimaryBtn}
              onClick={() => onPlayTracks(results)}
            >
              <Play size={12} />
              <span>{t.sourcesPlayAll}</span>
            </button>
            <button
              type="button"
              className={styles.miniSecondaryBtn}
              onClick={() => onAppendTracks(results)}
            >
              <ListPlus size={12} />
              <span>{t.sourcesAddQueue}</span>
            </button>
          </div>
        </div>
      )}

      <div className={styles.resultsList}>
        {loading ? (
          <div className={styles.centerState}>
            <Loader2 size={20} className={styles.spin} />
          </div>
        ) : errorMsg ? (
          <div className={styles.errorText}>{errorMsg}</div>
        ) : results.length === 0 ? (
          <div className={styles.centerState}>{t.sourcesNoResults}</div>
        ) : (
          results.map((track) => (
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
                  <span className={styles.resultSub}>
                    {track.artist} · {track.format.toUpperCase()}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => onAppendTracks([track])}
                title={t.appendQueueBtn}
              >
                <ListPlus size={14} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );

  // Detail view for a selected provider
  if (activeProvider) {
    const platformMeta = STREAMING_PLATFORMS.find((p) => p.id === activeProvider);

    return (
      <div className={styles.detailWrap}>
        <input
          ref={folderScanRef}
          type="file"
          webkitdirectory=""
          multiple
          className={styles.hiddenInput}
          onChange={handleLocalFolderScan}
        />

        <div className={styles.detailHeader}>
          <button
            type="button"
            className={styles.backBtn}
            onClick={() => setActiveProvider(null)}
          >
            <ArrowLeft size={14} />
            <span>
              {activeProvider === 'radio'
                ? 'Radio Online'
                : activeProvider === 'local-library'
                  ? 'Local Audio Library'
                  : activeProvider === 'jellyfin'
                    ? 'Jellyfin'
                    : activeProvider === 'navidrome'
                      ? 'Navidrome / Subsonic'
                      : activeProvider === 'plex'
                        ? 'Plex'
                        : platformMeta?.label}
            </span>
          </button>

          {(activeProvider === 'jellyfin' ||
            activeProvider === 'navidrome' ||
            activeProvider === 'plex') &&
            config[activeProvider]?.connected && (
              <button
                type="button"
                className={styles.disconnectBtn}
                onClick={() => handleDisconnectServer(activeProvider)}
              >
                {t.sourcesDisconnect}
              </button>
            )}
        </div>

        {/* Radio Online Search */}
        {activeProvider === 'radio' && (
          <>
            <form
              className={styles.searchForm}
              onSubmit={(e) => {
                e.preventDefault();
                void runRadioSearch(query);
              }}
            >
              <input
                type="text"
                className={styles.input}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.sourcesSearchRadio}
              />
              <Button type="submit" className={styles.miniPrimaryBtn}>
                <Search size={13} />
              </Button>
            </form>
            {renderTrackResults()}
          </>
        )}

        {/* Local Audio Folder Scan */}
        {activeProvider === 'local-library' && (
          <>
            <div className={styles.scanBox}>
              <Button
                type="button"
                hoverScale={1.02}
                tapScale={0.97}
                className={styles.scanBtn}
                onClick={() => folderScanRef.current?.click()}
              >
                <FolderSearch size={16} />
                <span>{t.sourcesScanFolder}</span>
              </Button>
            </div>
            {renderTrackResults()}
          </>
        )}

        {/* Self-Hosted Servers: Jellyfin / Navidrome / Plex */}
        {(activeProvider === 'jellyfin' ||
          activeProvider === 'navidrome' ||
          activeProvider === 'plex') && (
          <>
            <form className={styles.serverForm} onSubmit={handleServerConnectOrSearch}>
              <input
                type="url"
                className={styles.input}
                value={srvUrl}
                onChange={(e) => setSrvUrl(e.target.value)}
                placeholder={`${t.sourcesServerUrl} (https://...)`}
                required
              />
              {activeProvider === 'navidrome' && (
                <input
                  type="text"
                  className={styles.input}
                  value={srvUser}
                  onChange={(e) => setSrvUser(e.target.value)}
                  placeholder={t.sourcesUsername}
                  required
                />
              )}
              <input
                type="password"
                className={styles.input}
                value={srvSecret}
                onChange={(e) => setSrvSecret(e.target.value)}
                placeholder={t.sourcesSecret}
                required
              />
              <div className={styles.searchForm}>
                <input
                  type="text"
                  className={styles.input}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.sourcesSearchMedia}
                />
                <Button type="submit" className={styles.miniPrimaryBtn} disabled={loading}>
                  {loading ? <Loader2 size={13} className={styles.spin} /> : <Search size={13} />}
                  <span>{t.sourcesConnect}</span>
                </Button>
              </div>
            </form>
            {renderTrackResults()}
          </>
        )}

        {/* YouTube Music Full Experience */}
        {activeProvider === 'youtube' && (
          <YouTubeMusicPanel
            locale={locale}
            onPlayTracks={onPlayTracks}
            onAppendTracks={onAppendTracks}
            onImportToLibrary={onImportToLibrary}
          />
        )}

        {/* Other Streaming Platforms: SoundCloud, Spotify, Yandex, Pandora */}
        {platformMeta && activeProvider !== 'youtube' && (
          <div className={styles.platformWrap}>
            <p className={styles.hintText}>{t.sourcesEmbedHint}</p>
            <form className={styles.searchForm} onSubmit={handlePlatformResolve}>
              <input
                type="url"
                className={styles.input}
                value={platformUrl}
                onChange={(e) => setPlatformUrl(e.target.value)}
                placeholder={platformMeta.placeholder}
                required
              />
              <Button type="submit" className={styles.miniPrimaryBtn} disabled={loading}>
                {loading ? <Loader2 size={13} className={styles.spin} /> : <Play size={13} />}
              </Button>
            </form>

            {embeddedResult && (
              <div className={styles.embedCard}>
                <div className={styles.embedHeader}>
                  {embeddedResult.thumbnail && (
                    <img
                      src={embeddedResult.thumbnail}
                      alt=""
                      className={styles.embedThumb}
                    />
                  )}
                  <div className={styles.resultMeta}>
                    <span className={styles.resultTitle}>{embeddedResult.title}</span>
                    <span className={styles.resultSub}>{embeddedResult.author}</span>
                  </div>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => void openUrl(embeddedResult.externalUrl).catch(() => {})}
                    title="Open externally"
                  >
                    <ExternalLink size={14} />
                  </button>
                </div>

                {embeddedResult.embedUrl && (
                  <iframe
                    src={embeddedResult.embedUrl}
                    title={embeddedResult.title}
                    className={styles.embedFrame}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                  />
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // Root Sources Directory
  return (
    <div className={styles.sourcesRoot}>
      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>Radio & Local</h3>
        <div className={styles.cardGrid}>
          <button
            type="button"
            className={styles.sourceCard}
            onClick={() => openProvider('radio')}
          >
            <span className={styles.sourceIcon}>
              <Radio size={16} />
            </span>
            <span className={styles.sourceMeta}>
              <span className={styles.sourceName}>Radio Online / TuneIn</span>
              <span className={styles.sourceDesc}>Live global MP3, AAC & M3U8 stations</span>
            </span>
          </button>

          <button
            type="button"
            className={styles.sourceCard}
            onClick={() => openProvider('local-library')}
          >
            <span className={styles.sourceIcon}>
              <HardDrive size={16} />
            </span>
            <span className={styles.sourceMeta}>
              <span className={styles.sourceName}>Local Audio Library</span>
              <span className={styles.sourceDesc}>Scan local folders (MP3, FLAC, AAC, MP4)</span>
            </span>
          </button>
        </div>
      </div>

      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>Self-Hosted Media Servers</h3>
        <div className={styles.cardGrid}>
          {(['jellyfin', 'navidrome', 'plex'] as const).map((srv) => {
            const connected = Boolean(config[srv]?.connected);
            const label =
              srv === 'jellyfin'
                ? 'Jellyfin'
                : srv === 'navidrome'
                  ? 'Navidrome / Subsonic'
                  : 'Plex';
            return (
              <button
                key={srv}
                type="button"
                className={styles.sourceCard}
                onClick={() => openProvider(srv)}
              >
                <span className={styles.sourceIcon}>
                  <Server size={16} />
                </span>
                <span className={styles.sourceMeta}>
                  <span className={styles.sourceName}>{label}</span>
                  <span className={styles.sourceDesc}>
                    {connected ? config[srv]?.url : 'Connect server & stream library'}
                  </span>
                </span>
                {connected && (
                  <span className={styles.connectedBadge}>
                    <CheckCircle2 size={12} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className={styles.section}>
        <h3 className={styles.sectionTitle}>Streaming Platforms</h3>
        <div className={styles.cardGrid}>
          {STREAMING_PLATFORMS.map((plt) => (
            <button
              key={plt.id}
              type="button"
              className={styles.sourceCard}
              onClick={() => openProvider(plt.id)}
            >
              <span className={styles.sourceIcon}>
                <Cloud size={16} />
              </span>
              <span className={styles.sourceMeta}>
                <span className={styles.sourceName}>{plt.label}</span>
                <span className={styles.sourceDesc}>Paste URL & embedded playback</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
