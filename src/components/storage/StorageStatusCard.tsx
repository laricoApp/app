import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, RefreshCw, HardDrive, Cloud } from 'lucide-react';
import NumberFlow, { continuous } from '@number-flow/react';
import { fetchStorageStatus, type StorageStatusInfo } from '@/utils/storageStatus';
import { getTranslations } from '@/i18n/translations';
import type { Locale, StorageProvider } from '@/types';
import styles from './StorageStatusCard.module.css';

export interface StorageStatusCardProps {
  provider: StorageProvider;
  folder: string;
  token: string;
  locale: Locale;
}

function formatBytesUnit(bytes: number | null): { value: number; unit: string } {
  if (bytes === null || !Number.isFinite(bytes)) return { value: 0, unit: 'GB' };
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return { value: Number(gb.toFixed(1)), unit: 'GB' };
  const mb = bytes / (1024 * 1024);
  return { value: Number(mb.toFixed(0)), unit: 'MB' };
}

export function StorageStatusCard({ provider, folder, token, locale }: StorageStatusCardProps) {
  const [status, setStatus] = useState<StorageStatusInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const t = getTranslations(locale).storageSetup;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchStorageStatus(provider, folder, token);
      setStatus(res);
    } catch (err) {
      setError(String(err));
      setStatus({
        connected: false,
        provider,
        location: folder || '/Apps/LaricoApp',
        usedBytes: null,
        totalBytes: null,
        availableBytes: null,
        detail: String(err)
      });
    } finally {
      setLoading(false);
    }
  }, [provider, folder, token]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const avail = formatBytesUnit(status?.availableBytes ?? null);
  const used = formatBytesUnit(status?.usedBytes ?? null);
  const total = formatBytesUnit(status?.totalBytes ?? null);

  const usedPercent =
    status?.totalBytes && status?.usedBytes !== null
      ? Math.min(100, Math.max(0, Math.round((status.usedBytes / status.totalBytes) * 100)))
      : 0;

  return (
    <div className={styles.card}>
      <div className={styles.topRow}>
        <div className={styles.titleGroup}>
          {provider === 'local' ? <HardDrive size={16} /> : <Cloud size={16} />}
          <span className={styles.title}>{t.statusCardTitle}</span>
        </div>

        <div className={styles.rightGroup}>
          <span
            className={`${styles.badge} ${
              status?.connected ? styles.badgeConnected : styles.badgePending
            }`}
          >
            {status?.connected ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
            <span>{status?.connected ? t.statusConnected : t.statusPending}</span>
          </span>

          <button
            type="button"
            className={styles.refreshBtn}
            onClick={() => void refresh()}
            disabled={loading}
            title={t.refreshStatus}
            aria-label={t.refreshStatus}
          >
            <RefreshCw size={13} className={loading ? styles.spinning : ''} />
          </button>
        </div>
      </div>

      {status?.location && <div className={styles.location}>{status.location}</div>}

      {status?.connected && status.availableBytes !== null ? (
        <div className={styles.capacityBlock}>
          <div className={styles.metricsRow}>
            <div className={styles.metric}>
              <span className={styles.metricLabel}>{t.availableLabel}:</span>
              <NumberFlow
                value={avail.value}
                suffix={` ${avail.unit}`}
                plugins={[continuous]}
                className={styles.metricStrong}
              />
            </div>
            {status.totalBytes !== null && (
              <div className={styles.metric}>
                <span className={styles.metricLabel}>{t.usedOfLabel}:</span>
                <NumberFlow
                  value={used.value}
                  suffix={` ${used.unit} / ${total.value} ${total.unit}`}
                  plugins={[continuous]}
                  className={styles.metricMuted}
                />
              </div>
            )}
          </div>

          <div className={styles.barTrack}>
            <div className={styles.barFill} style={{ width: `${usedPercent}%` }} />
          </div>
        </div>
      ) : (
        <p className={styles.detail}>{error || status?.detail}</p>
      )}
    </div>
  );
}
