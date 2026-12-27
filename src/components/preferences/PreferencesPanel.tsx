import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Database,
  HardDrive,
  Cloud,
  Check,
  User,
  Coins,
  Palette,
  LogOut,
  RefreshCw,
  Eye,
  EyeOff,
  SlidersHorizontal,
  FolderOpen,
  KeyRound,
  Lock,
  ShieldCheck,
  Camera,
  Loader2
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { AvatarEditorModal } from '@/components/profile/AvatarEditorModal';
import { StorageGuide } from '@/components/storage/StorageGuide';
import { StorageStatusCard } from '@/components/storage/StorageStatusCard';
import { useToast } from '@/components/ui/ToastProvider';
import { decryptVaultDataWeb, encryptVaultDataWeb } from '@/utils/vaultCrypto';
import { getTranslations } from '@/i18n/translations';
import type { CurrencyCode, Locale, LocaleMode, StorageProvider, ThemeMode, UserPreferences } from '@/types';
import styles from './PreferencesPanel.module.css';

export interface PreferencesPanelProps {
  preferences: UserPreferences;
  masterPassphrase: string;
  onMasterPassphraseChange: (next: string) => void;
  resolvedLocale: Locale;
  onSave: (next: UserPreferences) => void;
  onLogout?: () => void;
}

type PrefsTab = 'general' | 'storage' | 'database';

const STORAGE_OPTIONS: {
  id: StorageProvider;
  labelKey: 'storageLocal' | 'storageDropbox' | 'storageGDrive' | 'storageOneDrive';
}[] = [
  { id: 'local', labelKey: 'storageLocal' },
  { id: 'dropbox', labelKey: 'storageDropbox' },
  { id: 'google-drive', labelKey: 'storageGDrive' },
  { id: 'onedrive', labelKey: 'storageOneDrive' }
];

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function isValidPostgresUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  return trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://');
}

export function PreferencesPanel({
  preferences,
  masterPassphrase,
  onMasterPassphraseChange,
  resolvedLocale,
  onSave,
  onLogout
}: PreferencesPanelProps) {
  const [activeTab, setActiveTab] = useState<PrefsTab>('general');
  const [username, setUsername] = useState(preferences.username);
  const [email, setEmail] = useState(preferences.email);
  const [locale, setLocale] = useState<LocaleMode>(preferences.locale);
  const [theme, setTheme] = useState<ThemeMode>(preferences.theme);
  const [currency, setCurrency] = useState<CurrencyCode>(preferences.currency);
  const [storageProvider, setStorageProvider] = useState<StorageProvider>(preferences.storageProvider);
  const [storageFolder, setStorageFolder] = useState(preferences.storageFolder);
  const [storageToken, setStorageToken] = useState(preferences.storageToken);
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [testingCrypto, setTestingCrypto] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [databaseUrl, setDatabaseUrl] = useState(preferences.databaseUrl);
  const [showDbUrl, setShowDbUrl] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    setUsername(preferences.username);
    setEmail(preferences.email);
    setLocale(preferences.locale);
    setTheme(preferences.theme);
    setCurrency(preferences.currency);
    setStorageProvider(preferences.storageProvider);
    setStorageFolder(preferences.storageFolder);
    setStorageToken(preferences.storageToken);
    setDatabaseUrl(preferences.databaseUrl);
  }, [preferences]);

  const effectiveLocale: Locale = locale === 'auto' ? resolvedLocale : locale;
  const allT = getTranslations(effectiveLocale);
  const t = allT.prefs;
  const storageT = allT.storageSetup;

  const initials = (username.trim() || email.trim() || 'L').slice(0, 1).toUpperCase();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isValidPostgresUrl(databaseUrl)) {
      setError(t.databaseInvalid);
      setActiveTab('database');
      showToast({ variant: 'error', title: t.databaseInvalid });
      return;
    }

    setError(null);
    setSaving(true);

    let resolvedFolder = storageFolder.trim();
    if (storageProvider === 'local' && isTauriRuntime()) {
      try {
        resolvedFolder = await invoke<string>('init_local_storage_vault', {
          customPath: resolvedFolder || null
        });
      } catch (err) {
        const msg = String(err);
        setError(msg);
        showToast({ variant: 'error', title: msg });
        setSaving(false);
        return;
      }
    }

    const nextPrefs: UserPreferences = {
      ...preferences,
      username: username.trim() || 'Local User',
      email: email.trim(),
      locale,
      theme,
      currency,
      storageProvider,
      storageFolder: resolvedFolder,
      storageToken: storageProvider === 'local' ? '' : storageToken.trim(),
      databaseUrl: databaseUrl.trim()
    };

    onSave(nextPrefs);

    if (!nextPrefs.databaseUrl) {
      showToast({ variant: 'success', title: t.saved });
      setSaving(false);
      return;
    }

    if (!isTauriRuntime()) {
      showToast({ variant: 'warning', title: t.dbSyncWebHint });
      setSaving(false);
      return;
    }

    try {
      const encryptedStorageToken =
        masterPassphrase.length >= 8 && nextPrefs.storageToken
          ? await invoke<string>('encrypt_vault_data', {
              passphrase: masterPassphrase,
              plaintext: nextPrefs.storageToken
            })
          : null;

      await invoke<string>('sync_preferences_to_postgres', {
        databaseUrl: nextPrefs.databaseUrl,
        preferences: {
          locale: nextPrefs.locale,
          theme: nextPrefs.theme,
          currency: nextPrefs.currency,
          storageProvider: nextPrefs.storageProvider,
          storageFolder: nextPrefs.storageFolder,
          encryptedStorageToken,
          avatarDataUrl: nextPrefs.avatarDataUrl ?? null,
          username: nextPrefs.username,
          email: nextPrefs.email,
          registeredAt: nextPrefs.registeredAt
        }
      });
      showToast({ variant: 'success', title: t.savedWithDb });
    } catch (err) {
      const msg = `${t.dbSyncError}${String(err)}`;
      setError(msg);
      showToast({
        variant: 'error',
        title: t.dbSyncError.replace(/:\s*$/, ''),
        description: String(err)
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestVaultCrypto = async () => {
    if (masterPassphrase.length < 8) {
      setError(storageT.passphraseShort);
      showToast({ variant: 'warning', title: storageT.passphraseShort });
      return;
    }
    setError(null);
    setTestingCrypto(true);
    try {
      const sample = JSON.stringify({ vault: 'larico.app', ts: Date.now() });
      if (isTauriRuntime()) {
        const enc = await invoke<string>('encrypt_vault_data', {
          passphrase: masterPassphrase,
          plaintext: sample
        });
        const dec = await invoke<string>('decrypt_vault_data', {
          passphrase: masterPassphrase,
          envelopeJson: enc
        });
        if (dec !== sample) throw new Error('Verification mismatch');
      } else {
        const enc = await encryptVaultDataWeb(masterPassphrase, sample);
        const dec = await decryptVaultDataWeb(masterPassphrase, enc);
        if (dec !== sample) throw new Error('Verification mismatch');
      }
      showToast({
        variant: 'success',
        title: storageT.testEncryptionOk,
        description: storageT.encryptionBadge
      });
    } catch (err) {
      const msg = String(err);
      setError(msg);
      showToast({ variant: 'error', title: msg });
    } finally {
      setTestingCrypto(false);
    }
  };

  const handleSaveAvatar = async (dataUrl: string) => {
    setSavingAvatar(true);
    try {
      const updatedPrefs: UserPreferences = {
        ...preferences,
        avatarDataUrl: dataUrl
      };
      onSave(updatedPrefs);

      if (updatedPrefs.databaseUrl && isTauriRuntime()) {
        try {
          const encToken =
            masterPassphrase.length >= 8 && updatedPrefs.storageToken
              ? await invoke<string>('encrypt_vault_data', {
                  passphrase: masterPassphrase,
                  plaintext: updatedPrefs.storageToken
                })
              : null;
          await invoke<string>('sync_preferences_to_postgres', {
            databaseUrl: updatedPrefs.databaseUrl,
            preferences: {
              locale: updatedPrefs.locale,
              theme: updatedPrefs.theme,
              currency: updatedPrefs.currency,
              storageProvider: updatedPrefs.storageProvider,
              storageFolder: updatedPrefs.storageFolder,
              encryptedStorageToken: encToken,
              avatarDataUrl: dataUrl,
              username: updatedPrefs.username,
              email: updatedPrefs.email,
              registeredAt: updatedPrefs.registeredAt
            }
          });
        } catch {
          // Non-fatal: local avatar still saved
        }
      }

      const hasPass = masterPassphrase.length >= 8;
      if (!hasPass) {
        showToast({
          variant: 'warning',
          title: t.avatarSavedLocal,
          description: t.masterPassMissingBanner
        });
        setAvatarOpen(false);
        return;
      }

      if (storageProvider === 'local' && isTauriRuntime()) {
        const vaultDir =
          storageFolder.trim() ||
          (await invoke<string>('init_local_storage_vault', { customPath: null }));
        const savedPath = await invoke<string>('save_encrypted_vault_file', {
          vaultDir,
          category: 'images',
          filename: 'avatar',
          passphrase: masterPassphrase,
          plaintext: dataUrl
        });
        showToast({
          variant: 'success',
          title: t.avatarSavedEncrypted,
          description: savedPath
        });
      } else if (storageProvider === 'dropbox') {
        if (!storageToken.trim()) {
          showToast({
            variant: 'warning',
            title: t.avatarSavedLocal,
            description: storageT.guides.dropbox[2]
          });
          setAvatarOpen(false);
          return;
        }
        const rawFolder = storageFolder.trim();
        const isLocalOrDefault =
          !rawFolder || rawFolder.startsWith('/Users/') || rawFolder.startsWith('C:\\') || rawFolder === '/Apps/LaricoApp';
        const baseFolder = isLocalOrDefault ? '' : rawFolder.replace(/\/+$/, '');
        const dropboxPath = `${baseFolder}/images/avatar.enc`;
        if (isTauriRuntime()) {
          await invoke<string>('upload_encrypted_dropbox_file', {
            token: storageToken.trim(),
            dropboxPath,
            passphrase: masterPassphrase,
            plaintext: dataUrl
          });
        } else {
          const enc = await encryptVaultDataWeb(masterPassphrase, dataUrl);
          const res = await fetch('https://content.dropboxapi.com/2/files/upload', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${storageToken.trim()}`,
              'Dropbox-API-Arg': JSON.stringify({
                path: dropboxPath,
                mode: 'overwrite',
                autorename: false,
                mute: true
              }),
              'Content-Type': 'application/octet-stream'
            },
            body: JSON.stringify(enc)
          });
          if (!res.ok) throw new Error(`Dropbox HTTP ${res.status}`);
        }
        showToast({
          variant: 'success',
          title: t.avatarSavedEncrypted,
          description: dropboxPath
        });
      } else {
        showToast({ variant: 'info', title: t.avatarSavedLocal });
      }

      setAvatarOpen(false);
    } catch (err) {
      showToast({ variant: 'error', title: String(err) });
    } finally {
      setSavingAvatar(false);
    }
  };

  const handlePullFromDb = async () => {
    const trimmedUrl = databaseUrl.trim();
    const accountKey = (email.trim() || username.trim()).slice(0, 120);

    if (!trimmedUrl || !accountKey) {
      setError(t.dbRequiredForSignIn);
      showToast({ variant: 'warning', title: t.dbRequiredForSignIn });
      return;
    }

    if (!isValidPostgresUrl(trimmedUrl)) {
      setError(t.databaseInvalid);
      showToast({ variant: 'error', title: t.databaseInvalid });
      return;
    }

    if (!isTauriRuntime()) {
      showToast({ variant: 'warning', title: t.dbSyncWebHint });
      return;
    }

    setError(null);
    setRestoring(true);
    try {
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
        databaseUrl: trimmedUrl,
        accountKey
      });

      if (!loaded) {
        showToast({ variant: 'warning', title: t.notFoundInDb, description: accountKey });
        return;
      }

      let restoredToken = preferences.storageToken;
      if (loaded.encryptedStorageToken && masterPassphrase.length >= 8) {
        try {
          restoredToken = await invoke<string>('decrypt_vault_data', {
            passphrase: masterPassphrase,
            envelopeJson: loaded.encryptedStorageToken
          });
        } catch {
          // keep existing token if passphrase doesn't match
        }
      }

      onSave({
        ...preferences,
        locale: loaded.locale,
        theme: loaded.theme,
        currency: loaded.currency,
        storageProvider: loaded.storageProvider,
        storageFolder: loaded.storageFolder ?? preferences.storageFolder,
        storageToken: restoredToken,
        avatarDataUrl: loaded.avatarDataUrl ?? preferences.avatarDataUrl,
        username: loaded.username,
        email: loaded.email,
        registeredAt: loaded.registeredAt,
        databaseUrl: trimmedUrl
      });
      showToast({
        variant: 'success',
        title: t.restoredFromDb,
        description: loaded.email || loaded.username
      });
    } catch (err) {
      const msg = String(err);
      setError(msg);
      showToast({
        variant: 'error',
        title: t.dbSyncError.replace(/:\s*$/, ''),
        description: msg
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <form className={styles.panel} onSubmit={handleSubmit}>
      {/* Profile Summary Header */}
      <div className={styles.profileBanner}>
        <div className={styles.profileInfo}>
          <button
            type="button"
            className={styles.avatarBtn}
            onClick={() => setAvatarOpen(true)}
            title={t.avatarEditTitle}
            aria-label={t.avatarEditTitle}
          >
            {preferences.avatarDataUrl ? (
              <img src={preferences.avatarDataUrl} alt={username} className={styles.avatarImg} />
            ) : (
              <span>{initials}</span>
            )}
            <span className={styles.avatarBadge}>
              <Camera size={11} />
            </span>
          </button>
          <div className={styles.profileText}>
            <div className={styles.profileNameRow}>
              <span className={styles.profileName}>{username || 'Local User'}</span>
              <span
                className={`${styles.statusPill} ${
                  databaseUrl.trim() ? styles.statusPillSynced : styles.statusPillLocal
                }`}
              >
                {databaseUrl.trim() ? t.statusSynced : t.statusOffline}
              </span>
              <span
                className={`${styles.statusPill} ${
                  storageProvider !== 'local' && storageToken.trim()
                    ? styles.statusPillSynced
                    : styles.statusPillLocal
                }`}
              >
                {storageProvider === 'local'
                  ? t.storageLocal
                  : storageProvider === 'dropbox'
                    ? 'Dropbox'
                    : storageProvider === 'google-drive'
                      ? 'Google Drive'
                      : 'OneDrive'}
              </span>
            </div>
            <span className={styles.profileEmail}>{email || t.subtitle}</span>
          </div>
        </div>

        {onLogout && (
          <Button
            type="button"
            hoverScale={1.03}
            tapScale={0.96}
            className={styles.logoutBtn}
            onClick={onLogout}
          >
            <LogOut size={15} />
            <span>{allT.auth.logoutBtn}</span>
          </Button>
        )}
      </div>

      {/* Category Tabs */}
      <div className={styles.tabs} role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'general'}
          className={`${styles.tabBtn} ${activeTab === 'general' ? styles.tabBtnActive : ''}`}
          onClick={() => setActiveTab('general')}
        >
          <SlidersHorizontal size={15} />
          <span>{t.tabGeneral}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'storage'}
          className={`${styles.tabBtn} ${activeTab === 'storage' ? styles.tabBtnActive : ''}`}
          onClick={() => setActiveTab('storage')}
        >
          <HardDrive size={15} />
          <span>{t.tabStorage}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'database'}
          className={`${styles.tabBtn} ${activeTab === 'database' ? styles.tabBtnActive : ''}`}
          onClick={() => setActiveTab('database')}
        >
          <Database size={15} />
          <span>{t.tabDatabase}</span>
        </button>
      </div>

      {/* Dynamic Tab Content */}
      <AnimatePresence mode="wait">
        {activeTab === 'general' && (
          <motion.div
            key="general"
            className={styles.tabContent}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <div className={styles.grid}>
              <label className={styles.field}>
                <span className={styles.label}>
                  <User size={14} /> {t.username}
                </span>
                <input
                  type="text"
                  className={styles.input}
                  value={username}
                  maxLength={64}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>

              <label className={styles.field}>
                <span className={styles.label}>{t.email}</span>
                <input
                  type="email"
                  className={styles.input}
                  value={email}
                  maxLength={120}
                  placeholder="you@larico.app"
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            </div>

            <div className={styles.field}>
              <div className={styles.labelRow}>
                <span className={styles.label}>
                  <Lock size={14} /> {t.masterPassGlobalLabel}
                </span>
                <span
                  className={`${styles.statusPill} ${
                    masterPassphrase.length >= 8 ? styles.statusPillSynced : styles.statusPillLocal
                  }`}
                >
                  {masterPassphrase.length >= 8 ? t.masterPassProtected : t.masterPassNotSet}
                </span>
              </div>
              <div className={styles.passwordWrap}>
                <input
                  type={showPassphrase ? 'text' : 'password'}
                  className={styles.input}
                  value={masterPassphrase}
                  autoComplete="new-password"
                  onChange={(e) => {
                    onMasterPassphraseChange(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={storageT.passphrasePlaceholder}
                />
                <button
                  type="button"
                  className={styles.eyeBtn}
                  onClick={() => setShowPassphrase((v) => !v)}
                  aria-label="Toggle Master Passphrase visibility"
                >
                  {showPassphrase ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <div className={styles.dbActions}>
                <Button
                  type="button"
                  disabled={saving || restoring || testingCrypto}
                  hoverScale={1.02}
                  tapScale={0.97}
                  className={styles.secondaryBtn}
                  onClick={handleTestVaultCrypto}
                >
                  {testingCrypto ? (
                    <Loader2 size={15} className={styles.spin} />
                  ) : (
                    <ShieldCheck size={15} />
                  )}
                  <span>{storageT.testEncryption}</span>
                </Button>
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>{t.language}</span>
              <div className={styles.segmentRow}>
                {(['auto', 'en', 'es'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    className={`${styles.segmentBtn} ${locale === lang ? styles.segmentBtnActive : ''}`}
                    onClick={() => setLocale(lang)}
                  >
                    {lang === 'auto' ? t.languageAuto : lang === 'en' ? 'English (EN)' : 'Español (ES)'}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.grid}>
              <div className={styles.field}>
                <span className={styles.label}>
                  <Coins size={14} /> {t.currencyTitle}
                </span>
                <div className={styles.segmentRow}>
                  {(['USD', 'PEN'] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      className={`${styles.segmentBtn} ${currency === code ? styles.segmentBtnActive : ''}`}
                      onClick={() => setCurrency(code)}
                    >
                      {code === 'USD' ? t.currencyUsd : t.currencyPen}
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>
                  <Palette size={14} /> {t.themeTitle}
                </span>
                <div className={styles.segmentRow}>
                  {(['auto', 'light', 'dark'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={`${styles.segmentBtn} ${theme === mode ? styles.segmentBtnActive : ''}`}
                      onClick={() => setTheme(mode)}
                    >
                      {mode === 'auto' ? 'Auto' : mode === 'light' ? t.themeLight : t.themeDark}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {activeTab === 'storage' && (
          <motion.div
            key="storage"
            className={styles.tabContent}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <div className={styles.field}>
              <span className={styles.label}>
                <HardDrive size={14} /> {t.storageTitle}
              </span>
              <div className={styles.storageGrid}>
                {STORAGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.storageCard} ${
                      storageProvider === opt.id ? styles.storageCardActive : ''
                    }`}
                    onClick={() => {
                      setStorageProvider(opt.id);
                      if (
                        opt.id !== 'local' &&
                        (storageFolder.startsWith('/Users/') || storageFolder.startsWith('C:\\'))
                      ) {
                        setStorageFolder('');
                      }
                    }}
                  >
                    {opt.id === 'local' ? <HardDrive size={16} /> : <Cloud size={16} />}
                    <span>{t[opt.labelKey]}</span>
                  </button>
                ))}
              </div>
            </div>

            <StorageStatusCard
              provider={storageProvider}
              folder={storageFolder}
              token={storageToken}
              locale={effectiveLocale}
            />

            <StorageGuide provider={storageProvider} locale={effectiveLocale} />

            <label className={styles.field}>
              <span className={styles.label}>
                <FolderOpen size={14} /> {storageT.folderLabel}
              </span>
              <input
                type="text"
                className={styles.input}
                value={storageFolder}
                onChange={(e) => setStorageFolder(e.target.value)}
                placeholder={
                  storageProvider === 'local'
                    ? storageT.folderPlaceholderLocal
                    : storageT.folderPlaceholderCloud
                }
              />
            </label>

            {storageProvider !== 'local' && (
              <label className={styles.field}>
                <span className={styles.label}>
                  <KeyRound size={14} /> {t.tokenLabelShort}
                </span>
                <input
                  type="password"
                  className={styles.input}
                  value={storageToken}
                  autoComplete="off"
                  onChange={(e) => setStorageToken(e.target.value)}
                  placeholder={storageT.tokenPlaceholder}
                />
                <span className={styles.hint}>{t.tokenHint}</span>
              </label>
            )}

            <div className={styles.hint}>
              {masterPassphrase.length >= 8 ? t.masterPassStorageBanner : t.masterPassMissingBanner}
            </div>
          </motion.div>
        )}

        {activeTab === 'database' && (
          <motion.div
            key="database"
            className={styles.tabContent}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <div className={styles.field}>
              <span className={styles.label}>
                <Database size={14} /> {t.databaseTitle}
              </span>
              <div className={styles.passwordWrap}>
                <input
                  type={showDbUrl ? 'text' : 'password'}
                  className={styles.input}
                  value={databaseUrl}
                  onChange={(e) => {
                    setDatabaseUrl(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={t.databasePlaceholder}
                  autoComplete="off"
                />
                <button
                  type="button"
                  className={styles.eyeBtn}
                  onClick={() => setShowDbUrl((v) => !v)}
                  aria-label="Toggle DATABASE_URL visibility"
                >
                  {showDbUrl ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <span className={styles.hint}>{t.databaseHint}</span>
              {error && <span className={styles.error}>{error}</span>}
            </div>

            <div className={styles.dbActions}>
              <Button
                type="button"
                disabled={saving || restoring}
                hoverScale={1.02}
                tapScale={0.97}
                className={styles.secondaryBtn}
                onClick={handlePullFromDb}
              >
                {restoring ? (
                  <Loader2 size={15} className={styles.spin} />
                ) : (
                  <RefreshCw size={15} />
                )}
                <span>{t.pullFromDb}</span>
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Primary Save Footer */}
      <div className={styles.footer}>
        <Button
          type="submit"
          disabled={saving || restoring}
          hoverScale={1.02}
          tapScale={0.97}
          className={styles.saveBtn}
        >
          {saving ? <Loader2 size={16} className={styles.spin} /> : <Check size={16} />}
          <span>{t.save}</span>
        </Button>
      </div>

      {avatarOpen && (
        <AvatarEditorModal
          initialAvatar={preferences.avatarDataUrl}
          locale={effectiveLocale}
          saving={savingAvatar}
          onClose={() => setAvatarOpen(false)}
          onSave={handleSaveAvatar}
        />
      )}
    </form>
  );
}
