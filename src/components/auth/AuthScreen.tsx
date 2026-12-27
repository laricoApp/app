import { useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Database, Loader2, Lock, LogIn, Mail, User, UserPlus } from 'lucide-react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import SpotlightCard from '@/components/react-bits/SpotlightCard';
import { useToast } from '@/components/ui/ToastProvider';
import { getTranslations } from '@/i18n/translations';
import type { CurrencyCode, Locale, LocaleMode, StorageProvider, ThemeMode, UserPreferences } from '@/types';
import styles from './AuthScreen.module.css';

export interface AuthScreenProps {
  resolvedLocale: Locale;
  resolvedTheme: 'light' | 'dark';
  defaultPreferences: UserPreferences;
  localAccounts: UserPreferences[];
  onAuthenticated: (prefs: UserPreferences, isNewRegistration: boolean, passphrase?: string) => void;
  onContinueGuest: () => void;
}

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function isValidPostgresUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://');
}

export function AuthScreen({
  resolvedLocale,
  resolvedTheme,
  defaultPreferences,
  localAccounts,
  onAuthenticated,
  onContinueGuest
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [databaseUrl, setDatabaseUrl] = useState('');
  const [showRemoteDb, setShowRemoteDb] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allT = getTranslations(resolvedLocale);
  const t = allT.auth;
  const prefsT = allT.prefs;
  const { showToast } = useToast();

  const spotlightColor =
    resolvedTheme === 'dark' ? 'rgba(129, 120, 242, 0.28)' : 'rgba(91, 80, 214, 0.16)';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    const cleanName = username.trim();
    const cleanDb = databaseUrl.trim();

    if (!isValidPostgresUrl(cleanDb)) {
      setError(prefsT.databaseInvalid);
      showToast({ variant: 'error', title: prefsT.databaseInvalid });
      return;
    }

    if (mode === 'login') {
      const accountKey = (cleanEmail || cleanName).slice(0, 120);
      if (!accountKey) {
        setError(t.missingFields);
        showToast({ variant: 'warning', title: t.missingFields });
        return;
      }

      const localMatch = localAccounts.find(
        (acc) =>
          (cleanEmail && acc.email.toLowerCase() === cleanEmail.toLowerCase()) ||
          (cleanName && acc.username.toLowerCase() === cleanName.toLowerCase())
      );

      const effectiveDbUrl = cleanDb || localMatch?.databaseUrl || '';

      setError(null);
      setBusy(true);
      try {
        if (effectiveDbUrl && isTauriRuntime()) {
          const loaded = await invoke<{
            locale: LocaleMode;
            theme: ThemeMode;
            currency: CurrencyCode;
            storageProvider: StorageProvider;
            storageFolder?: string;
            encryptedStorageToken?: string | null;
            avatarDataUrl?: string | null;
            username: string;
            email: string;
            registeredAt: string;
          } | null>('load_preferences_from_postgres', {
            databaseUrl: effectiveDbUrl,
            accountKey
          });

          if (loaded) {
            let restoredToken = localMatch?.storageToken || '';
            if (loaded.encryptedStorageToken && passphrase.trim().length >= 8) {
              try {
                restoredToken = await invoke<string>('decrypt_vault_data', {
                  passphrase: passphrase.trim(),
                  envelopeJson: loaded.encryptedStorageToken
                });
              } catch {
                // Wrong or missing passphrase; user can still re-enter in General
              }
            }
            const restored: UserPreferences = {
              ...defaultPreferences,
              locale: loaded.locale,
              theme: loaded.theme,
              currency: loaded.currency,
              storageProvider: loaded.storageProvider,
              storageFolder: loaded.storageFolder || localMatch?.storageFolder || '',
              storageToken: restoredToken,
              avatarDataUrl: loaded.avatarDataUrl || localMatch?.avatarDataUrl,
              username: loaded.username,
              email: loaded.email,
              registeredAt: loaded.registeredAt,
              databaseUrl: effectiveDbUrl
            };
            showToast({
              variant: 'success',
              title: prefsT.restoredFromDb,
              description: restored.email || restored.username
            });
            onAuthenticated(restored, false, passphrase.trim());
            return;
          }
        }

        if (!localMatch) {
          setError(t.localNotFound);
          showToast({ variant: 'warning', title: t.localNotFound });
          return;
        }

        const nextPrefs: UserPreferences = {
          ...localMatch,
          databaseUrl: effectiveDbUrl
        };
        showToast({
          variant: 'success',
          title: t.welcomeBack,
          description: nextPrefs.email || nextPrefs.username
        });
        onAuthenticated(nextPrefs, false, passphrase.trim());
      } catch (err) {
        const msg = String(err);
        setError(msg);
        showToast({ variant: 'error', title: prefsT.dbSyncError.replace(/:\s*$/, ''), description: msg });
      } finally {
        setBusy(false);
      }
      return;
    }

    // Register mode: create local identity first, then launch the 3-step onboarding wizard
    if (!cleanName && !cleanEmail) {
      setError(t.missingFields);
      showToast({ variant: 'warning', title: t.missingFields });
      return;
    }

    const newPrefs: UserPreferences = {
      ...defaultPreferences,
      username: cleanName || cleanEmail.split('@')[0] || 'Local User',
      email: cleanEmail,
      registeredAt: new Date().toISOString()
    };

    showToast({
      variant: 'success',
      title: t.accountCreated,
      description: newPrefs.email || newPrefs.username
    });
    onAuthenticated(newPrefs, true);
  };

  return (
    <div className={styles.wrapper}>
      <SpotlightCard
        className={styles.card}
        theme={resolvedTheme}
        spotlightColor={spotlightColor}
      >
        <div className={styles.brandHeader}>
          <img src="/icon-192.png" alt="Larico App" className={styles.logo} />
          <h1 className={styles.title}>{allT.appName}</h1>
          <p className={styles.subtitle}>{t.subtitle}</p>
        </div>

        <div className={styles.tabs}>
          <button
            type="button"
            className={`${styles.tabBtn} ${mode === 'login' ? styles.tabBtnActive : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            <LogIn size={15} />
            <span>{t.tabLogin}</span>
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${mode === 'register' ? styles.tabBtnActive : ''}`}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            <UserPlus size={15} />
            <span>{t.tabRegister}</span>
          </button>
        </div>

        <form className={styles.form} onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label className={styles.field}>
              <span className={styles.label}>
                <User size={14} /> {t.usernameLabel}
              </span>
              <input
                type="text"
                className={styles.input}
                value={username}
                maxLength={64}
                placeholder={t.usernamePlaceholder}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
          )}

          <label className={styles.field}>
            <span className={styles.label}>
              <Mail size={14} /> {t.emailLabel}
            </span>
            <input
              type="text"
              className={styles.input}
              value={email}
              maxLength={120}
              placeholder={t.emailPlaceholder}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>

          {mode === 'login' && (
            <>
              <label className={styles.field}>
                <span className={styles.label}>
                  <Lock size={14} /> {t.masterPassLabel}
                </span>
                <input
                  type="password"
                  className={styles.input}
                  value={passphrase}
                  placeholder={t.masterPassPlaceholder}
                  autoComplete="current-password"
                  onChange={(e) => {
                    setPassphrase(e.target.value);
                    if (error) setError(null);
                  }}
                />
              </label>

              {!showRemoteDb ? (
                <button
                  type="button"
                  className={styles.remoteLink}
                  onClick={() => setShowRemoteDb(true)}
                >
                  <Database size={12} />
                  <span>{t.syncOtherDevice}</span>
                </button>
              ) : (
                <label className={styles.field}>
                  <span className={styles.label}>
                    <Database size={14} /> {t.dbLabel}
                  </span>
                  <input
                    type="password"
                    className={styles.input}
                    value={databaseUrl}
                    placeholder={t.dbPlaceholder}
                    autoComplete="off"
                    onChange={(e) => {
                      setDatabaseUrl(e.target.value);
                      if (error) setError(null);
                    }}
                  />
                </label>
              )}
            </>
          )}

          {error && <p className={styles.error}>{error}</p>}

          <Button
            type="submit"
            disabled={busy}
            hoverScale={1.02}
            tapScale={0.97}
            className={styles.submitBtn}
          >
            {busy ? (
              <Loader2 size={16} className={styles.spin} />
            ) : mode === 'login' ? (
              <LogIn size={16} />
            ) : (
              <UserPlus size={16} />
            )}
            <span>
              {busy
                ? resolvedLocale === 'es'
                  ? 'Procesando...'
                  : 'Signing in...'
                : mode === 'login'
                  ? t.loginBtn
                  : t.registerBtn}
            </span>
          </Button>
        </form>

        <button type="button" className={styles.guestBtn} onClick={onContinueGuest}>
          {t.guestBtn}
        </button>
      </SpotlightCard>
    </div>
  );
}
