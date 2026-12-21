# Energy Optimisation — Verification Note

Build result: **PASS** (`Compiled successfully in 5.7s`, all 4 pages generated). The post-build `cp -r` fails on Windows — pre-existing issue, ignored per instructions.

---

## Changes made in this pass (review findings from energy-opt-review.json)

### Finding 1 — FloatingMessageRow missing `isMine` in comparator (blocking)
**File:** `src/components/chat/FloatingChatPanel.tsx`  
**Change:** Added `&& prev.isMine === next.isMine` to the `FloatingMessageRow` memo comparator.  
**Before:** `(prev, next) => prev.m.id === next.m.id && prev.isLast === next.isLast`  
**After:** `(prev, next) => prev.m.id === next.m.id && prev.isLast === next.isLast && prev.isMine === next.isMine`

### Finding 2 — `playingChanged` sentinel always true on first STATE_REPORT (minor)
**File:** `mini-services/synccinema-server/src/sockets/socket.handlers.ts`, STATE_REPORT handler  
**Change:** Replaced `payload.playing !== (room.lastRelayPlaying ?? !payload.playing)` with `room.lastRelayPlaying === undefined || payload.playing !== room.lastRelayPlaying`.  
The old expression evaluated to `!payload.playing !== payload.playing` (always true) on the first report. The new expression explicitly handles the undefined case.

### Finding 3 — Double-filter on peerPosition is a maintenance hazard (minor)
**File:** `src/hooks/useSocket.ts`, `onPeerState` callback  
**Change:** Removed the `lastAppliedPeer` module-level object and the guard in `onPeerState`. The deduplication guard already lives exclusively in `roomStore.ts → setPeerPosition`. Removed the `lastAppliedPeer.positionMs = -1` reset from `handleRoomLoss` as well.

### Additional — `useShallow` on peerPosition in MoviePlayer
**File:** `src/components/player/MoviePlayer.tsx`  
**Change:** Added `import { useShallow } from "zustand/shallow"` and wrapped the `peerPosition` selector: `useRoomStore(useShallow((s) => s.peerPosition))`. This prevents re-renders when the store writes an object with identical field values.

---

## Previously implemented changes (all present in source before this pass)

| # | File | Change |
|---|------|--------|
| 1 | `src/hooks/usePlaybackSync.ts` | `DRIFT_LOOP_MS` = 5000; `%4` paused-tick guard; `visibilitychange` listener calling `stopLoops`/`startLoops`/`startClockSync` |
| 2 | `src/hooks/useMoviePlayer.tsx` | `lastReportedTimeRef`; `timeupdate` throttle (>500 ms); split `sync`/`syncNoTime` handlers |
| 3 | `src/components/room/SyncBadge.tsx` | Wrapped in `React.memo` |
| 4 | `src/components/chat/ChatPanel.tsx` | `MessageBubble` wrapped in `memo` with `prev.m.id === next.m.id && prev.isMine === next.isMine` comparator |
| 5 | `src/components/chat/FloatingChatPanel.tsx` | `FloatingMessageRow` extracted and memoized; no intervals present |
| 6 | `src/store/roomStore.ts` | `setPeerPosition` guards against no-op updates (>1000 ms OR playing changed) |
| 7 | `mini-services/synccinema-server/src/types/room.types.ts` | `lastRelayMs?: number` and `lastRelayPlaying?: boolean` added to `ServerRoom` |
| 8 | `mini-services/synccinema-server/src/sockets/socket.handlers.ts` | STATE_REPORT relay throttled to 2 s; `lastRelayMs`/`lastRelayPlaying` updated on relay |
| 9 | `src/hooks/useVoiceChat.ts` | `visibilitychange` handler suspends/resumes `AudioContext` and clears/restarts speaking interval |
| 10 | `src/components/player/MoviePlayer.tsx` | `transition-all` → `transition-[opacity,transform]` |
| 11 | `src/components/common/MovieFilePicker.tsx` | Both `transition-all` occurrences → `transition-[border-color,background-color]` |

---

Commit: `perf: maximum energy efficiency - visibility API, render throttling, state dedup`  
Branch: `main`, pushed to `origin`.
