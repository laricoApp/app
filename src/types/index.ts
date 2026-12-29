export type Platform = 'web' | 'macos' | 'windows' | 'linux' | 'ios' | 'android';

export type Locale = 'en' | 'es';

export type LocaleMode = 'auto' | Locale;

export type ThemeMode = 'auto' | 'light' | 'dark';

export type CurrencyCode = 'USD' | 'PEN';

export type ToolboxAppId =
  | 'calculator'
  | 'media-player'
  | 'contacts'
  | 'wallet'
  | 'multi-session'
  | 'preferences';

export type MediaSourceFormat = 'mp3' | 'aac' | 'mp4' | 'm3u' | 'm3u8' | 'json' | 'stream';

export type MediaKind = 'audio' | 'video';

export type RepeatMode = 'off' | 'all' | 'one';

export interface MediaTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  url: string;
  artwork?: string;
  duration?: number;
  kind: MediaKind;
  format: MediaSourceFormat;
  group?: string;
  favorite?: boolean;
  youtubeVideoId?: string;
}

export interface MediaFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: number;
}

export interface MediaPlaylist {
  id: string;
  name: string;
  folderId: string | null;
  tracks: MediaTrack[];
  updatedAt: number;
}

export type MediaSourceProviderId =
  | 'radio'
  | 'local-library'
  | 'jellyfin'
  | 'navidrome'
  | 'plex'
  | 'youtube'
  | 'soundcloud'
  | 'spotify'
  | 'yandex'
  | 'pandora';

export interface MediaServerConnection {
  url: string;
  username?: string;
  secret: string; // API key, password, or token
  userId?: string;
  connected: boolean;
}

export interface MediaSourcesConfig {
  jellyfin?: MediaServerConnection;
  navidrome?: MediaServerConnection;
  plex?: MediaServerConnection;
}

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

