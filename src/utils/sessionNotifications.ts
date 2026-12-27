import { invoke } from '@tauri-apps/api/core';
import {
  isPermissionGranted,
  onAction,
  requestPermission,
  sendNotification
} from '@tauri-apps/plugin-notification';
import { isTauriDesktop } from './multiSessionBridge';

export interface NativeSessionNotifyPayload {
  sessionUuid: string;
  sessionName: string;
  title: string;
  body?: string;
  icon?: string;
  onSelectSession: (uuid: string) => void;
}

let actionListenerRegistered = false;
let latestSelectHandler: ((uuid: string) => void) | null = null;

export async function initNativeNotificationListener(
  onSelectSession: (uuid: string) => void
): Promise<void> {
  latestSelectHandler = onSelectSession;
  if (!isTauriDesktop() || actionListenerRegistered) return;
  actionListenerRegistered = true;

  try {
    await onAction((event) => {
      const extra = event?.notification?.extra as Record<string, unknown> | undefined;
      const uuid = typeof extra?.sessionUuid === 'string' ? extra.sessionUuid : null;
      if (uuid && latestSelectHandler) {
        void invoke('focus_main_window').catch(() => {});
        latestSelectHandler(uuid);
      }
    });
  } catch {
    // Desktop platforms without action listener support fall back to Web Notification onclick
  }
}

export async function sendNativeSessionNotification(
  payload: NativeSessionNotifyPayload
): Promise<void> {
  latestSelectHandler = payload.onSelectSession;
  const fullTitle = payload.title
    ? `${payload.sessionName} · ${payload.title}`
    : payload.sessionName;
  const body = payload.body?.trim() || undefined;

  // Prefer Web Notification when permission is granted so onclick reliably focuses & opens the session on Desktop & Web
  if (typeof window !== 'undefined' && 'Notification' in window) {
    if (Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore
      }
    }

    if (Notification.permission === 'granted') {
      try {
        const n = new Notification(fullTitle, {
          body,
          icon: payload.icon,
          tag: `larico-ms-${payload.sessionUuid}`
        });
        n.onclick = () => {
          if (isTauriDesktop()) {
            void invoke('focus_main_window').catch(() => {});
          } else {
            window.focus();
          }
          payload.onSelectSession(payload.sessionUuid);
          n.close();
        };
        return;
      } catch {
        // Fall through to Tauri plugin notification
      }
    }
  }

  if (isTauriDesktop()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      if (granted) {
        sendNotification({
          title: fullTitle,
          body,
          extra: { sessionUuid: payload.sessionUuid }
        });
      }
    } catch {
      // Ignore notification errors
    }
  }
}
