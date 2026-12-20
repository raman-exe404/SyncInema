'use client';

import { Mic, MicOff, Keyboard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { MicMode } from '@/store/voiceStore';

interface MicButtonProps {
  micMode: MicMode;
  isMicActive: boolean;
  onModeChange: (mode: MicMode) => void;
  size?: 'sm' | 'default';
}

export function MicButton({ micMode, isMicActive, onModeChange, size = 'default' }: MicButtonProps) {
  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const btnSize = size === 'sm' ? 'h-7 w-7' : 'h-9 w-9';

  const icon = micMode === 'off' ? (
    <MicOff className={cn(iconSize, 'text-muted-foreground')} />
  ) : micMode === 'ptt' ? (
    <div className="relative">
      <Mic className={cn(iconSize, 'text-sky-400')} />
      <Keyboard className="absolute -bottom-1 -right-1 h-2.5 w-2.5 text-sky-300" />
    </div>
  ) : (
    <Mic className={cn(iconSize, 'text-green-400')} />
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            btnSize,
            'relative shrink-0',
            isMicActive && 'after:absolute after:inset-0 after:animate-ping after:rounded-full after:border after:border-green-400/60'
          )}
          aria-label="Voice chat options"
        >
          {icon}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem
          onClick={() => onModeChange('on')}
          className={cn(micMode === 'on' && 'bg-accent')}
        >
          <Mic className="mr-2 h-4 w-4 text-green-400" />
          Always On
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onModeChange('ptt')}
          className={cn(micMode === 'ptt' && 'bg-accent')}
        >
          <Keyboard className="mr-2 h-4 w-4 text-sky-400" />
          Push to Talk
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onModeChange('off')}
          className={cn(micMode === 'off' && 'bg-accent')}
        >
          <MicOff className="mr-2 h-4 w-4 text-muted-foreground" />
          Off
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
