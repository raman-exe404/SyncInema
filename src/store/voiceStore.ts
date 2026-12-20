import { create } from 'zustand';

export type MicMode = 'off' | 'on' | 'ptt';

interface VoiceStore {
  micMode: MicMode;
  isMicActive: boolean;
  isSpeaking: boolean;
  isConnected: boolean;
  error: string | null;
  setMicMode: (mode: MicMode) => void;
  setMicActive: (active: boolean) => void;
  setSpeaking: (speaking: boolean) => void;
  setConnected: (connected: boolean) => void;
  setError: (error: string | null) => void;
}

export const useVoiceStore = create<VoiceStore>((set) => ({
  micMode: 'off',
  isMicActive: false,
  isSpeaking: false,
  isConnected: false,
  error: null,
  setMicMode: (mode) => set({ micMode: mode }),
  setMicActive: (active) => set({ isMicActive: active }),
  setSpeaking: (speaking) => set({ isSpeaking: speaking }),
  setConnected: (connected) => set({ isConnected: connected }),
  setError: (error) => set({ error }),
}));
