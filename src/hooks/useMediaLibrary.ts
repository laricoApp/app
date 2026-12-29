import { useCallback, useEffect, useState } from 'react';
import type { MediaFolder, MediaPlaylist, MediaTrack } from '@/types';

const MEDIA_LIBRARY_KEY = 'larico_media_library_v1';

interface MediaLibraryState {
  folders: MediaFolder[];
  playlists: MediaPlaylist[];
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function loadLibrary(): MediaLibraryState {
  if (typeof window === 'undefined') return { folders: [], playlists: [] };
  try {
    const raw = window.localStorage.getItem(MEDIA_LIBRARY_KEY);
    if (!raw) return { folders: [], playlists: [] };
    const parsed = JSON.parse(raw) as Partial<MediaLibraryState>;
    return {
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      playlists: Array.isArray(parsed.playlists) ? parsed.playlists : []
    };
  } catch {
    return { folders: [], playlists: [] };
  }
}

export function useMediaLibrary() {
  const [library, setLibrary] = useState<MediaLibraryState>(loadLibrary);

  useEffect(() => {
    try {
      window.localStorage.setItem(MEDIA_LIBRARY_KEY, JSON.stringify(library));
    } catch {
      // Ignore quota errors
    }
  }, [library]);

  const createFolder = useCallback((name: string, parentId: string | null = null): MediaFolder => {
    const folder: MediaFolder = {
      id: createId('fld'),
      name: name.trim() || 'New Folder',
      parentId,
      createdAt: Date.now()
    };
    setLibrary((prev) => ({
      ...prev,
      folders: [...prev.folders, folder]
    }));
    return folder;
  }, []);

  const renameFolder = useCallback((folderId: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setLibrary((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => (f.id === folderId ? { ...f, name: clean } : f))
    }));
  }, []);

  const deleteFolder = useCallback((folderId: string) => {
    setLibrary((prev) => {
      // Collect folder + all descendant subfolder IDs
      const toRemove = new Set<string>([folderId]);
      let added = true;
      while (added) {
        added = false;
        for (const f of prev.folders) {
          if (f.parentId && toRemove.has(f.parentId) && !toRemove.has(f.id)) {
            toRemove.add(f.id);
            added = true;
          }
        }
      }

      // Move playlists in deleted folders back to root instead of losing them
      return {
        folders: prev.folders.filter((f) => !toRemove.has(f.id)),
        playlists: prev.playlists.map((p) =>
          p.folderId && toRemove.has(p.folderId) ? { ...p, folderId: null } : p
        )
      };
    });
  }, []);

  const createPlaylist = useCallback(
    (name: string, folderId: string | null = null, tracks: MediaTrack[] = []): MediaPlaylist => {
      const playlist: MediaPlaylist = {
        id: createId('pls'),
        name: name.trim() || 'Untitled Playlist',
        folderId,
        tracks: tracks.map((t) => ({ ...t, id: createId('trk') })),
        updatedAt: Date.now()
      };
      setLibrary((prev) => ({
        ...prev,
        playlists: [playlist, ...prev.playlists]
      }));
      return playlist;
    },
    []
  );

  const saveTrackToPlaylist = useCallback((playlistId: string, track: MediaTrack) => {
    setLibrary((prev) => ({
      ...prev,
      playlists: prev.playlists.map((p) => {
        if (p.id !== playlistId) return p;
        const alreadyExists = p.tracks.some((t) => t.url === track.url && t.title === track.title);
        const nextTracks = alreadyExists
          ? p.tracks
          : [...p.tracks, { ...track, id: createId('trk') }];
        return { ...p, tracks: nextTracks, updatedAt: Date.now() };
      })
    }));
  }, []);

  const addTracksToPlaylist = useCallback((playlistId: string, tracks: MediaTrack[]) => {
    if (tracks.length === 0) return;
    setLibrary((prev) => ({
      ...prev,
      playlists: prev.playlists.map((p) => {
        if (p.id !== playlistId) return p;
        const cloned = tracks.map((t) => ({ ...t, id: createId('trk') }));
        return { ...p, tracks: [...p.tracks, ...cloned], updatedAt: Date.now() };
      })
    }));
  }, []);

  const updatePlaylist = useCallback(
    (playlistId: string, patch: Partial<Pick<MediaPlaylist, 'name' | 'folderId'>>) => {
      setLibrary((prev) => ({
        ...prev,
        playlists: prev.playlists.map((p) =>
          p.id === playlistId ? { ...p, ...patch, updatedAt: Date.now() } : p
        )
      }));
    },
    []
  );

  const updatePlaylistTrack = useCallback(
    (playlistId: string, trackId: string, patch: Partial<MediaTrack>) => {
      setLibrary((prev) => ({
        ...prev,
        playlists: prev.playlists.map((p) =>
          p.id === playlistId
            ? {
                ...p,
                tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)),
                updatedAt: Date.now()
              }
            : p
        )
      }));
    },
    []
  );

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setLibrary((prev) => ({
      ...prev,
      playlists: prev.playlists.map((p) =>
        p.id === playlistId
          ? {
              ...p,
              tracks: p.tracks.filter((t) => t.id !== trackId),
              updatedAt: Date.now()
            }
          : p
      )
    }));
  }, []);

  const deletePlaylist = useCallback((playlistId: string) => {
    setLibrary((prev) => ({
      ...prev,
      playlists: prev.playlists.filter((p) => p.id !== playlistId)
    }));
  }, []);

  const getFolderPath = useCallback(
    (folderId: string | null): MediaFolder[] => {
      const path: MediaFolder[] = [];
      let currentId = folderId;
      const guard = new Set<string>();
      while (currentId && !guard.has(currentId)) {
        guard.add(currentId);
        const found = library.folders.find((f) => f.id === currentId);
        if (!found) break;
        path.unshift(found);
        currentId = found.parentId;
      }
      return path;
    },
    [library.folders]
  );

  const getFolderLabel = useCallback(
    (folderId: string | null): string => {
      if (!folderId) return '';
      return getFolderPath(folderId)
        .map((f) => f.name)
        .join(' / ');
    },
    [getFolderPath]
  );

  return {
    folders: library.folders,
    playlists: library.playlists,
    createFolder,
    renameFolder,
    deleteFolder,
    createPlaylist,
    saveTrackToPlaylist,
    addTracksToPlaylist,
    updatePlaylist,
    updatePlaylistTrack,
    removeTrackFromPlaylist,
    deletePlaylist,
    getFolderPath,
    getFolderLabel
  };
}
