'use client';

import { useEffect, useRef, useCallback } from 'react';
import { useVoiceStore } from '@/store/voiceStore';
import { emitSafe } from '@/services/socket';
import { setVoiceSignalHandler } from '@/hooks/useSocket';
import type { MicMode } from '@/store/voiceStore';

const STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export function useVoiceChat() {
  const { micMode, setMicMode, setMicActive, setSpeaking, setConnected, setError } = useVoiceStore();
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const analyserRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode; source: MediaStreamAudioSourceNode } | null>(null);
  const speakingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micModeRef = useRef<MicMode>(micMode);
  micModeRef.current = micMode;

  // ICE candidates that arrived before remoteDescription was set get queued here.
  const iceCandidateQueue = useRef<RTCIceCandidateInit[]>([]);

  const getOrCreatePc = useCallback(() => {
    if (pcRef.current && pcRef.current.signalingState !== 'closed') return pcRef.current;
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });
    iceCandidateQueue.current = [];
    pcRef.current = pc;

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        emitSafe('VOICE_SIGNAL', { type: 'ice', data: JSON.stringify(evt.candidate) });
      }
    };

    pc.onconnectionstatechange = () => {
      setConnected(pc.connectionState === 'connected');
    };

    pc.ontrack = (evt) => {
      if (!remoteAudioRef.current) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.style.display = 'none';
        document.body.appendChild(audio);
        remoteAudioRef.current = audio;
      }
      remoteAudioRef.current.srcObject = evt.streams[0];

      // Analyser for isSpeaking
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(evt.streams[0]);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        analyserRef.current = { ctx, analyser, source };
        if (speakingIntervalRef.current) clearInterval(speakingIntervalRef.current);
        const data = new Uint8Array(analyser.frequencyBinCount);
        speakingIntervalRef.current = setInterval(() => {
          analyser.getByteFrequencyData(data);
          const avg = data.reduce((a, b) => a + b, 0) / data.length;
          setSpeaking(avg > 10);
        }, 100);
      } catch {
        // AudioContext not available, ignore
      }
    };

    return pc;
  }, [setConnected, setSpeaking]);

  const startMic = useCallback(async () => {
    try {
      if (!localStreamRef.current) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localStreamRef.current = stream;
      }
      const pc = getOrCreatePc();
      const existingSenders = pc.getSenders();
      const track = localStreamRef.current.getAudioTracks()[0];
      if (track && !existingSenders.find((s) => s.track?.id === track.id)) {
        pc.addTrack(track, localStreamRef.current);
      }
      if (track) {
        track.enabled = micModeRef.current !== 'ptt'; // ptt starts muted until key held
        setMicActive(micModeRef.current !== 'ptt');
      }
      // Initiate offer if not already negotiating
      if (pc.signalingState === 'stable' && pc.getSenders().length > 0) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        emitSafe('VOICE_SIGNAL', { type: 'offer', data: JSON.stringify(offer) });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mic access denied');
    }
  }, [getOrCreatePc, setMicActive, setError]);

  const stopMic = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      const senders = pcRef.current.getSenders();
      senders.forEach((s) => {
        try { pcRef.current?.removeTrack(s); } catch { /* ignore */ }
      });
    }
    setMicActive(false);
  }, [setMicActive]);

  // Handle incoming voice signals
  useEffect(() => {
    const handler = async (payload: { type: 'offer' | 'answer' | 'ice'; data: string; fromUserId: string }) => {
      try {
        const pc = getOrCreatePc();
        if (payload.type === 'offer') {
          const offer = JSON.parse(payload.data) as RTCSessionDescriptionInit;
          await pc.setRemoteDescription(new RTCSessionDescription(offer));
          // Drain any ICE candidates that arrived before the offer was processed
          while (iceCandidateQueue.current.length > 0) {
            const queued = iceCandidateQueue.current.shift()!;
            await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          emitSafe('VOICE_SIGNAL', { type: 'answer', data: JSON.stringify(answer) });
        } else if (payload.type === 'answer') {
          const answer = JSON.parse(payload.data) as RTCSessionDescriptionInit;
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(answer));
            // Drain queued ICE candidates now that remote description is set
            while (iceCandidateQueue.current.length > 0) {
              const queued = iceCandidateQueue.current.shift()!;
              await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => {});
            }
          }
        } else if (payload.type === 'ice') {
          const candidate = JSON.parse(payload.data) as RTCIceCandidateInit;
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
            // Drain any queued candidates now that remote description is set
            while (iceCandidateQueue.current.length > 0) {
              const queued = iceCandidateQueue.current.shift()!;
              await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => {});
            }
          } else {
            // Queue it — remote description not set yet (common on Mac/slower connections)
            iceCandidateQueue.current.push(candidate);
          }
        }
      } catch {
        // Signaling error, ignore individual errors
      }
    };
    setVoiceSignalHandler(handler);
    return () => { setVoiceSignalHandler(null); };
  }, [getOrCreatePc]);

  // React to micMode changes
  useEffect(() => {
    if (micMode === 'off') {
      stopMic();
    } else {
      void startMic();
    }
  }, [micMode, startMic, stopMic]);

  // Push-to-talk Space key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (micModeRef.current !== 'ptt') return;
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      e.preventDefault();
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) {
        track.enabled = true;
        setMicActive(true);
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (micModeRef.current !== 'ptt') return;
      if (e.code !== 'Space') return;
      const track = localStreamRef.current?.getAudioTracks()[0];
      if (track) {
        track.enabled = false;
        setMicActive(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('keyup', handleKeyUp);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('keyup', handleKeyUp);
    };
  }, [setMicActive]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopMic();
      if (speakingIntervalRef.current) clearInterval(speakingIntervalRef.current);
      if (analyserRef.current) {
        try { analyserRef.current.ctx.close(); } catch { /* ignore */ }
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
  }, [stopMic]);

  return {
    micMode,
    setMicMode,
  };
}

export type { MicMode };
