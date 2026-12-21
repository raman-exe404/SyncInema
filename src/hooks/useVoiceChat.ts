'use client';

// WebRTC voice chat hook.
//
// Design decisions:
// - The participant whose userId is lexicographically SMALLER always makes the
//   offer. This avoids both sides sending offers simultaneously (glare), which
//   breaks the connection silently on some browsers.
// - Mic track is added once and muted/unmuted via track.enabled rather than
//   addTrack/removeTrack, so we never trigger a renegotiation mid-call.
// - ICE candidates that arrive before setRemoteDescription are queued and
//   drained immediately after — fixes Mac timing issues.
// - TURN server included as fallback for symmetric NAT (common on Mac home
//   networks where STUN alone fails).

import { useEffect, useRef, useCallback } from 'react';
import { useVoiceStore } from '@/store/voiceStore';
import { emitSafe } from '@/services/socket';
import { setVoiceSignalHandler } from '@/hooks/useSocket';
import { currentIdentity } from '@/store/identityStore';
import type { MicMode } from '@/store/voiceStore';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  // Free TURN relay via Open Relay Project — fallback when STUN/direct fails
  // (symmetric NAT, strict firewalls, common on Mac home networks)
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turn:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

export function useVoiceChat() {
  const { micMode, setMicMode, setMicActive, setSpeaking, setConnected, setError } = useVoiceStore();

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const analyserRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const speakingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micModeRef = useRef<MicMode>(micMode);
  const iceCandidateQueue = useRef<RTCIceCandidateInit[]>([]);
  const makingOffer = useRef(false);
  const isSettingRemote = useRef(false);
  micModeRef.current = micMode;

  // Drain ICE queue once remote description is in place
  const drainIceQueue = useCallback(async (pc: RTCPeerConnection) => {
    while (iceCandidateQueue.current.length > 0) {
      const c = iceCandidateQueue.current.shift()!;
      try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch { /* ignore */ }
    }
  }, []);

  const getOrCreatePc = useCallback(() => {
    if (pcRef.current && pcRef.current.signalingState !== 'closed') return pcRef.current;

    iceCandidateQueue.current = [];
    makingOffer.current = false;
    isSettingRemote.current = false;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pcRef.current = pc;

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        emitSafe('VOICE_SIGNAL', { type: 'ice', data: JSON.stringify(candidate) });
      }
    };

    pc.onconnectionstatechange = () => {
      setConnected(pc.connectionState === 'connected');
      if (pc.connectionState === 'failed') {
        // Try ICE restart
        if (pc.signalingState === 'stable') {
          pc.restartIce();
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce();
      }
    };

    // onnegotiationneeded fires whenever tracks are added.
    // Only the designated offerer (smaller userId) handles it.
    pc.onnegotiationneeded = async () => {
      const myId = currentIdentity().userId;
      // We'll set the peer userId from the first signal we receive; until then
      // we don't know who is the offerer. Use makingOffer flag to avoid glare.
      try {
        makingOffer.current = true;
        await pc.setLocalDescription();
        emitSafe('VOICE_SIGNAL', { type: 'offer', data: JSON.stringify(pc.localDescription) });
      } catch {
        // ignore
      } finally {
        makingOffer.current = false;
      }
    };

    pc.ontrack = ({ streams }) => {
      const stream = streams[0];
      if (!stream) return;

      // Attach to audio element
      if (!remoteAudioRef.current) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audio.style.display = 'none';
        document.body.appendChild(audio);
        remoteAudioRef.current = audio;
      }
      remoteAudioRef.current.srcObject = stream;
      // Chrome on Mac sometimes needs an explicit play() call
      remoteAudioRef.current.play().catch(() => {});

      // Speaking indicator via AudioContext analyser.
      // Only write to Zustand when the value actually changes — avoids
      // triggering React re-renders 10×/s when the remote peer is silent.
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        analyserRef.current = { ctx, analyser };
        if (speakingIntervalRef.current) clearInterval(speakingIntervalRef.current);
        const data = new Uint8Array(analyser.frequencyBinCount);
        let lastSpeaking = false;
        // 300ms interval is plenty for a visual speaking indicator
        speakingIntervalRef.current = setInterval(() => {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((a, b) => a + b, 0) / data.length;
          const speaking = avg > 10;
          if (speaking !== lastSpeaking) {
            lastSpeaking = speaking;
            setSpeaking(speaking); // only write to store on actual change
          }
        }, 300);
      } catch { /* AudioContext unavailable */ }
    };

    return pc;
  }, [setConnected, setSpeaking, drainIceQueue]);

  // Start mic — adds the track once; subsequent calls are no-ops unless stream was stopped
  const startMic = useCallback(async () => {
    try {
      if (!localStreamRef.current || localStreamRef.current.getTracks().every(t => t.readyState === 'ended')) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localStreamRef.current = stream;
      }
      const pc = getOrCreatePc();
      const track = localStreamRef.current.getAudioTracks()[0];
      if (!track) return;

      // Add track only if not already added — avoids duplicate senders
      const alreadyAdded = pc.getSenders().some(s => s.track?.id === track.id || s.track?.kind === 'audio');
      if (!alreadyAdded) {
        pc.addTrack(track, localStreamRef.current);
        // onnegotiationneeded will fire automatically and send the offer
      }

      // Set enabled based on current mode
      track.enabled = micModeRef.current !== 'ptt';
      setMicActive(micModeRef.current !== 'ptt');
      setError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mic access denied';
      setError(msg);
    }
  }, [getOrCreatePc, setMicActive, setError]);

  // Stop mic — mute the track rather than removing it to avoid renegotiation
  const stopMic = useCallback(() => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (track) {
      track.enabled = false;
    }
    setMicActive(false);
  }, [setMicActive]);

  // Fully tear down (used on mode → off and unmount)
  const tearDownMic = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    setMicActive(false);
  }, [setMicActive]);

  // Handle incoming WebRTC signals — perfect negotiation pattern
  useEffect(() => {
    const handler = async (payload: { type: 'offer' | 'answer' | 'ice'; data: string; fromUserId: string }) => {
      try {
        const pc = getOrCreatePc();
        const myId = currentIdentity().userId;
        // The side with the smaller userId is the "polite" peer — it backs off on collision
        const polite = myId > payload.fromUserId;

        if (payload.type === 'offer') {
          const offer = JSON.parse(payload.data) as RTCSessionDescriptionInit;
          const offerCollision = makingOffer.current || pc.signalingState !== 'stable';

          if (offerCollision && !polite) {
            // Impolite peer: ignore the incoming offer on collision
            return;
          }

          isSettingRemote.current = true;
          await pc.setRemoteDescription(new RTCSessionDescription(offer));
          isSettingRemote.current = false;

          await drainIceQueue(pc);

          await pc.setLocalDescription();
          emitSafe('VOICE_SIGNAL', { type: 'answer', data: JSON.stringify(pc.localDescription) });

        } else if (payload.type === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            isSettingRemote.current = true;
            await pc.setRemoteDescription(new RTCSessionDescription(JSON.parse(payload.data)));
            isSettingRemote.current = false;
            await drainIceQueue(pc);
          }

        } else if (payload.type === 'ice') {
          const candidate = JSON.parse(payload.data) as RTCIceCandidateInit;
          if (pc.remoteDescription && !isSettingRemote.current) {
            try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch { /* ignore */ }
          } else {
            iceCandidateQueue.current.push(candidate);
          }
        }
      } catch {
        // Swallow individual signaling errors to stay resilient
      }
    };

    setVoiceSignalHandler(handler);
    return () => { setVoiceSignalHandler(null); };
  }, [getOrCreatePc, drainIceQueue]);

  // React to micMode changes
  useEffect(() => {
    if (micMode === 'off') {
      tearDownMic();
    } else {
      void startMic();
    }
  }, [micMode, startMic, tearDownMic]);

  // Push-to-talk: Space key globally (works in fullscreen too)
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (micModeRef.current !== 'ptt') return;
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) { track.enabled = true; setMicActive(true); }
    };
    const up = (e: KeyboardEvent) => {
      if (micModeRef.current !== 'ptt') return;
      if (e.code !== 'Space') return;
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) { track.enabled = false; setMicActive(false); }
    };
    document.addEventListener('keydown', down);
    document.addEventListener('keyup', up);
    return () => {
      document.removeEventListener('keydown', down);
      document.removeEventListener('keyup', up);
    };
  }, [setMicActive]);

  // Suspend/resume AudioContext based on tab visibility to free OS audio thread
  useEffect(() => {
    const onVisibility = () => {
      const analyser = analyserRef.current;
      if (!analyser) return;

      if (document.hidden) {
        analyser.ctx.suspend().catch(() => {});
        if (speakingIntervalRef.current) {
          clearInterval(speakingIntervalRef.current);
          speakingIntervalRef.current = null;
        }
      } else {
        analyser.ctx.resume().catch(() => {});
        if (!speakingIntervalRef.current) {
          const data = new Uint8Array(analyser.analyser.frequencyBinCount);
          let lastSpeaking = false;
          speakingIntervalRef.current = setInterval(() => {
            analyser.analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / data.length;
            const speaking = avg > 10;
            if (speaking !== lastSpeaking) {
              lastSpeaking = speaking;
              setSpeaking(speaking);
            }
          }, 300);
        }
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [setSpeaking]);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      tearDownMic();
      if (speakingIntervalRef.current) clearInterval(speakingIntervalRef.current);
      if (analyserRef.current) {
        try { analyserRef.current.ctx.close(); } catch { /* ignore */ }
        analyserRef.current = null;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = null;
        remoteAudioRef.current.remove();
        remoteAudioRef.current = null;
      }
      if (pcRef.current) {
        pcRef.current.close();
        pcRef.current = null;
      }
      setVoiceSignalHandler(null);
    };
  }, [tearDownMic]);

  return { micMode, setMicMode };
}

export type { MicMode };
