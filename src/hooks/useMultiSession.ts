import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  buildAutoFaviconUrl,
  isTauriDesktop,
  multiSessionBridge,
  type SessionBounds
} from '@/utils/multiSessionBridge';
import type { SessionGroup, WebSession } from '@/types';

export interface MultiSessionSyncOptions {
  enabled: boolean;
  databaseUrl?: string;
  accountKey?: string;
  masterPassphrase?: string;
}

const SESSIONS_STORAGE_KEY = 'larico_multi_sessions_v1';
const GROUPS_STORAGE_KEY = 'larico_multi_session_groups_v1';

export interface SessionTemplate {
  name: string;
  url: string;
  color: string;
}

export const SESSION_TEMPLATES: SessionTemplate[] = [
  { name: 'WhatsApp', url: 'https://web.whatsapp.com', color: '#16A37A' },
  { name: 'Gmail', url: 'https://mail.google.com', color: '#E05262' },
  { name: 'Telegram', url: 'https://web.telegram.org', color: '#16B8D4' },
  { name: 'Slack', url: 'https://app.slack.com', color: '#A855F7' },
  { name: 'Discord', url: 'https://discord.com/app', color: '#5B50D6' },
  { name: 'Notion', url: 'https://www.notion.so', color: '#334155' }
];

const DEFAULT_GROUPS: SessionGroup[] = [
  { id: 1, name: 'Personal', color: '#5B50D6' },
  { id: 2, name: 'Work', color: '#16B8D4' }
];

function loadGroups(): SessionGroup[] {
  if (typeof window === 'undefined') return DEFAULT_GROUPS;
  try {
    const raw = window.localStorage.getItem(GROUPS_STORAGE_KEY);
    if (!raw) return DEFAULT_GROUPS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_GROUPS;
  } catch {
    return DEFAULT_GROUPS;
  }
}

function loadSessions(): WebSession[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // On app launch, sessions start as sleeping until opened
    return parsed.map((s) => ({ ...s, status: 'sleeping' }));
  } catch {
    return [];
  }
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export interface SessionInput {
  name: string;
  url: string;
  groupId: number;
  color: string;
  icon?: string;
  alwaysActive?: boolean;
}

export function useMultiSession(syncOpts?: MultiSessionSyncOptions) {
  const [groups, setGroups] = useState<SessionGroup[]>(loadGroups);
  const [sessions, setSessions] = useState<WebSession[]>(loadSessions);
  const loadedKeyRef = useRef<string>('');
  const skipNextSyncRef = useRef<boolean>(false);

  const dbEnabled = Boolean(
    syncOpts?.enabled &&
      isTauriDesktop() &&
      syncOpts.databaseUrl?.trim() &&
      syncOpts.accountKey?.trim()
  );
  const syncIdentity = dbEnabled
    ? `${syncOpts!.accountKey!.trim()}|${syncOpts!.databaseUrl!.trim()}`
    : '';

  // Load saved groups & sessions from PostgreSQL when authenticated with DATABASE_URL
  useEffect(() => {
    if (!dbEnabled || !syncIdentity || loadedKeyRef.current === syncIdentity) return;
    let cancelled = false;
    const databaseUrl = syncOpts!.databaseUrl!.trim();
    const accountKey = syncOpts!.accountKey!.trim();
    const passphrase = syncOpts?.masterPassphrase?.trim() || '';

    void (async () => {
      try {
        const raw = await invoke<Record<string, unknown> | null>(
          'load_multi_sessions_from_postgres',
          { databaseUrl, accountKey }
        );
        if (cancelled) return;
        loadedKeyRef.current = syncIdentity;
        if (!raw) return;

        let decoded: { groups?: SessionGroup[]; sessions?: WebSession[] } | null = null;
        if (typeof raw.encryptedPayload === 'string' && passphrase) {
          const jsonStr = await invoke<string>('decrypt_vault_data', {
            passphrase,
            encryptedPayload: raw.encryptedPayload
          });
          decoded = JSON.parse(jsonStr) as { groups?: SessionGroup[]; sessions?: WebSession[] };
        } else if (Array.isArray(raw.groups) || Array.isArray(raw.sessions)) {
          decoded = raw as { groups?: SessionGroup[]; sessions?: WebSession[] };
        }

        if (!decoded || cancelled) return;
        skipNextSyncRef.current = true;
        if (Array.isArray(decoded.groups) && decoded.groups.length > 0) {
          setGroups(decoded.groups);
        }
        if (Array.isArray(decoded.sessions)) {
          setSessions(decoded.sessions.map((s) => ({ ...s, status: 'sleeping' })));
        }
      } catch {
        // Keep local sessions if remote load fails or passphrase is not yet unlocked
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [dbEnabled, syncIdentity, syncOpts?.databaseUrl, syncOpts?.accountKey, syncOpts?.masterPassphrase]);

  // Debounced sync to PostgreSQL whenever groups or sessions change
  useEffect(() => {
    if (!dbEnabled || loadedKeyRef.current !== syncIdentity) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }

    const databaseUrl = syncOpts!.databaseUrl!.trim();
    const accountKey = syncOpts!.accountKey!.trim();
    const passphrase = syncOpts?.masterPassphrase?.trim() || '';

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const snapshot = {
            groups,
            sessions: sessions.map((s) => ({ ...s, status: 'sleeping' as const }))
          };
          const data = passphrase
            ? {
                encryptedPayload: await invoke<string>('encrypt_vault_data', {
                  passphrase,
                  plaintext: JSON.stringify(snapshot)
                })
              }
            : snapshot;

          await invoke('sync_multi_sessions_to_postgres', {
            databaseUrl,
            accountKey,
            data
          });
        } catch {
          // Ignore background sync errors
        }
      })();
    }, 700);

    return () => window.clearTimeout(timer);
  }, [
    dbEnabled,
    syncIdentity,
    groups,
    sessions,
    syncOpts?.databaseUrl,
    syncOpts?.accountKey,
    syncOpts?.masterPassphrase
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(groups));
    } catch {
      // ignore
    }
  }, [groups]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // ignore
    }
  }, [sessions]);

  const createGroup = useCallback(async (name: string, color: string): Promise<number | null> => {
    const clean = name.trim();
    if (!clean) return null;
    const id = Date.now();
    setGroups((prev) => [...prev, { id, name: clean, color }]);
    return id;
  }, []);

  const createSession = useCallback(async (input: SessionInput): Promise<WebSession | null> => {
    const cleanName = input.name.trim();
    const cleanUrl = normalizeUrl(input.url);
    if (!cleanName || !cleanUrl) return null;

    const newSession: WebSession = {
      uuid: `ms-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      url: cleanUrl,
      groupId: input.groupId || 1,
      color: input.color,
      icon: input.icon || buildAutoFaviconUrl(cleanUrl, 128) || undefined,
      alwaysActive: Boolean(input.alwaysActive),
      status: 'sleeping',
      createdAt: Date.now()
    };

    setSessions((prev) => [...prev, newSession]);
    return newSession;
  }, []);

  const updateSession = useCallback(
    async (uuid: string, input: SessionInput): Promise<boolean> => {
      const cleanName = input.name.trim();
      const cleanUrl = normalizeUrl(input.url);
      if (!cleanName || !cleanUrl) return false;

      setSessions((prev) =>
        prev.map((s) =>
          s.uuid === uuid
            ? {
                ...s,
                name: cleanName,
                url: cleanUrl,
                groupId: input.groupId,
                color: input.color,
                icon: input.icon || buildAutoFaviconUrl(cleanUrl, 128) || undefined,
                alwaysActive: Boolean(input.alwaysActive)
              }
            : s
        )
      );
      return true;
    },
    []
  );

  const openSession = useCallback(async (session: WebSession, bounds?: SessionBounds) => {
    if (isTauriDesktop() && bounds) {
      await multiSessionBridge.openSession(session.uuid, session.url, bounds);
    }
    setSessions((prev) =>
      prev.map((s) => (s.uuid === session.uuid ? { ...s, status: 'active' } : s))
    );
  }, []);

  const sleepSession = useCallback(async (session: WebSession) => {
    await multiSessionBridge.closeSession(session.uuid).catch(() => {});
    setSessions((prev) =>
      prev.map((s) => (s.uuid === session.uuid ? { ...s, status: 'sleeping' } : s))
    );
  }, []);

  const sleepAllSessions = useCallback(async () => {
    const toSleep = sessions.filter((s) => s.status === 'active' && !s.alwaysActive);
    await Promise.all(toSleep.map((s) => multiSessionBridge.closeSession(s.uuid).catch(() => {})));
    setSessions((prev) =>
      prev.map((s) => (s.status === 'active' && !s.alwaysActive ? { ...s, status: 'sleeping' } : s))
    );
  }, [sessions]);

  const deleteSession = useCallback(async (session: WebSession) => {
    await multiSessionBridge.deleteSessionProfile(session.uuid).catch(() => {});
    setSessions((prev) => prev.filter((s) => s.uuid !== session.uuid));
  }, []);

  const reorderSession = useCallback((uuid: string, direction: 'up' | 'down') => {
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.uuid === uuid);
      if (idx === -1) return prev;
      const target = direction === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy;
    });
  }, []);

  return {
    groups,
    sessions,
    supportsTrueIsolation: isTauriDesktop(),
    createGroup,
    createSession,
    updateSession,
    openSession,
    sleepSession,
    sleepAllSessions,
    deleteSession,
    reorderSession
  };
}
