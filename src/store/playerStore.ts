"use client";

// Local player state. The movie file itself lives ONLY on the user's device:
// we keep a File reference + object URL + local metadata descriptor.

import { create } from "zustand";
import type { MovieDescriptor, PlaylistEntry } from "@/types/synccinema";

export type HashPhase = "idle" | "hashing" | "ready" | "error";

interface PlayerState {
  file: File | null;
  objectUrl: string | null;
  descriptor: MovieDescriptor | null;
  hashPhase: HashPhase;
  hashPercent: number;
  hashError: string | null;
  /** video readiness for scheduled playback */
  canPlay: boolean;

  /** Season/folder playlist — empty when in single-file mode */
  playlist: PlaylistEntry[];
  currentIndex: number;

  setMovie: (file: File, objectUrl: string, descriptor: MovieDescriptor) => void;
  setHashing: () => void;
  setHashProgress: (percent: number) => void;
  setHashError: (message: string) => void;
  setDuration: (durationMs: number) => void;
  setCanPlay: (v: boolean) => void;
  clearMovie: () => void;

  /** Load a full playlist (season/folder). Sets current to episode 0. */
  setPlaylist: (entries: PlaylistEntry[]) => void;
  /** Switch to a specific episode index within the current playlist. */
  advanceToEpisode: (index: number) => void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  file: null,
  objectUrl: null,
  descriptor: null,
  hashPhase: "idle",
  hashPercent: 0,
  hashError: null,
  canPlay: false,
  playlist: [],
  currentIndex: 0,

  setMovie: (file, objectUrl, descriptor) => {
    const prev = get().objectUrl;
    if (prev && prev !== objectUrl) URL.revokeObjectURL(prev);
    set({ file, objectUrl, descriptor, hashPhase: "ready", hashPercent: 100, hashError: null });
  },
  setHashing: () => set({ hashPhase: "hashing", hashPercent: 0, hashError: null }),
  setHashProgress: (hashPercent) => set({ hashPercent }),
  setHashError: (hashError) => set({ hashPhase: "error", hashError }),
  setDuration: (durationMs) => {
    const d = get().descriptor;
    if (d) set({ descriptor: { ...d, durationMs } });
  },
  setCanPlay: (canPlay) => set({ canPlay }),
  clearMovie: () => {
    const prev = get().objectUrl;
    if (prev) URL.revokeObjectURL(prev);
    set({
      file: null,
      objectUrl: null,
      descriptor: null,
      hashPhase: "idle",
      hashPercent: 0,
      hashError: null,
      canPlay: false,
      playlist: [],
      currentIndex: 0,
    });
  },

  setPlaylist: (entries) => {
    if (entries.length === 0) return;
    const first = entries[0];
    // Revoke any existing single-file objectUrl not in the new playlist.
    const prev = get().objectUrl;
    const inPlaylist = entries.some((e) => e.objectUrl === prev);
    if (prev && !inPlaylist) URL.revokeObjectURL(prev);
    set({
      playlist: entries,
      currentIndex: 0,
      file: first.file,
      objectUrl: first.objectUrl,
      descriptor: first.descriptor,
      hashPhase: "ready",
      hashPercent: 100,
      hashError: null,
      canPlay: false,
    });
  },

  advanceToEpisode: (index) => {
    const { playlist, currentIndex } = get();
    // Hard bounds guard — never go below 0 or past the last episode.
    if (playlist.length === 0) return;
    if (index < 0 || index >= playlist.length) return;
    // No-op if we're already on this episode (prevents double-advance when
    // both the `ended` handler and an EPISODE_CHANGED event fire for the same
    // index in the same tick).
    if (index === currentIndex && get().objectUrl === playlist[index].objectUrl) return;
    const entry = playlist[index];
    set({
      currentIndex: index,
      file: entry.file,
      objectUrl: entry.objectUrl,
      descriptor: entry.descriptor,
      hashPhase: "ready",
      hashPercent: 100,
      hashError: null,
      canPlay: false,
    });
  },
}));
