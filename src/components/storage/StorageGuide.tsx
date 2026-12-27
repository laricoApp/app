import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, Copy, ExternalLink, Key, Link2, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { Button } from '@animate-ui/react/primitives/buttons/button';
import { useToast } from '@/components/ui/ToastProvider';
import { getTranslations } from '@/i18n/translations';
import type { Locale, StorageProvider } from '@/types';
import styles from './StorageGuide.module.css';

export interface StorageGuideProps {
  provider: StorageProvider;
  locale: Locale;
}

const CONSOLE_URLS: Record<Exclude<StorageProvider, 'local'>, string> = {
  dropbox: 'https://www.dropbox.com/developers/apps',
  'google-drive': 'https://console.cloud.google.com/apis/library/drive.googleapis.com',
  onedrive: 'https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade'
};

function getDefaultRedirectUri(): string {
  if (isTauriRuntime()) {
    return 'http://127.0.0.1:17420/oauth/callback';
  }
  if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    return `${window.location.origin}/`;
  }
  return 'https://larico.app/';
}

function buildOauthUrl(
  provider: Exclude<StorageProvider, 'local'>,
  clientId: string,
  redirectUri: string,
  state?: string
): string {
  const encodedClient = encodeURIComponent(clientId.trim());
  const encodedRedirect = encodeURIComponent(redirectUri.trim());
  const stateParam = state ? `&state=${encodeURIComponent(state)}` : '';

  switch (provider) {
    case 'dropbox':
      return `https://www.dropbox.com/oauth2/authorize?client_id=${encodedClient}&response_type=token&redirect_uri=${encodedRedirect}${stateParam}`;
    case 'google-drive':
      return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodedClient}&redirect_uri=${encodedRedirect}&response_type=token&scope=${encodeURIComponent('https://www.googleapis.com/auth/drive.file')}${stateParam}`;
    case 'onedrive':
      return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${encodedClient}&response_type=token&redirect_uri=${encodedRedirect}&scope=${encodeURIComponent('Files.ReadWrite.AppFolder')}${stateParam}`;
  }
}

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'www.dropbox.com',
  'dropbox.com',
  'console.cloud.google.com',
  'accounts.google.com',
  'portal.azure.com',
  'login.microsoftonline.com'
]);

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function openSafeExternal(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname)) {
    return;
  }
  if (isTauriRuntime()) {
    await openUrl(parsed.toString());
  } else {
    window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  }
}

export function StorageGuide({ provider, locale }: StorageGuideProps) {
  const [clientId, setClientId] = useState('');
  const [redirectUri, setRedirectUri] = useState(getDefaultRedirectUri);
  const [copiedUri, setCopiedUri] = useState(false);
  const t = getTranslations(locale).storageSetup;
  const steps = t.guides[provider];
  const { showToast } = useToast();

  const handleCopyUri = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri.trim());
      setCopiedUri(true);
      showToast({ variant: 'success', title: t.redirectUriCopied, description: redirectUri.trim() });
      setTimeout(() => setCopiedUri(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleOpenConsole = async () => {
    if (provider === 'local') return;
    try {
      await openSafeExternal(CONSOLE_URLS[provider]);
    } catch (err) {
      showToast({ variant: 'error', title: String(err) });
    }
  };

  const handleAuthorizeOauth = async () => {
    if (provider === 'local') return;
    const clean = clientId.trim();
    if (!clean) {
      showToast({ variant: 'warning', title: t.missingClientId });
      return;
    }
    try {
      window.localStorage.setItem('larico_pending_oauth_provider', provider);
      const state = isTauriRuntime() ? await invoke<string>('start_oauth_loopback') : undefined;
      const url = buildOauthUrl(provider, clean, redirectUri, state);
      await openSafeExternal(url);
      showToast({ variant: 'info', title: t.oauthOpened });
    } catch (err) {
      showToast({ variant: 'error', title: String(err) });
    }
  };

  return (
    <motion.div
      key={provider}
      className={styles.guideBox}
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
    >
      <div className={styles.securityHeader}>
        <span className={styles.securityBadge}>
          <ShieldCheck size={14} />
          <span>{t.encryptionBadge}</span>
        </span>
        <span className={styles.securityNote}>{t.encryptionNote}</span>
      </div>

      <p className={styles.guideTitle}>{t.guideTitle}</p>
      <ol className={styles.stepList}>
        {steps.map((step, index) => (
          <li key={index} className={styles.stepItem}>
            <span className={styles.stepNum}>{index + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>

      {provider !== 'local' && (
        <div className={styles.oauthBlock}>
          <label className={styles.clientField}>
            <span className={styles.clientLabel}>
              <Key size={13} /> {t.clientIdLabel}
            </span>
            <input
              type="text"
              className={styles.clientInput}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={t.clientIdPlaceholder}
            />
          </label>

          <div className={styles.clientField}>
            <span className={styles.clientLabel}>
              <Link2 size={13} /> {t.redirectUriLabel}
            </span>
            <div className={styles.uriRow}>
              <input
                type="text"
                className={styles.clientInput}
                value={redirectUri}
                onChange={(e) => setRedirectUri(e.target.value)}
              />
              <button
                type="button"
                className={styles.copyUriBtn}
                onClick={handleCopyUri}
                title={t.redirectUriCopied}
              >
                {copiedUri ? <Check size={14} color="#16A37A" /> : <Copy size={14} />}
              </button>
            </div>
          </div>

          <div className={styles.oauthActions}>
            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.97}
              className={styles.consoleBtn}
              onClick={handleOpenConsole}
            >
              <span>{t.openConsole[provider]}</span>
              <ExternalLink size={13} />
            </Button>

            <Button
              type="button"
              hoverScale={1.02}
              tapScale={0.97}
              className={styles.oauthBtn}
              onClick={handleAuthorizeOauth}
            >
              <span>{t.authorizeOauth[provider]}</span>
              <ExternalLink size={13} />
            </Button>
          </div>
        </div>
      )}
    </motion.div>
  );
}
