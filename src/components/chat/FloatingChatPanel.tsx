'use client';

import { memo, useRef, useLayoutEffect, useState } from 'react';
import { Send, ChevronDown, ChevronUp, MessageSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MicButton } from '@/components/chat/MicButton';
import { useChatStore } from '@/store/chatStore';
import { useVoiceStore } from '@/store/voiceStore';
import { useChat } from '@/hooks/useChat';
import { useIdentityStore } from '@/store/identityStore';
import { cn } from '@/lib/utils';
import type { ChatMessageRecord } from '@/types/synccinema';

function formatWallTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const FloatingMessageRow = memo(function FloatingMessageRow({
  m,
  isMine,
  isLast,
  lastMsgRef,
}: {
  m: ChatMessageRecord;
  isMine: boolean;
  isLast: boolean;
  lastMsgRef: React.RefObject<HTMLDivElement | null>;
}) {
  if (m.messageType === 'SYSTEM') {
    return (
      <div ref={isLast ? lastMsgRef : undefined} className="text-center">
        <span className="text-[10px] text-white/40">{m.messageText}</span>
      </div>
    );
  }
  return (
    <div ref={isLast ? lastMsgRef : undefined} className={cn('flex flex-col gap-0.5', isMine ? 'items-end' : 'items-start')}>
      <div className="flex items-baseline gap-1.5 px-0.5">
        <span className="text-[10px] font-medium text-violet-300/80">{isMine ? 'You' : m.senderName}</span>
        <span className="text-[9px] text-white/30">{formatWallTime(m.createdAt)}</span>
      </div>
      <div className={cn(
        'max-w-[90%] rounded-xl px-2.5 py-1 text-[11px] leading-relaxed line-clamp-2',
        isMine ? 'bg-violet-600/70 text-white' : 'bg-white/10 text-white/90'
      )}>
        {m.messageText}
      </div>
    </div>
  );
}, (prev, next) => prev.m.id === next.m.id && prev.isLast === next.isLast && prev.isMine === next.isMine);

export function FloatingChatPanel() {
  const messages = useChatStore((s) => s.messages);
  const draft = useChatStore((s) => s.draft);
  const setDraft = useChatStore((s) => s.setDraft);
  const myUserId = useIdentityStore((s) => s.userId);
  const micMode = useVoiceStore((s) => s.micMode);
  const isMicActive = useVoiceStore((s) => s.isMicActive);
  const setMicMode = useVoiceStore((s) => s.setMicMode);
  const { sendText } = useChat();
  const listRef = useRef<HTMLDivElement>(null);
  const lastMsgRef = useRef<HTMLDivElement>(null);
  const [minimized, setMinimized] = useState(false);

  const lastEight = messages.slice(-8);

  useLayoutEffect(() => {
    lastMsgRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSend = () => {
    if (!draft.trim()) return;
    sendText(draft, false);
    setDraft('');
  };

  return (
    <div className="absolute bottom-4 right-4 z-50 w-72 select-none">
      <div className={cn(
        'flex flex-col rounded-xl border border-white/10 bg-black/60 backdrop-blur-sm shadow-xl',
        minimized ? 'h-auto' : 'h-64'
      )}>
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-3 py-2">
          <div className="flex items-center gap-1.5">
            <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs font-medium text-white/80">Chat</span>
          </div>
          <div className="flex items-center gap-1">
            <MicButton micMode={micMode} isMicActive={isMicActive} onModeChange={setMicMode} size="sm" />
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-white/60 hover:text-white"
              onClick={() => setMinimized((v) => !v)}
              aria-label={minimized ? 'Expand chat' : 'Minimize chat'}
            >
              {minimized ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>

        {!minimized && (
          <>
            {/* Messages */}
            <div ref={listRef} className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 py-2">
              {lastEight.length === 0 && (
                <p className="text-center text-[11px] text-white/40">No messages yet</p>
              )}
              {lastEight.map((m, i) => {
                const isMine = m.senderId === myUserId;
                const isLast = i === lastEight.length - 1;
                return (
                  <FloatingMessageRow
                    key={m.id}
                    m={m}
                    isMine={isMine}
                    isLast={isLast}
                    lastMsgRef={lastMsgRef}
                  />
                );
              })}
            </div>

            {/* Input */}
            <div className="flex shrink-0 items-center gap-1.5 border-t border-white/10 px-2 py-2">
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
                placeholder="Message…"
                className="h-7 flex-1 rounded-lg border-white/10 bg-white/10 text-[11px] text-white placeholder:text-white/40 focus-visible:ring-violet-500"
                aria-label="Chat message"
              />
              <Button
                size="icon"
                onClick={handleSend}
                disabled={!draft.trim()}
                className="h-7 w-7 shrink-0 rounded-lg bg-violet-600 hover:bg-violet-500"
                aria-label="Send message"
              >
                <Send className="h-3 w-3" />
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
