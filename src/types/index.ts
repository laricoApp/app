export type Platform = 'web' | 'macos' | 'windows' | 'linux' | 'ios' | 'android';

export type Locale = 'en' | 'es';

export type LocaleMode = 'auto' | Locale;

export type ThemeMode = 'auto' | 'light' | 'dark';

export type CurrencyCode = 'USD' | 'PEN';

export type ToolboxAppId = 'calculator' | 'contacts' | 'wallet' | 'multi-session' | 'preferences';

export type StorageProvider = 'local' | 'dropbox' | 'google-drive' | 'onedrive';

export interface UserPreferences {
  locale: LocaleMode;
  theme: ThemeMode;
  currency: CurrencyCode;
  storageProvider: StorageProvider;
  storageFolder: string;
  storageToken: string;
  databaseUrl: string;
  username: string;
  email: string;
  avatarDataUrl?: string;
  registeredAt: string;
}

export interface CalculationHistoryItem {
  id: string;
  expression: string;
  result: string;
  timestamp: number;
}

export type SessionStatus = 'active' | 'sleeping';

export interface SessionGroup {
  id: number;
  name: string;
  color: string;
}

export interface WebSession {
  uuid: string;
  name: string;
  url: string;
  groupId: number;
  color: string;
  icon?: string;
  alwaysActive?: boolean;
  status: SessionStatus;
  createdAt: number;
}

