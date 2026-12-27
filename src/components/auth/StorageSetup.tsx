import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Cloud,
  Database,
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import SpotlightCard from '@/components/react-bits/SpotlightCard';
import { StorageGuide } from '@/components/storage/StorageGuide';
import { StorageStatusCard } from '@/components/storage/StorageStatusCard';
import { useToast } from '@/components/ui/ToastProvider';
import { decryptVaultDataWeb, encryptVaultDataWeb } from '@/utils/vaultCrypto';
import { getTranslations } from '@/i18n/translations';
import type { CurrencyCode, Locale, StorageProvider, ThemeMode, UserPreferences } from '@/types';
import styles from './StorageSetup.module.css';

export interface StorageSetupProps {
  preferences: UserPreferences;
  masterPassphrase?: string;
  resolvedLocale: Locale;
  resolvedTheme: 'light' | 'dark';
  onComplete: (next: UserPreferences, passphrase?: string) => void;
}

type WizardStep = 1 | 2 | 3;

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

export function StorageSetup({
  preferences,
  masterPassphrase = '',
  resolvedLocale,
  resolvedTheme,
  onComplete
}: StorageSetupProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [provider, setProvider] = useState<StorageProvider>(preferences.storageProvider);
  const [folder, setFolder] = useState(preferences.storageFolder);
  const [token, setToken] = useState(preferences.storageToken);
  const [passphrase, setPassphrase] = useState(masterPassphrase);
  const [confirmPassphrase, setConfirmPassphrase] = useState(masterPassphrase);
  const [databaseUrl, setDatabaseUrl] = useState(preferences.databaseUrl);
  const [currency, setCurrency] = useState<CurrencyCode>(preferences.currency);
  const [theme, setTheme] = useState<ThemeMode>(preferences.theme);
  const [busy, setBusy] = useState(false);
  const [testingCrypto, setTestingCrypto] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProvider(preferences.storageProvider);
    setFolder(preferences.storageFolder);
    setToken(preferences.storageToken);
  }, [preferences.storageProvider, preferences.storageFolder, preferences.storageToken]);

  const allT = getTranslations(resolvedLocale);
  const t = allT.storageSetup;
  const prefsT = allT.prefs;
  const { showToast } = useToast();

  const spotlightColor =
    resolvedTheme === 'dark' ? 'rgba(129, 120, 242, 0.28)' : 'rgba(91, 80, 214, 0.16)';

  const handleTestEncryption = async () => {
    if (passphrase.length < 8) {
      setError(t.passphraseShort);
      showToast({ variant: 'warning', title: t.passphraseShort });
      return;
    }
    setError(null);
    setTestingCrypto(true);
    try {
      const sample = JSON.stringify({ vault: 'larico.app', ts: Date.now() });
      if (isTauriRuntime()) {
        const enc = await invoke<string>('encrypt_vault_data', { passphrase, plaintext: sample });
        const dec = await invoke<string>('decrypt_vault_data', { passphrase, envelopeJson: enc });
        if (dec !== sample) throw new Error('Verification mismatch');
      } else {
        const enc = await encryptVaultDataWeb(passphrase, sample);
        const dec = await decryptVaultDataWeb(passphrase, enc);
        if (dec !== sample) throw new Error('Verification mismatch');
      }
      showToast({ variant: 'success', title: t.testEncryptionOk, description: t.encryptionBadge });
    } catch (err) {
      const msg = String(err);
      setError(msg);
      showToast({ variant: 'error', title: msg });
    } finally {
      setTestingCrypto(false);
    }
  };

  const handleNextFromStep1 = () => {
    setError(null);
    setStep(2);
  };

  const handleNextFromStep2 = () => {
    if (passphrase.length < 8) {
      setError(t.passphraseShort);
      showToast({ variant: 'warning', title: t.passphraseShort });
      return;
    }
    if (passphrase !== confirmPassphrase) {
      setError(t.passMismatch);
      showToast({ variant: 'error', title: t.passMismatch });
      return;
    }
    setError(null);
    setStep(3);
  };

  const finishSetup = async (e: FormEvent) => {
    e.preventDefault();
    const cleanDb = databaseUrl.trim();
    if (!isValidPostgresUrl(cleanDb)) {
      setError(prefsT.databaseInvalid);
      showToast({ variant: 'error', title: prefsT.databaseInvalid });
      return;
    }

    setError(null);
    setBusy(true);
    try {
      let resolvedFolder = folder.trim();
      if (provider === 'local' && isTauriRuntime()) {
        resolvedFolder = await invoke<string>('init_local_storage_vault', {
          customPath: resolvedFolder || null
        });
      } else if (provider !== 'local' && !resolvedFolder) {
        resolvedFolder = '';
      }

      const nextPrefs: UserPreferences = {
        ...preferences,
        currency,
        theme,
        storageProvider: provider,
        storageFolder: resolvedFolder,
        storageToken: provider === 'local' ? '' : token.trim(),
        databaseUrl: cleanDb
      };

      if (nextPrefs.databaseUrl && isTauriRuntime()) {
        const encryptedStorageToken =
          passphrase.length >= 8 && nextPrefs.storageToken
            ? await invoke<string>('encrypt_vault_data', {
                passphrase,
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
      }

      showToast({
        variant: 'success',
        title: t.initializedToast,
        description: prefsT[STORAGE_OPTIONS.find((o) => o.id === provider)!.labelKey]
      });

      onComplete(nextPrefs, passphrase);
    } catch (err) {
      const msg = String(err);
      setError(msg);
      showToast({ variant: 'error', title: msg });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.wrapper}>
      <SpotlightCard
        className={styles.card}
        theme={resolvedTheme}
        spotlightColor={spotlightColor}
      >
        <div className={styles.stepper}>
          {[
            { num: 1 as WizardStep, label: t.stepStorage },
            { num: 2 as WizardStep, label: t.stepPassphrase },
            { num: 3 as WizardStep, label: t.stepSync }
          ].map((item) => (
            <div
              key={item.num}
              className={`${styles.stepPill} ${
                step === item.num
                  ? styles.stepPillActive
                  : step > item.num
                    ? styles.stepPillDone
                    : ''
              }`}
            >
              <span>{item.label}</span>
            </div>
          ))}
        </div>

        <form className={styles.form} onSubmit={finishSetup}>
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div
                key="step1"
                className={styles.stepBody}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.16 }}
              >
                <div className={styles.header}>
                  <h1 className={styles.title}>{t.title}</h1>
                  <p className={styles.subtitle}>{t.subtitle}</p>
                </div>

                <div className={styles.providerGrid}>
                  {STORAGE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`${styles.providerBtn} ${provider === opt.id ? styles.providerBtnActive : ''}`}
                      onClick={() => {
                        setProvider(opt.id);
                        if (
                          opt.id !== 'local' &&
                          (folder.startsWith('/Users/') || folder.startsWith('C:\\'))
                        ) {
                          setFolder('');
                        }
                        setError(null);
                      }}
                    >
                      {opt.id === 'local' ? <HardDrive size={16} /> : <Cloud size={16} />}
                      <span>{prefsT[opt.labelKey]}</span>
                    </button>
                  ))}
                </div>

                <StorageStatusCard
                  provider={provider}
                  folder={folder}
                  token={token}
                  locale={resolvedLocale}
                />

                <StorageGuide provider={provider} locale={resolvedLocale} />

                <label className={styles.field}>
                  <span className={styles.label}>
                    <FolderOpen size={14} /> {t.folderLabel}
                  </span>
                  <input
                    type="text"
                    className={styles.input}
                    value={folder}
                    onChange={(e) => setFolder(e.target.value)}
                    placeholder={
                      provider === 'local' ? t.folderPlaceholderLocal : t.folderPlaceholderCloud
                    }
                  />
                </label>

                {provider !== 'local' && (
                  <label className={styles.field}>
                    <span className={styles.label}>
                      <KeyRound size={14} /> {t.tokenLabel}
                    </span>
                    <input
                      type="password"
                      className={styles.input}
                      value={token}
                      autoComplete="off"
                      onChange={(e) => setToken(e.target.value)}
                      placeholder={t.tokenPlaceholder}
                    />
                  </label>
                )}

                <div className={styles.navFooter}>
                  <Button
                    type="button"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.submitBtn}
                    onClick={handleNextFromStep1}
                  >
                    <span>{t.nextStep}</span>
                    <ArrowRight size={16} />
                  </Button>
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step2"
                className={styles.stepBody}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.16 }}
              >
                <div className={styles.header}>
                  <span className={styles.badge}>
                    <ShieldCheck size={13} /> {t.encryptionBadge}
                  </span>
                  <h1 className={styles.title}>{t.passRequiredTitle}</h1>
                  <p className={styles.subtitle}>{t.passRequiredDesc}</p>
                </div>

                <label className={styles.field}>
                  <span className={styles.label}>
                    <Lock size={14} /> {t.passphraseLabel}
                  </span>
                  <input
                    type="password"
                    className={styles.input}
                    value={passphrase}
                    autoComplete="new-password"
                    onChange={(e) => {
                      setPassphrase(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={t.passphrasePlaceholder}
                  />
                </label>

                <label className={styles.field}>
                  <span className={styles.label}>
                    <Lock size={14} /> {t.confirmPassLabel}
                  </span>
                  <input
                    type="password"
                    className={styles.input}
                    value={confirmPassphrase}
                    autoComplete="new-password"
                    onChange={(e) => {
                      setConfirmPassphrase(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={t.confirmPassPlaceholder}
                  />
                </label>

                {error && <p className={styles.error}>{error}</p>}

                <Button
                  type="button"
                  disabled={testingCrypto}
                  hoverScale={1.01}
                  tapScale={0.98}
                  className={styles.secondaryBtn}
                  onClick={handleTestEncryption}
                >
                  {testingCrypto ? (
                    <Loader2 size={15} className={styles.spin} />
                  ) : (
                    <ShieldCheck size={15} />
                  )}
                  <span>{t.testEncryption}</span>
                </Button>

                <div className={styles.navFooter}>
                  <Button
                    type="button"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setError(null);
                      setStep(1);
                    }}
                  >
                    <ArrowLeft size={16} />
                    <span>{t.prevStep}</span>
                  </Button>
                  <Button
                    type="button"
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.submitBtn}
                    onClick={handleNextFromStep2}
                  >
                    <span>{t.nextStep}</span>
                    <ArrowRight size={16} />
                  </Button>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="step3"
                className={styles.stepBody}
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.16 }}
              >
                <div className={styles.header}>
                  <h1 className={styles.title}>{t.syncOptionalTitle}</h1>
                  <p className={styles.subtitle}>{t.syncOptionalDesc}</p>
                </div>

                <div className={styles.gridTwo}>
                  <div className={styles.field}>
                    <span className={styles.label}>{prefsT.currencyTitle}</span>
                    <div className={styles.segmentRow}>
                      {(['USD', 'PEN'] as const).map((code) => (
                        <button
                          key={code}
                          type="button"
                          className={`${styles.segmentBtn} ${currency === code ? styles.segmentBtnActive : ''}`}
                          onClick={() => setCurrency(code)}
                        >
                          {code === 'USD' ? prefsT.currencyUsd : prefsT.currencyPen}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={styles.field}>
                    <span className={styles.label}>{prefsT.themeTitle}</span>
                    <div className={styles.segmentRow}>
                      {(['auto', 'light', 'dark'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={`${styles.segmentBtn} ${theme === mode ? styles.segmentBtnActive : ''}`}
                          onClick={() => setTheme(mode)}
                        >
                          {mode === 'auto' ? 'Auto' : mode === 'light' ? prefsT.themeLight : prefsT.themeDark}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <label className={styles.field}>
                  <span className={styles.label}>
                    <Database size={14} /> {prefsT.databaseTitle}
                  </span>
                  <input
                    type="password"
                    className={styles.input}
                    value={databaseUrl}
                    autoComplete="off"
                    onChange={(e) => {
                      setDatabaseUrl(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={prefsT.databasePlaceholder}
                  />
                </label>

                {error && <p className={styles.error}>{error}</p>}

                <div className={styles.navFooter}>
                  <Button
                    type="button"
                    disabled={busy}
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setError(null);
                      setStep(2);
                    }}
                  >
                    <ArrowLeft size={16} />
                    <span>{t.prevStep}</span>
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy}
                    hoverScale={1.02}
                    tapScale={0.97}
                    className={styles.submitBtn}
                  >
                    {busy ? <Loader2 size={16} className={styles.spin} /> : <Check size={16} />}
                    <span>{t.finishSetup}</span>
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </form>
      </SpotlightCard>
    </div>
  );
}
