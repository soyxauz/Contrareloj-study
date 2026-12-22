import React from 'react';
import { sanitizePodcastText } from '../../utils/podcastTextSanitizer';
import { useTheme } from '../../services/themeService';

export interface DialogueLine {
  speaker: string;
  time: string;
  text: string;
}

export interface PodcastTranscriptViewProps {
  dialogue: DialogueLine[];
  currentLineIndex: number;
  onSelectLine: (idx: number) => void;
  segmentTimes?: string[];
}

export const PodcastTranscriptView: React.FC<PodcastTranscriptViewProps> = ({
  dialogue,
  currentLineIndex,
  onSelectLine,
  segmentTimes,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isKitty = theme === 'kitty';

  const containerClass = isDark
    ? 'bg-[#0e0b16]/95 border-white/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)]'
    : 'thea-glass-card';

  const headerBorder = isDark
    ? 'border-white/[0.06]'
    : isKitty
    ? 'border-pink-200/70'
    : 'border-slate-200/80';

  const headingColor = isDark ? 'text-white' : isKitty ? 'text-pink-950' : 'text-zinc-950';
  const metaColor = isDark ? 'text-zinc-400' : isKitty ? 'text-pink-800/75' : 'text-slate-500';
  const speakerColor = isDark ? 'text-zinc-200' : isKitty ? 'text-pink-900' : 'text-zinc-900';
  const bodyColor = isDark ? 'text-zinc-300' : isKitty ? 'text-pink-950/90' : 'text-slate-700';

  return (
    <div className={`${containerClass} border rounded-2xl sm:rounded-3xl p-4 sm:p-8 space-y-3 sm:space-y-4`}>
      <div className={`flex items-center justify-between pb-3 sm:pb-4 border-b ${headerBorder}`}>
        <h3 className={`font-bold text-sm sm:text-base tracking-tight ${headingColor}`}>
          Transcripción Completa del Episodio
        </h3>
        <span className={`text-xs font-semibold tabular-nums ${metaColor}`}>
          {dialogue.length} intervenciones
        </span>
      </div>

      <div className="space-y-2.5 sm:space-y-3">
        {dialogue.map((item, idx) => {
          const isActive = currentLineIndex === idx;
          const itemClasses = isActive
            ? isDark
              ? 'border-white/30 bg-white/[0.07] shadow-sm'
              : isKitty
              ? 'border-pink-400 bg-pink-100/80 shadow-sm'
              : 'border-zinc-900/30 bg-white shadow-sm'
            : isDark
            ? 'border-white/[0.06] bg-white/[0.025] hover:bg-white/[0.05]'
            : isKitty
            ? 'border-pink-200/60 bg-pink-50/40 hover:bg-pink-50/85'
            : 'border-slate-200/80 bg-slate-50/70 hover:bg-white';

          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectLine(idx)}
              className={`w-full text-left p-3 sm:p-4 rounded-xl sm:rounded-2xl border transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 ${
                isKitty
                  ? 'focus-visible:ring-pink-500'
                  : isDark
                  ? 'focus-visible:ring-white/50'
                  : 'focus-visible:ring-zinc-900'
              } ${itemClasses}`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className={`font-bold text-xs ${speakerColor}`}>{item.speaker}</span>
                <span className={`text-[10px] sm:text-[11px] font-mono tabular-nums ${metaColor}`}>
                  {segmentTimes?.[idx] || item.time}
                </span>
              </div>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyColor}`}>
                {sanitizePodcastText(item.text)}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};
