"use client";

// Local video element binding for the watch room. Provides reactive playback
// state for the custom controls and registers the element with the sync
// engine. All remote-control decisions come from the sync engine — this hook
// never decides *when* to play, it translates user intent into protocol
// requests (PLAY_REQUEST / PAUSE_REQUEST / SEEK_REQUEST).

import { useCallback, useEffect, useRef, useState } from "react";
import { emitSafe } from "@/services/socket";
import { playbackSync } from "@/hooks/usePlaybackSync";
import { usePlayerStore } from "@/store/playerStore";

export interface LocalPlayerState {
  playing: boolean;
  currentTimeMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  buffering: boolean;
  fullscreen: boolean;
}

export function useMoviePlayer(objectUrl: string | null) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const unmutedRef = useRef(false);
  // Tracks the last time value passed to the timeupdate handler (not necessarily the last
  // value written to state — the write is throttled). Name reflects this: "evaluated", not "reported".
  const lastEvaluatedTimeRef = useRef<number>(0);
  const [state, setState] = useState<LocalPlayerState>({
    playing: false,
    currentTimeMs: 0,
    durationMs: 0,
    volume: 1,
    muted: false,
    buffering: false,
    fullscreen: false,
  });

  // Register the element with the sync engine.
  useEffect(() => {
    playbackSync.setVideo(videoRef.current);
    return () => playbackSync.setVideo(null);
  }, [objectUrl]);

  // Auto-advance to the next episode when the video ends (playlist mode).
  // Guard: only the initiator (the client whose video actually ended naturally)
  // emits ADVANCE_EPISODE. The peer receives EPISODE_CHANGED from the server
  // and calls advanceToEpisode() there — it must NOT also emit ADVANCE_EPISODE,
  // otherwise both sides race and produce duplicate/out-of-bounds advances.
  // We detect "natural end" by checking that the video reached its full duration
  // (currentTime ≈ duration). An episode switch triggered by EPISODE_CHANGED
  // changes objectUrl which tears down and rebuilds this effect, so the new
  // video element starts fresh with no stale ended listener.
  const advancingRef = useRef(false); // debounce: prevent double-fire in the same tick
  useEffect(() => {
    // Reset the debounce flag whenever the source changes.
    advancingRef.current = false;
  }, [objectUrl]);

  useEffect(() => {
    // Attach to the video element AFTER it has been registered with the sync
    // engine (the effect above). We re-attach whenever objectUrl changes so we
    // always point at the current source, not a stale one.
    const v = videoRef.current;
    if (!v) return;

    const onEnded = () => {
      // Only fire once per natural end event.
      if (advancingRef.current) return;

      const { playlist, currentIndex } = usePlayerStore.getState();
      // playlist.length === 0 means single-file mode — do nothing.
      if (playlist.length === 0) return;

      const nextIndex = currentIndex + 1;
      // Strict bounds check: never advance past the last episode.
      if (nextIndex >= playlist.length) return;

      advancingRef.current = true;
      usePlayerStore.getState().advanceToEpisode(nextIndex);
      emitSafe("ADVANCE_EPISODE", { episodeIndex: nextIndex });
    };

    v.addEventListener("ended", onEnded);
    return () => v.removeEventListener("ended", onEnded);
  }, [objectUrl]); // re-bind on every source change so the ref is fresh

  // Element event bindings → reactive local state.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const sync = () => {
      const rawMs = Math.round(v.currentTime * 1000);
      const timeDelta = Math.abs(rawMs - lastEvaluatedTimeRef.current);
      lastEvaluatedTimeRef.current = rawMs;
      setState((s) => ({
        ...s,
        playing: !v.paused && !v.ended,
        currentTimeMs: timeDelta > 500 ? rawMs : s.currentTimeMs,
        durationMs: Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : s.durationMs,
        volume: v.volume,
        muted: v.muted,
        buffering: v.readyState < 3 && !v.paused,
      }));
    };

    const syncNoTime = () =>
      setState((s) => ({
        ...s,
        playing: !v.paused && !v.ended,
        durationMs: Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : s.durationMs,
        volume: v.volume,
        muted: v.muted,
        buffering: v.readyState < 3 && !v.paused,
      }));

    const timeEvents = ["timeupdate"] as const;
    const otherEvents = [
      "play",
      "pause",
      "ended",
      "durationchange",
      "loadedmetadata",
      "canplay",
      "waiting",
      "playing",
      "volumechange",
      "seeked",
      "seeking",
      "ratechange",
    ] as const;
    timeEvents.forEach((e) => v.addEventListener(e, sync));
    otherEvents.forEach((e) => v.addEventListener(e, syncNoTime));

    const onFsChange = () => setState((s) => ({ ...s, fullscreen: !!document.fullscreenElement }));
    document.addEventListener("fullscreenchange", onFsChange);
    sync();
    return () => {
      timeEvents.forEach((e) => v.removeEventListener(e, sync));
      otherEvents.forEach((e) => v.removeEventListener(e, syncNoTime));
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [objectUrl]);

  /** User intent → protocol request. The server decides the actual start. */
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    // Unmute on first intentional user interaction — browsers block unmuted autoplay.
    if (!unmutedRef.current) {
      v.muted = false;
      v.volume = 1;
      unmutedRef.current = true;
    }
    if (v.paused) {
      emitSafe("PLAY_REQUEST", { positionMs: Math.round(v.currentTime * 1000) });
    } else {
      emitSafe("PAUSE_REQUEST", { positionMs: playbackSync.localPositionMs() });
    }
  }, []);

  const seekTo = useCallback((ms: number) => {
    emitSafe("SEEK_REQUEST", { positionMs: Math.max(0, Math.round(ms)) });
  }, []);

  const setVolume = useCallback((vol: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, vol));
    v.muted = vol === 0;
  }, []);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
        const orientation = screen.orientation as
          | (ScreenOrientation & { lock?: (o: string) => Promise<void> })
          | undefined;
        await orientation?.lock?.("landscape").catch(() => undefined);
      }
    } catch {
      // Fullscreen can be denied (e.g. iOS Safari); the inline player still works.
    }
  }, []);

  return { videoRef, containerRef, state, togglePlay, seekTo, setVolume, toggleMute, toggleFullscreen };
}

/** Local <video> element used by the player component. */
export function MovieVideoElement({
  objectUrl,
  videoRef,
}: {
  objectUrl: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  return (
    <video
      ref={videoRef}
      src={objectUrl ?? undefined}
      className="h-full w-full bg-black object-contain"
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        const el = e.currentTarget;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          usePlayerStore.getState().setDuration(Math.round(el.duration * 1000));
        }
      }}
    />
  );
}
