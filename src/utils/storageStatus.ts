import { invoke } from '@tauri-apps/api/core';
import type { StorageProvider } from '@/types';

export interface StorageStatusInfo {
  connected: boolean;
  provider: StorageProvider;
  location: string;
  usedBytes: number | null;
  totalBytes: number | null;
  availableBytes: number | null;
  detail: string;
}

const isTauriRuntime = () =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function fetchStorageStatus(
  provider: StorageProvider,
  folder: string,
  token: string
): Promise<StorageStatusInfo> {
  if (isTauriRuntime()) {
    return invoke<StorageStatusInfo>('get_storage_status', {
      provider,
      folder,
      token
    });
  }

  // Web fallback
  if (provider === 'local') {
    const estimate = await navigator.storage?.estimate?.().catch(() => null);
    const total = estimate?.quota ?? null;
    const used = estimate?.usage ?? null;
    const avail = total !== null && used !== null && total >= used ? total - used : null;
    return {
      connected: true,
      provider,
      location: folder.trim() || 'Browser Vault (IndexedDB / OPFS)',
      usedBytes: used,
      totalBytes: total,
      availableBytes: avail,
      detail: 'Web local storage ready'
    };
  }

  if (!token.trim()) {
    return {
      connected: false,
      provider,
      location: folder.trim() || '/Apps/LaricoApp',
      usedBytes: null,
      totalBytes: null,
      availableBytes: null,
      detail: 'Access token required'
    };
  }

  if (provider === 'dropbox') {
    const res = await fetch('https://api.dropboxapi.com/2/users/get_space_usage', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token.trim()}` }
    });
    if (!res.ok) throw new Error(`Dropbox HTTP ${res.status}`);
    const json = await res.json();
    const used = typeof json.used === 'number' ? json.used : null;
    const total = typeof json.allocation?.allocated === 'number' ? json.allocation.allocated : null;
    return {
      connected: true,
      provider,
      location: folder.trim() || '/Apps/LaricoApp',
      usedBytes: used,
      totalBytes: total,
      availableBytes: total !== null && used !== null && total >= used ? total - used : null,
      detail: 'Dropbox connected'
    };
  }

  if (provider === 'google-drive') {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', {
      headers: { Authorization: `Bearer ${token.trim()}` }
    });
    if (!res.ok) throw new Error(`Google Drive HTTP ${res.status}`);
    const json = await res.json();
    const used = json.storageQuota?.usage ? Number(json.storageQuota.usage) : null;
    const total = json.storageQuota?.limit ? Number(json.storageQuota.limit) : null;
    return {
      connected: true,
      provider,
      location: folder.trim() || '/Apps/LaricoApp',
      usedBytes: used,
      totalBytes: total,
      availableBytes: total !== null && used !== null && total >= used ? total - used : null,
      detail: 'Google Drive connected'
    };
  }

  const res = await fetch('https://graph.microsoft.com/v1.0/me/drive', {
    headers: { Authorization: `Bearer ${token.trim()}` }
  });
  if (!res.ok) throw new Error(`OneDrive HTTP ${res.status}`);
  const json = await res.json();
  const used = typeof json.quota?.used === 'number' ? json.quota.used : null;
  const total = typeof json.quota?.total === 'number' ? json.quota.total : null;
  const avail =
    typeof json.quota?.remaining === 'number'
      ? json.quota.remaining
      : total !== null && used !== null && total >= used
        ? total - used
        : null;
  return {
    connected: true,
    provider,
    location: folder.trim() || '/Apps/LaricoApp',
    usedBytes: used,
    totalBytes: total,
    availableBytes: avail,
    detail: 'OneDrive connected'
  };
}
