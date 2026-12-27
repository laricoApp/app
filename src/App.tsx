import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  Calculator as CalculatorIcon,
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
  LogOut
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import SpotlightCard from '@/components/react-bits/SpotlightCard';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { StorageSetup } from '@/components/auth/StorageSetup';
import { Calculator } from '@/components/calculator/Calculator';
import { PreferencesPanel } from '@/components/preferences/PreferencesPanel';
import { useToast } from '@/components/ui/ToastProvider';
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
  const [preferences, setPreferences] = useState<UserPreferences>(loadPreferences);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(getSystemTheme);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const passphraseRef = useRef(masterPassphrase);
  passphraseRef.current = masterPassphrase;
  const { showToast } = useToast();

  useEffect(() => {
    const applyOauthToken = async (token: string) => {
      const pending = window.localStorage.getItem('larico_pending_oauth_provider');
      window.localStorage.removeItem('larico_pending_oauth_provider');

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

  const navItems: { id: ToolboxAppId; label: string; icon: typeof CalculatorIcon }[] = [
    { id: 'calculator', label: t.nav.calculator, icon: CalculatorIcon },
    { id: 'contacts', label: t.nav.contacts, icon: Users },
    { id: 'wallet', label: t.nav.wallet, icon: Wallet },
    { id: 'multi-session', label: t.nav.multiSession, icon: Layers },
    { id: 'preferences', label: t.nav.preferences, icon: Settings }
  ];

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
    setActiveApp('calculator');
  };

  const handleStorageComplete = (nextPrefs: UserPreferences, passphrase?: string) => {
    setPreferences(nextPrefs);
    if (passphrase !== undefined && passphrase.trim()) {
      setMasterPassphrase(passphrase.trim());
    }
    upsertLocalAccount(nextPrefs);
    setNeedsStorageSetup(false);
    setActiveApp('calculator');
  };

  const handleSavePreferences = (nextPrefs: UserPreferences) => {
    setPreferences(nextPrefs);
    upsertLocalAccount(nextPrefs);
  };

  const handleLogout = () => {
    setMenuOpen(false);
    setNeedsStorageSetup(false);
    setMasterPassphrase('');
    setIsAuthenticated(false);
    showToast({ variant: 'info', title: t.toast.loggedOut });
  };

  const handleSelectApp = (id: ToolboxAppId) => {
    setActiveApp(id);
    setMenuOpen(false);
  };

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

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <img src="/icon-192.png" alt="Larico App" className={styles.logo} />
          <span className={styles.brandName}>{t.appName}</span>
        </div>

        {isAuthenticated ? (
          <nav className={styles.navDesktop} aria-label="Toolbox navigation">
            {navItems.map(({ id, label, icon: Icon }) => (
              <Button
                key={id}
                type="button"
                hoverScale={1.02}
                tapScale={0.96}
                className={`${styles.navBtn} ${activeApp === id ? styles.navBtnActive : ''}`}
                onClick={() => handleSelectApp(id)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </Button>
            ))}
          </nav>
        ) : (
          <div />
        )}

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.utilityBtn}
            onClick={cycleTheme}
            aria-label="Cycle theme (Auto / Light / Dark)"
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
              {preferences.locale === 'auto' ? `AUTO (${resolvedLocale.toUpperCase()})` : preferences.locale.toUpperCase()}
            </span>
          </button>
          {isAuthenticated && (
            <>
              <button
                type="button"
                className={styles.headerAvatarBtn}
                onClick={() => handleSelectApp('preferences')}
                title={preferences.username || preferences.email || t.nav.preferences}
                aria-label={t.nav.preferences}
              >
                {preferences.avatarDataUrl ? (
                  <img
                    src={preferences.avatarDataUrl}
                    alt={preferences.username}
                    className={styles.headerAvatarImg}
                  />
                ) : (
                  <span>
                    {(preferences.username.trim() || preferences.email.trim() || 'L')
                      .slice(0, 1)
                      .toUpperCase()}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={`${styles.utilityBtn} ${styles.logoutDesktopBtn}`}
                onClick={handleLogout}
                title={t.auth.logoutBtn}
                aria-label={t.auth.logoutBtn}
              >
                <LogOut size={14} />
              </button>
              <Button
                type="button"
                hoverScale={1.04}
                tapScale={0.94}
                className={styles.hamburgerBtn}
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-controls="mobile-toolbox-menu"
                aria-label="Toggle navigation menu"
              >
                {menuOpen ? <X size={18} /> : <Menu size={18} />}
              </Button>
            </>
          )}
        </div>
      </header>

      <AnimatePresence>
        {isAuthenticated && menuOpen && (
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
              id="mobile-toolbox-menu"
              className={styles.mobileMenu}
              aria-label="Mobile navigation"
              initial={{ opacity: 0, y: -8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.98 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              {navItems.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={`${styles.mobileNavBtn} ${activeApp === id ? styles.mobileNavBtnActive : ''}`}
                  onClick={() => handleSelectApp(id)}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                </button>
              ))}
              <button
                type="button"
                className={`${styles.mobileNavBtn} ${styles.mobileLogoutBtn}`}
                onClick={handleLogout}
              >
                <LogOut size={17} />
                <span>{t.auth.logoutBtn}</span>
              </button>
            </motion.nav>
          </>
        )}
      </AnimatePresence>

      <main className={styles.content}>
        {!isAuthenticated ? (
          <AuthScreen
            resolvedLocale={resolvedLocale}
            resolvedTheme={resolvedTheme}
            defaultPreferences={createDefaultPreferences()}
            localAccounts={localAccounts}
            onAuthenticated={handleAuthenticated}
            onContinueGuest={() => {
              setNeedsStorageSetup(false);
              setIsAuthenticated(true);
            }}
          />
        ) : needsStorageSetup ? (
          <StorageSetup
            preferences={preferences}
            masterPassphrase={masterPassphrase}
            resolvedLocale={resolvedLocale}
            resolvedTheme={resolvedTheme}
            onComplete={handleStorageComplete}
          />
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
              <SpotlightCard
                className={styles.comingCard}
                theme={resolvedTheme}
                spotlightColor={spotlightColor}
              >
                <span className={styles.comingBadge}>{t.comingSoon.badge}</span>
                <h2 className={styles.comingTitle}>{t.comingSoon.multiSessionTitle}</h2>
                <p className={styles.comingDesc}>{t.comingSoon.multiSessionDesc}</p>
              </SpotlightCard>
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
    </div>
  );
}
