import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  Calculator as CalculatorIcon,
  Disc3,
  Users,
  Wallet,
  Layers,
  Settings,
  Globe,
  Sun,
  Moon,
  Laptop,
  Menu,
  X,
  LogIn,
  LogOut,
  Lock,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Home,
  Copy,
  Plus,
  ExternalLink,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Loader2
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow, { continuous } from '@number-flow/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import SpotlightCard from '@/components/react-bits/SpotlightCard';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { StorageSetup } from '@/components/auth/StorageSetup';
import { Calculator } from '@/components/calculator/Calculator';
import { MediaPlayer } from '@/components/media-player/MediaPlayer';
import { MultiSession } from '@/components/multi-session/MultiSession';
import { PreferencesPanel } from '@/components/preferences/PreferencesPanel';
import { useToast } from '@/components/ui/ToastProvider';
import { useMultiSession } from '@/hooks/useMultiSession';
import { useMediaPlayer } from '@/hooks/useMediaPlayer';
import { loadYtmAuth, saveYtmAuth } from '@/utils/youtubeMusic';
import { isTauriDesktop, multiSessionBridge } from '@/utils/multiSessionBridge';
import {
  initNativeNotificationListener,
  sendNativeSessionNotification
} from '@/utils/sessionNotifications';
import { getTranslations } from '@/i18n/translations';
import type { CurrencyCode, Locale, LocaleMode, ThemeMode, ToolboxAppId, UserPreferences } from '@/types';
import styles from './App.module.css';

const PREFS_STORAGE_KEY = 'larico_user_preferences_v1';
const AUTH_SESSION_KEY = 'larico_auth_session_v1';
const LOCAL_ACCOUNTS_KEY = 'larico_local_accounts_v1';
const SESSION_PASSPHRASE_KEY = 'larico_session_passphrase';

function detectRegionLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en';
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  const primary = (langs[0] || 'en').toLowerCase();
  return primary.startsWith('es') ? 'es' : 'en';
}

function detectRegionCurrency(): CurrencyCode {
  if (typeof navigator === 'undefined') return 'USD';
  const lang = (navigator.language || '').toUpperCase();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (lang.includes('-PE') || tz === 'America/Lima') {
    return 'PEN';
  }
  return 'USD';
}

function createDefaultPreferences(): UserPreferences {
  return {
    locale: 'auto',
    theme: 'auto',
    currency: detectRegionCurrency(),
    storageProvider: 'local',
    storageFolder: '',
    storageToken: '',
    databaseUrl: '',
    username: 'Local User',
    email: '',
    registeredAt: new Date().toISOString()
  };
}

function loadPreferences(): UserPreferences {
  const defaults = createDefaultPreferences();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

function loadSession(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem(AUTH_SESSION_KEY) === '1';
}

function loadLocalAccounts(): UserPreferences[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export default function App() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(loadSession);
  const [needsStorageSetup, setNeedsStorageSetup] = useState<boolean>(false);
  const [masterPassphrase, setMasterPassphrase] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.sessionStorage.getItem(SESSION_PASSPHRASE_KEY) || '';
  });
  const [localAccounts, setLocalAccounts] = useState<UserPreferences[]>(loadLocalAccounts);
  const [activeApp, setActiveApp] = useState<ToolboxAppId>('calculator');
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [msCurrentUuid, setMsCurrentUuid] = useState<string | null>(null);
  const [msShowManager, setMsShowManager] = useState(true);
  const [msAddSignal, setMsAddSignal] = useState(0);
  const [sessionUnreadCounts, setSessionUnreadCounts] = useState<Record<string, number>>({});
  const [sessionNotifyPulse, setSessionNotifyPulse] = useState<Record<string, number>>({});
  const [preferences, setPreferences] = useState<UserPreferences>(loadPreferences);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);
  const multiSession = useMultiSession({
    enabled: isAuthenticated && !needsStorageSetup,
    databaseUrl: preferences.databaseUrl,
    accountKey: (preferences.email || preferences.username || '').trim().toLowerCase(),
    masterPassphrase
  });
  const mediaPlayer = useMediaPlayer();
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const passphraseRef = useRef(masterPassphrase);
  passphraseRef.current = masterPassphrase;
  const { showToast } = useToast();

  useEffect(() => {
    const applyOauthToken = async (token: string) => {
      const pending = window.localStorage.getItem('larico_pending_oauth_provider');
      window.localStorage.removeItem('larico_pending_oauth_provider');

      if (pending === 'youtube') {
        const ytm = loadYtmAuth();
        saveYtmAuth({ ...ytm, accessToken: token });
        window.dispatchEvent(new CustomEvent('larico-ytm-token', { detail: token }));
        showToast({
          variant: 'success',
          title: 'YouTube Music connected'
        });
        return;
      }

      const current = preferencesRef.current;
      const nextProvider =
        pending === 'dropbox' || pending === 'google-drive' || pending === 'onedrive'
          ? pending
          : current.storageProvider;
      const nextFolder =
        current.storageFolder.startsWith('/Users/') || current.storageFolder.startsWith('C:\\')
          ? ''
          : current.storageFolder;

      const updated: UserPreferences = {
        ...current,
        storageProvider: nextProvider,
        storageFolder: nextFolder,
        storageToken: token
      };

      setPreferences(updated);
      upsertLocalAccount(updated);

      if (updated.databaseUrl && '__TAURI_INTERNALS__' in window) {
        try {
          const pass = passphraseRef.current;
          const encryptedStorageToken =
            pass.length >= 8
              ? await invoke<string>('encrypt_vault_data', {
                  passphrase: pass,
                  plaintext: token
                })
              : null;

          await invoke<string>('sync_preferences_to_postgres', {
            databaseUrl: updated.databaseUrl,
            preferences: {
              locale: updated.locale,
              theme: updated.theme,
              currency: updated.currency,
              storageProvider: updated.storageProvider,
              storageFolder: updated.storageFolder,
              encryptedStorageToken,
              avatarDataUrl: updated.avatarDataUrl ?? null,
              username: updated.username,
              email: updated.email,
              registeredAt: updated.registeredAt
            }
          });
          showToast({
            variant: 'success',
            title: 'OAuth connected & synced to PostgreSQL',
            description: nextProvider
          });
          return;
        } catch {
          // Fall through to local toast
        }
      }

      showToast({
        variant: 'success',
        title: 'OAuth token connected',
        description: 'Stored locally on this device'
      });
    };

    const hash = window.location.hash;
    if (hash && hash.includes('access_token=')) {
      const params = new URLSearchParams(hash.slice(1));
      const token = params.get('access_token');
      if (token) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        void applyOauthToken(token);
      }
    }

    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;

    let unlisten: (() => void) | undefined;
    void listen<string>('oauth-token-received', (event) => {
      if (!event.payload) return;
      void applyOauthToken(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, [showToast]);

  useEffect(() => {
    const isTauriMac =
      typeof window !== 'undefined' &&
      '__TAURI_INTERNALS__' in window &&
      navigator.userAgent.includes('Macintosh');
    if (isTauriMac) {
      document.documentElement.setAttribute('data-tauri-macos', 'true');
    }
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setSystemTheme(media.matches ? 'dark' : 'light');
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  const resolvedTheme: 'light' | 'dark' =
    preferences.theme === 'auto' ? systemTheme : preferences.theme;

  const resolvedLocale: Locale =
    preferences.locale === 'auto' ? detectRegionLocale() : preferences.locale;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.setAttribute('lang', resolvedLocale);
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(preferences));
      window.localStorage.setItem(AUTH_SESSION_KEY, isAuthenticated ? '1' : '0');
      window.localStorage.setItem(LOCAL_ACCOUNTS_KEY, JSON.stringify(localAccounts));
      if (masterPassphrase) {
        window.sessionStorage.setItem(SESSION_PASSPHRASE_KEY, masterPassphrase);
      } else {
        window.sessionStorage.removeItem(SESSION_PASSPHRASE_KEY);
      }
    } catch {
      // Ignore quota errors
    }
  }, [preferences, isAuthenticated, localAccounts, masterPassphrase, resolvedTheme, resolvedLocale]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const t = getTranslations(resolvedLocale);

  const navItems: {
    id: ToolboxAppId;
    label: string;
    icon: typeof CalculatorIcon;
    requiresAuth: boolean;
  }[] = [
    { id: 'calculator', label: t.nav.calculator, icon: CalculatorIcon, requiresAuth: false },
    { id: 'media-player', label: t.nav.mediaPlayer, icon: Disc3, requiresAuth: false },
    { id: 'contacts', label: t.nav.contacts, icon: Users, requiresAuth: true },
    { id: 'wallet', label: t.nav.wallet, icon: Wallet, requiresAuth: true },
    { id: 'multi-session', label: t.nav.multiSession, icon: Layers, requiresAuth: true },
    { id: 'preferences', label: t.nav.preferences, icon: Settings, requiresAuth: true }
  ];

  const isUnlocked = isAuthenticated && !needsStorageSetup;
  const activeNavItem = navItems.find((item) => item.id === activeApp);
  const isLockedView = Boolean(activeNavItem?.requiresAuth && !isUnlocked);

  const upsertLocalAccount = (prefs: UserPreferences) => {
    const key = (prefs.email || prefs.username).trim().toLowerCase();
    if (!key) return;
    setLocalAccounts((prev) => {
      const filtered = prev.filter(
        (acc) => (acc.email || acc.username).trim().toLowerCase() !== key
      );
      return [prefs, ...filtered].slice(0, 10);
    });
  };

  const handleAuthenticated = (
    nextPrefs: UserPreferences,
    isNewRegistration: boolean,
    passphrase?: string
  ) => {
    setPreferences(nextPrefs);
    if (passphrase !== undefined) setMasterPassphrase(passphrase);
    upsertLocalAccount(nextPrefs);
    setIsAuthenticated(true);
    setNeedsStorageSetup(isNewRegistration);
  };

  const handleStorageComplete = (nextPrefs: UserPreferences, passphrase?: string) => {
    setPreferences(nextPrefs);
    if (passphrase !== undefined && passphrase.trim()) {
      setMasterPassphrase(passphrase.trim());
    }
    upsertLocalAccount(nextPrefs);
    setNeedsStorageSetup(false);
  };

  const handleSavePreferences = (nextPrefs: UserPreferences) => {
    setPreferences(nextPrefs);
    upsertLocalAccount(nextPrefs);
  };

  const handleLogout = () => {
    void multiSessionBridge.hideAllSessions().catch(() => {});
    setMenuOpen(false);
    setNeedsStorageSetup(false);
    setMasterPassphrase('');
    setIsAuthenticated(false);
    setActiveApp('calculator');
    showToast({ variant: 'info', title: t.toast.loggedOut });
  };

  const handleSelectApp = (id: ToolboxAppId) => {
    if (id === 'multi-session') {
      setMsShowManager(true);
    }
    void multiSessionBridge.hideAllSessions().catch(() => {});
    setActiveApp(id);
    setMenuOpen(false);
  };

  const handleQuickOpenSession = (uuid: string) => {
    setSessionUnreadCounts((prev) => {
      if (!prev[uuid]) return prev;
      const next = { ...prev };
      delete next[uuid];
      return next;
    });
    setActiveApp('multi-session');
    setMsCurrentUuid(uuid);
    setMsShowManager(false);
    setMenuOpen(false);
  };

  const quickOpenRef = useRef(handleQuickOpenSession);
  quickOpenRef.current = handleQuickOpenSession;
  const sessionStateRef = useRef({
    sessions: multiSession.sessions,
    activeApp,
    msShowManager,
    msCurrentUuid
  });
  sessionStateRef.current = {
    sessions: multiSession.sessions,
    activeApp,
    msShowManager,
    msCurrentUuid
  };

  useEffect(() => {
    void initNativeNotificationListener((uuid) => {
      quickOpenRef.current(uuid);
    });

    if (!isTauriDesktop()) return;

    let unlistenNotify: (() => void) | undefined;
    let unlistenTitle: (() => void) | undefined;

    void listen<{ uuid: string; title: string; body: string }>(
      'ms-session-notification',
      (event) => {
        const { uuid, title, body } = event.payload;
        const st = sessionStateRef.current;
        const sess = st.sessions.find((s) => s.uuid === uuid);
        if (!sess) return;

        const isFocusedOnSession =
          document.hasFocus() &&
          st.activeApp === 'multi-session' &&
          !st.msShowManager &&
          st.msCurrentUuid === uuid;

        if (!isFocusedOnSession) {
          setSessionUnreadCounts((prev) => ({
            ...prev,
            [uuid]: (prev[uuid] ?? 0) + 1
          }));
          setSessionNotifyPulse((prev) => ({
            ...prev,
            [uuid]: (prev[uuid] ?? 0) + 1
          }));

          void sendNativeSessionNotification({
            sessionUuid: uuid,
            sessionName: sess.name,
            title,
            body,
            icon: sess.icon,
            onSelectSession: (targetUuid) => quickOpenRef.current(targetUuid)
          });
        }
      }
    ).then((fn) => {
      unlistenNotify = fn;
    });

    void listen<{ uuid: string; title: string; unreadCount: number | null }>(
      'ms-session-title',
      (event) => {
        const { uuid, unreadCount } = event.payload;
        const st = sessionStateRef.current;
        const sess = st.sessions.find((s) => s.uuid === uuid);
        if (!sess) return;

        const isFocusedOnSession =
          document.hasFocus() &&
          st.activeApp === 'multi-session' &&
          !st.msShowManager &&
          st.msCurrentUuid === uuid;

        if (typeof unreadCount === 'number' && unreadCount > 0) {
          setSessionUnreadCounts((prev) => {
            const previous = prev[uuid] ?? 0;
            if (unreadCount > previous && !isFocusedOnSession) {
              setSessionNotifyPulse((p) => ({
                ...p,
                [uuid]: (p[uuid] ?? 0) + 1
              }));
              void sendNativeSessionNotification({
                sessionUuid: uuid,
                sessionName: sess.name,
                title: `${unreadCount} unread`,
                body: sess.url.replace(/^https?:\/\//, ''),
                icon: sess.icon,
                onSelectSession: (targetUuid) => quickOpenRef.current(targetUuid)
              });
            }
            return { ...prev, [uuid]: unreadCount };
          });
        } else if (unreadCount === null && isFocusedOnSession) {
          setSessionUnreadCounts((prev) => {
            if (!prev[uuid]) return prev;
            const next = { ...prev };
            delete next[uuid];
            return next;
          });
        }
      }
    ).then((fn) => {
      unlistenTitle = fn;
    });

    return () => {
      if (unlistenNotify) unlistenNotify();
      if (unlistenTitle) unlistenTitle();
    };
  }, []);

  const cycleLocale = () => {
    const order: LocaleMode[] = ['auto', 'en', 'es'];
    const next = order[(order.indexOf(preferences.locale) + 1) % order.length];
    setPreferences((prev) => ({ ...prev, locale: next }));
    const nextResolved = next === 'auto' ? detectRegionLocale() : next;
    showToast({
      variant: 'info',
      title: getTranslations(nextResolved).toast.langUpdated,
      description: next === 'auto' ? `AUTO (${nextResolved.toUpperCase()})` : next.toUpperCase()
    });
  };

  const cycleTheme = () => {
    const order: ThemeMode[] = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(preferences.theme) + 1) % order.length];
    setPreferences((prev) => ({ ...prev, theme: next }));
    showToast({
      variant: 'info',
      title: t.toast.themeUpdated,
      description: next.toUpperCase()
    });
  };

  const spotlightColor =
    resolvedTheme === 'dark' ? 'rgba(129, 120, 242, 0.28)' : 'rgba(91, 80, 214, 0.16)';

  const currentMsSession =
    multiSession.sessions.find((s) => s.uuid === msCurrentUuid) ?? null;
  const showEmbeddedUrlBar =
    isAuthenticated &&
    !needsStorageSetup &&
    activeApp === 'multi-session' &&
    !msShowManager &&
    currentMsSession !== null;

  const handleWindowDragMouseDown = (e: ReactMouseEvent<HTMLElement>) => {
    if (!isTauriDesktop() || e.buttons !== 1) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, select, textarea, [role="button"], [data-no-drag="true"]'
      )
    ) {
      return;
    }
    e.preventDefault();
    if (e.detail === 2) {
      void getCurrentWindow().toggleMaximize().catch(() => {});
    } else {
      void getCurrentWindow().startDragging().catch(() => {});
    }
  };

  return (
    <div className={styles.appLayout}>
      {/* Left Sidebar */}
      <aside
        className={`${styles.sidebar} ${sidebarCollapsed ? styles.sidebarCollapsed : ''}`}
        data-tauri-drag-region
        onMouseDown={handleWindowDragMouseDown}
      >
        <div className={styles.sidebarHeader}>
          <div className={styles.brand}>
            <img src="/icon-192.png" alt="Larico App" className={styles.logo} />
            {!sidebarCollapsed && <span className={styles.brandName}>{t.appName}</span>}
          </div>
          <button
            type="button"
            className={styles.collapseBtn}
            onClick={() => setSidebarCollapsed((c) => !c)}
            title="Toggle sidebar"
          >
            {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        <nav className={styles.sidebarNav} aria-label="Toolbox navigation">
          {navItems.map(({ id, label, icon: Icon, requiresAuth }) => {
            const isLocked = requiresAuth && !isUnlocked;
            const totalMsUnread =
              id === 'multi-session' && isUnlocked
                ? Object.values(sessionUnreadCounts).reduce((acc, n) => acc + n, 0)
                : 0;
            return (
              <Button
                key={id}
                type="button"
                hoverScale={1.01}
                tapScale={0.97}
                className={`${styles.sideNavBtn} ${activeApp === id ? styles.sideNavBtnActive : ''}`}
                onClick={() => handleSelectApp(id)}
                title={label}
              >
                <Icon size={17} />
                {!sidebarCollapsed && <span className={styles.sideNavLabel}>{label}</span>}
                {isLocked &&
                  (sidebarCollapsed ? (
                    <span className={styles.sideCollapsedLockBadge}>
                      <Lock size={9} />
                    </span>
                  ) : (
                    <Lock size={13} className={styles.sideLockIcon} />
                  ))}
                {id === 'media-player' &&
                  mediaPlayer.isPlaying &&
                  activeApp !== 'media-player' && (
                    <span className={styles.sidePlayingDot} aria-label="Playing" />
                  )}
                {totalMsUnread > 0 && (
                  <span
                    className={
                      sidebarCollapsed ? styles.sideCollapsedNavBadge : styles.sideUnreadBadge
                    }
                  >
                    <NumberFlow
                      value={totalMsUnread}
                      plugins={[continuous]}
                      className={styles.tabularBadge}
                    />
                  </span>
                )}
              </Button>
            );
          })}

          {/* Quick-access Multi-Session list in sidebar (expanded & collapsed) */}
          {isUnlocked && <div className={styles.sideDivider} />}
          {isUnlocked && !sidebarCollapsed ? (
            <div className={styles.sideSessionsSection}>
              <div className={styles.sideSectionHeader}>
                <span className={styles.sideSectionLabel}>{t.nav.multiSession}</span>
                <button
                  type="button"
                  className={styles.sideSectionAddBtn}
                  onClick={() => {
                    setActiveApp('multi-session');
                    setMsShowManager(true);
                    setMsAddSignal((n) => n + 1);
                  }}
                  title={t.multiSession.newSession}
                  aria-label={t.multiSession.newSession}
                >
                  <Plus size={13} />
                </button>
              </div>
              <div className={styles.sideSessionsBlock}>
                {multiSession.sessions.map((s) => {
                  const unread = sessionUnreadCounts[s.uuid] ?? 0;
                  const pulseKey = sessionNotifyPulse[s.uuid] ?? 0;
                  return (
                    <button
                      key={`${s.uuid}-${pulseKey}`}
                      type="button"
                      className={`${styles.sideSessionItem} ${
                        activeApp === 'multi-session' && !msShowManager && msCurrentUuid === s.uuid
                          ? styles.sideSessionItemActive
                          : ''
                      } ${unread > 0 ? styles.sessionNotifyAnimate : ''}`}
                      onClick={() => handleQuickOpenSession(s.uuid)}
                      title={unread > 0 ? `${s.name} (${unread})` : s.name}
                    >
                      <span
                        className={styles.sideSessionIcon}
                        style={{
                          backgroundColor:
                            s.color && s.color !== 'transparent'
                              ? s.color
                              : s.icon
                                ? 'transparent'
                                : 'var(--color-primary)'
                        }}
                      >
                        {s.icon ? (
                          <img
                            src={s.icon}
                            alt=""
                            className={styles.sideSessionImg}
                            style={
                              s.color === 'transparent'
                                ? { width: '92%', height: '92%' }
                                : undefined
                            }
                          />
                        ) : (
                          s.name.slice(0, 1).toUpperCase()
                        )}
                      </span>
                      <span className={styles.sideSessionName}>{s.name}</span>
                      {unread > 0 ? (
                        <span className={styles.sideUnreadBadge}>
                          <NumberFlow
                            value={unread}
                            plugins={[continuous]}
                            className={styles.tabularBadge}
                          />
                        </span>
                      ) : (
                        s.status === 'active' && <span className={styles.sideActiveDot} />
                      )}
                    </button>
                  );
                })}
                {multiSession.sessions.length === 0 && (
                  <button
                    type="button"
                    className={styles.sideNewSessionBtn}
                    onClick={() => {
                      setActiveApp('multi-session');
                      setMsShowManager(true);
                      setMsAddSignal((n) => n + 1);
                    }}
                  >
                    <Plus size={14} />
                    <span>{t.multiSession.newSession}</span>
                  </button>
                )}
              </div>
            </div>
          ) : isUnlocked ? (
            <div className={styles.sideSessionsCollapsed}>
              {multiSession.sessions.map((s) => {
                const unread = sessionUnreadCounts[s.uuid] ?? 0;
                const pulseKey = sessionNotifyPulse[s.uuid] ?? 0;
                return (
                  <button
                    key={`${s.uuid}-${pulseKey}`}
                    type="button"
                    className={`${styles.sideCollapsedSessionBtn} ${
                      activeApp === 'multi-session' && !msShowManager && msCurrentUuid === s.uuid
                        ? styles.sideCollapsedSessionBtnActive
                        : ''
                    } ${unread > 0 ? styles.sessionNotifyAnimate : ''}`}
                    onClick={() => handleQuickOpenSession(s.uuid)}
                    title={unread > 0 ? `${s.name} (${unread})` : s.name}
                  >
                    <span
                      className={styles.sideSessionIcon}
                      style={{
                        backgroundColor:
                          s.color && s.color !== 'transparent'
                            ? s.color
                            : s.icon
                              ? 'transparent'
                              : 'var(--color-primary)'
                      }}
                    >
                      {s.icon ? (
                        <img
                          src={s.icon}
                          alt=""
                          className={styles.sideSessionImg}
                          style={
                            s.color === 'transparent'
                              ? { width: '92%', height: '92%' }
                              : undefined
                          }
                        />
                      ) : (
                        s.name.slice(0, 1).toUpperCase()
                      )}
                    </span>
                    {unread > 0 ? (
                      <span className={styles.sideCollapsedUnreadBadge}>
                        <NumberFlow
                          value={unread}
                          plugins={[continuous]}
                          className={styles.tabularBadge}
                        />
                      </span>
                    ) : (
                      s.status === 'active' && <span className={styles.sideCollapsedActiveDot} />
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                className={styles.sideCollapsedAddBtn}
                onClick={() => {
                  setActiveApp('multi-session');
                  setMsShowManager(true);
                  setMsAddSignal((n) => n + 1);
                }}
                title={t.multiSession.newSession}
                aria-label={t.multiSession.newSession}
              >
                <Plus size={15} />
              </button>
            </div>
          ) : null}
        </nav>

        <div className={styles.sidebarFooter}>
          {isAuthenticated ? (
            <button
              type="button"
              className={styles.sideProfileBtn}
              onClick={() => handleSelectApp('preferences')}
              title={preferences.username || preferences.email}
            >
              <span className={styles.headerAvatarBtn}>
                {preferences.avatarDataUrl ? (
                  <img
                    src={preferences.avatarDataUrl}
                    alt={preferences.username}
                    className={styles.headerAvatarImg}
                  />
                ) : (
                  (preferences.username.trim() || preferences.email.trim() || 'L')
                    .slice(0, 1)
                    .toUpperCase()
                )}
              </span>
              {!sidebarCollapsed && (
                <span className={styles.sideProfileMeta}>
                  <span className={styles.sideProfileName}>{preferences.username || 'User'}</span>
                  <span className={styles.sideProfileEmail}>
                    {preferences.email || t.nav.preferences}
                  </span>
                </span>
              )}
            </button>
          ) : (
            <button
              type="button"
              className={styles.sideProfileBtn}
              onClick={() => handleSelectApp('preferences')}
              title={t.auth.loginBtn}
            >
              <span className={styles.headerAvatarBtn}>
                <LogIn size={15} />
              </span>
              {!sidebarCollapsed && (
                <span className={styles.sideProfileMeta}>
                  <span className={styles.sideProfileName}>{t.auth.loginBtn}</span>
                  <span className={styles.sideProfileEmail}>{t.nav.preferences}</span>
                </span>
              )}
            </button>
          )}
        </div>
      </aside>

      {/* Right Workspace (Top Bar + Content) */}
      <div className={styles.mainColumn}>
        <header
          className={styles.topBar}
          data-tauri-drag-region
          onMouseDown={handleWindowDragMouseDown}
        >
          <div className={styles.mobileBrand}>
            <Button
              type="button"
              hoverScale={1.04}
              tapScale={0.94}
              className={styles.hamburgerBtn}
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label="Toggle navigation menu"
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </Button>
            <img src="/icon-192.png" alt="Larico App" className={styles.logo} />
          </div>

          {showEmbeddedUrlBar && currentMsSession ? (
            <div className={styles.topUrlWrap}>
              <div className={styles.browserNavBtns}>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={() => void multiSessionBridge.navigateSession(currentMsSession.uuid, 'back')}
                  title="Back"
                >
                  <ArrowLeft size={15} />
                </button>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={() => void multiSessionBridge.navigateSession(currentMsSession.uuid, 'forward')}
                  title="Forward"
                >
                  <ArrowRight size={15} />
                </button>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={() => void multiSessionBridge.navigateSession(currentMsSession.uuid, 'reload')}
                  title="Reload"
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={() => setMsShowManager(true)}
                  title={t.multiSession.title}
                >
                  <Home size={15} />
                </button>
              </div>

              <div className={styles.urlPill}>
                {currentMsSession.icon && (
                  <img src={currentMsSession.icon} alt="" className={styles.urlFavicon} />
                )}
                <span className={styles.urlText}>{currentMsSession.url}</span>
                <button
                  type="button"
                  className={styles.barCopyBtn}
                  onClick={() => {
                    void navigator.clipboard.writeText(currentMsSession.url);
                    showToast({ variant: 'success', title: t.multiSession.copiedUrl });
                  }}
                  title="Copy URL"
                >
                  <Copy size={13} />
                </button>
              </div>

              <div className={styles.browserNavBtns}>
                <button
                  type="button"
                  className={styles.barChipBtn}
                  onClick={() => {
                    setMsShowManager(true);
                    setMsAddSignal((n) => n + 1);
                  }}
                >
                  <Plus size={14} />
                  <span>{t.multiSession.newSession}</span>
                </button>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={() => void openUrl(currentMsSession.url).catch(() => {})}
                  title="Open in system browser"
                >
                  <ExternalLink size={14} />
                </button>
                <button
                  type="button"
                  className={styles.barIconBtn}
                  onClick={async () => {
                    await multiSession.sleepSession(currentMsSession);
                    setMsCurrentUuid(null);
                    setMsShowManager(true);
                    showToast({
                      variant: 'info',
                      title: t.multiSession.sessionSleeping,
                      description: currentMsSession.name
                    });
                  }}
                  title={t.multiSession.sleepBtn}
                >
                  <Moon size={15} />
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.topToolWrap}>
              <div className={styles.topToolTitle}>
                {navItems.find((n) => n.id === activeApp)?.label}
              </div>

              {(activeApp !== 'media-player' || isLockedView) && mediaPlayer.currentTrack && (
                <div className={styles.topMiniPlayer} data-no-drag="true">
                  <button
                    type="button"
                    className={styles.miniPlayerInfo}
                    onClick={() => handleSelectApp('media-player')}
                    title={t.nav.mediaPlayer}
                  >
                    <span
                      className={`${styles.miniPlayerDisc} ${
                        mediaPlayer.isPlaying ? styles.miniPlayerDiscSpin : ''
                      }`}
                    >
                      {mediaPlayer.currentTrack.artwork ? (
                        <img
                          src={mediaPlayer.currentTrack.artwork}
                          alt=""
                          className={styles.miniPlayerArt}
                        />
                      ) : (
                        <Disc3 size={14} />
                      )}
                    </span>
                    <span className={styles.miniPlayerText}>
                      <span className={styles.miniPlayerTitle}>
                        {mediaPlayer.currentTrack.title}
                      </span>
                      <span className={styles.miniPlayerSub}>
                        {mediaPlayer.currentTrack.artist}
                      </span>
                    </span>
                  </button>

                  <div className={styles.miniPlayerControls}>
                    <button
                      type="button"
                      className={styles.miniCtrlBtn}
                      onClick={() => mediaPlayer.playPrevious()}
                      disabled={mediaPlayer.queue.length === 0}
                      title="Previous"
                    >
                      <SkipBack size={14} />
                    </button>
                    <button
                      type="button"
                      className={styles.miniPlayBtn}
                      onClick={() => mediaPlayer.togglePlay()}
                      disabled={mediaPlayer.queue.length === 0}
                      title={mediaPlayer.isPlaying ? 'Pause' : 'Play'}
                    >
                      {mediaPlayer.isBuffering ? (
                        <Loader2 size={14} className={styles.miniSpin} />
                      ) : mediaPlayer.isPlaying ? (
                        <Pause size={14} />
                      ) : (
                        <Play size={14} />
                      )}
                    </button>
                    <button
                      type="button"
                      className={styles.miniCtrlBtn}
                      onClick={() => mediaPlayer.playNext()}
                      disabled={mediaPlayer.queue.length === 0}
                      title="Next"
                    >
                      <SkipForward size={14} />
                    </button>
                    <div className={styles.miniVolumeWrap}>
                      <button
                        type="button"
                        className={styles.miniCtrlBtn}
                        onClick={() => mediaPlayer.toggleMute()}
                        title={mediaPlayer.isMuted ? 'Unmute' : 'Mute'}
                      >
                        {mediaPlayer.isMuted || mediaPlayer.volume === 0 ? (
                          <VolumeX size={14} />
                        ) : (
                          <Volume2 size={14} />
                        )}
                      </button>
                      <div className={styles.miniVolumePopover}>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={mediaPlayer.isMuted ? 0 : mediaPlayer.volume}
                          onChange={(e) => mediaPlayer.setVolume(Number(e.target.value))}
                          className={styles.miniVolumeSlider}
                          aria-label="Volume"
                        />
                        <span className={styles.miniVolumePct}>
                          <NumberFlow
                            value={Math.round(
                              (mediaPlayer.isMuted ? 0 : mediaPlayer.volume) * 100
                            )}
                            suffix="%"
                            plugins={[continuous]}
                          />
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className={styles.actions}>
            <button
              type="button"
              className={styles.utilityBtn}
              onClick={cycleTheme}
              title={`Theme: ${preferences.theme.toUpperCase()}`}
            >
              {preferences.theme === 'auto' ? (
                <Laptop size={14} />
              ) : preferences.theme === 'dark' ? (
                <Moon size={14} />
              ) : (
                <Sun size={14} />
              )}
            </button>
            <button
              type="button"
              className={styles.utilityBtn}
              onClick={cycleLocale}
              title={`Language: ${preferences.locale.toUpperCase()} (${resolvedLocale.toUpperCase()})`}
            >
              <Globe size={14} />
              <span>
                {preferences.locale === 'auto'
                  ? `AUTO (${resolvedLocale.toUpperCase()})`
                  : preferences.locale.toUpperCase()}
              </span>
            </button>
            {isAuthenticated ? (
              <button
                type="button"
                className={`${styles.utilityBtn} ${styles.logoutDesktopBtn}`}
                onClick={handleLogout}
                title={t.auth.logoutBtn}
              >
                <LogOut size={14} />
              </button>
            ) : (
              <button
                type="button"
                className={`${styles.utilityBtn} ${styles.logoutDesktopBtn}`}
                onClick={() => handleSelectApp('preferences')}
                title={t.auth.loginBtn}
              >
                <LogIn size={14} />
              </button>
            )}
          </div>
        </header>

        <AnimatePresence>
          {menuOpen && (
            <>
              <motion.div
                className={styles.menuBackdrop}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                onClick={() => setMenuOpen(false)}
              />
              <motion.nav
                className={styles.mobileMenu}
                aria-label="Mobile navigation"
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                {navItems.map(({ id, label, icon: Icon, requiresAuth }) => {
                  const isLocked = requiresAuth && !isUnlocked;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`${styles.mobileNavBtn} ${activeApp === id ? styles.mobileNavBtnActive : ''}`}
                      onClick={() => handleSelectApp(id)}
                    >
                      <Icon size={17} />
                      <span className={styles.mobileNavLabel}>{label}</span>
                      {isLocked && <Lock size={14} className={styles.sideLockIcon} />}
                    </button>
                  );
                })}
                {isAuthenticated ? (
                  <button
                    type="button"
                    className={`${styles.mobileNavBtn} ${styles.mobileLogoutBtn}`}
                    onClick={handleLogout}
                  >
                    <LogOut size={17} />
                    <span>{t.auth.logoutBtn}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.mobileNavBtn}
                    onClick={() => handleSelectApp('preferences')}
                  >
                    <LogIn size={17} />
                    <span>{t.auth.loginBtn}</span>
                  </button>
                )}
              </motion.nav>
            </>
          )}
        </AnimatePresence>

        <main
          className={`${styles.content} ${showEmbeddedUrlBar ? styles.contentEmbedded : ''} ${
            !isLockedView && activeApp === 'media-player' ? styles.contentFixed : ''
          }`}
        >
          {/* Keep MediaPlayer mounted while a track is active so playback continues across apps */}
          {((!isLockedView && activeApp === 'media-player') || mediaPlayer.currentTrack !== null) && (
            <div
              hidden={!(!isLockedView && activeApp === 'media-player')}
              style={!isLockedView && activeApp === 'media-player' ? undefined : { display: 'none' }}
              className={
                !isLockedView && activeApp === 'media-player'
                  ? styles.mediaPlayerHost
                  : styles.mediaPlayerHidden
              }
            >
              <MediaPlayer
                locale={resolvedLocale}
                resolvedTheme={resolvedTheme}
                mediaPlayer={mediaPlayer}
              />
            </div>
          )}

          {isLockedView ? (
            !isAuthenticated ? (
              <AuthScreen
                resolvedLocale={resolvedLocale}
                resolvedTheme={resolvedTheme}
                defaultPreferences={createDefaultPreferences()}
                localAccounts={localAccounts}
                onAuthenticated={handleAuthenticated}
                onContinueGuest={() => setActiveApp('calculator')}
              />
            ) : (
              <StorageSetup
                preferences={preferences}
                masterPassphrase={masterPassphrase}
                resolvedLocale={resolvedLocale}
                resolvedTheme={resolvedTheme}
                onComplete={handleStorageComplete}
              />
            )
          ) : (
            <>
              {activeApp === 'calculator' && <Calculator locale={resolvedLocale} />}

              {activeApp === 'contacts' && (
                <SpotlightCard
                  className={styles.comingCard}
                  theme={resolvedTheme}
                  spotlightColor={spotlightColor}
                >
                  <span className={styles.comingBadge}>{t.comingSoon.badge}</span>
                  <h2 className={styles.comingTitle}>{t.comingSoon.contactsTitle}</h2>
                  <p className={styles.comingDesc}>{t.comingSoon.contactsDesc}</p>
                </SpotlightCard>
              )}

              {activeApp === 'wallet' && (
                <SpotlightCard
                  className={styles.comingCard}
                  theme={resolvedTheme}
                  spotlightColor={spotlightColor}
                >
                  <span className={styles.comingBadge}>{t.comingSoon.badge}</span>
                  <h2 className={styles.comingTitle}>{t.comingSoon.walletTitle}</h2>
                  <p className={styles.comingDesc}>{t.comingSoon.walletDesc}</p>
                </SpotlightCard>
              )}

              {activeApp === 'multi-session' && (
                <MultiSession
                  locale={resolvedLocale}
                  resolvedTheme={resolvedTheme}
                  multiSession={multiSession}
                  currentUuid={msCurrentUuid}
                  onSelectUuid={setMsCurrentUuid}
                  showManager={msShowManager}
                  onToggleManager={setMsShowManager}
                  showAddFormSignal={msAddSignal}
                  isOverlayOpen={menuOpen}
                />
              )}

              {activeApp === 'preferences' && (
                <PreferencesPanel
                  preferences={preferences}
                  masterPassphrase={masterPassphrase}
                  onMasterPassphraseChange={setMasterPassphrase}
                  resolvedLocale={resolvedLocale}
                  onSave={handleSavePreferences}
                  onLogout={handleLogout}
                />
              )}
            </>
          )}
        </main>

        {/* Mobile Bottom Mini-Player Bar */}
        {(activeApp !== 'media-player' || isLockedView) && mediaPlayer.currentTrack && (
          <div className={styles.mobileBottomPlayer}>
            <button
              type="button"
              className={styles.miniPlayerInfo}
              onClick={() => handleSelectApp('media-player')}
            >
              <span
                className={`${styles.miniPlayerDisc} ${
                  mediaPlayer.isPlaying ? styles.miniPlayerDiscSpin : ''
                }`}
              >
                {mediaPlayer.currentTrack.artwork ? (
                  <img
                    src={mediaPlayer.currentTrack.artwork}
                    alt=""
                    className={styles.miniPlayerArt}
                  />
                ) : (
                  <Disc3 size={14} />
                )}
              </span>
              <span className={styles.miniPlayerText}>
                <span className={styles.miniPlayerTitle}>
                  {mediaPlayer.currentTrack.title}
                </span>
                <span className={styles.miniPlayerSub}>
                  {mediaPlayer.currentTrack.artist}
                </span>
              </span>
            </button>
            <div className={styles.miniPlayerControls}>
              <button
                type="button"
                className={styles.miniCtrlBtn}
                onClick={() => mediaPlayer.playPrevious()}
                disabled={mediaPlayer.queue.length === 0}
                title="Previous"
              >
                <SkipBack size={15} />
              </button>
              <button
                type="button"
                className={styles.miniPlayBtn}
                onClick={() => mediaPlayer.togglePlay()}
                disabled={mediaPlayer.queue.length === 0}
                title={mediaPlayer.isPlaying ? 'Pause' : 'Play'}
              >
                {mediaPlayer.isBuffering ? (
                  <Loader2 size={15} className={styles.miniSpin} />
                ) : mediaPlayer.isPlaying ? (
                  <Pause size={15} />
                ) : (
                  <Play size={15} />
                )}
              </button>
              <button
                type="button"
                className={styles.miniCtrlBtn}
                onClick={() => mediaPlayer.playNext()}
                disabled={mediaPlayer.queue.length === 0}
                title="Next"
              >
                <SkipForward size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
