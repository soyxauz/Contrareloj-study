import React from 'react';
import { useTheme } from '../../services/themeService';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  count?: number;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'sm',
  fullWidth = false,
  className = '',
}: SegmentedControlProps<T>) {
  const { theme } = useTheme();
  const count = Math.max(1, options.length);
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );

  const trackStyles =
    theme === 'dark'
      ? 'bg-[#160f15] border-white/[0.09] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]'
      : theme === 'kitty'
      ? 'bg-pink-500/[0.08] border-pink-200/90 shadow-[inset_0_1px_2px_rgba(236,72,153,0.08)]'
      : 'bg-[#f3ece8] border-[#eae3df] shadow-[inset_0_1px_2px_rgba(24,18,21,0.05)]';

  const thumbStyles =
    theme === 'dark'
      ? 'bg-[#2b1f29] border-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_1px_3px_rgba(0,0,0,0.45)]'
      : theme === 'kitty'
      ? 'bg-white border-pink-200/90 shadow-[0_1px_4px_rgba(236,72,153,0.16),inset_0_1px_0_rgba(255,255,255,1)]'
      : 'bg-white border-[#eae3df] shadow-[0_1px_3px_rgba(24,18,21,0.08),inset_0_1px_0_rgba(255,255,255,1)]';

  const activeTextStyles =
    theme === 'dark'
      ? 'text-[#f6f2f4]'
      : theme === 'kitty'
      ? 'text-pink-700'
      : 'text-[#181215]';

  const inactiveTextStyles =
    theme === 'dark'
      ? 'text-[#a89ca4] hover:text-[#f6f2f4]'
      : theme === 'kitty'
      ? 'text-pink-700/65 hover:text-pink-950'
      : 'text-[#64595e] hover:text-[#181215]';

  const gridColsClass =
    count === 2 ? 'grid-cols-2' : count === 3 ? 'grid-cols-3' : count === 4 ? 'grid-cols-4' : 'grid-flow-col auto-cols-fr';

  const padClass = size === 'md' ? 'px-3.5 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-[13px]' : 'px-3 sm:px-3.5 py-1.5 text-xs';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative ${fullWidth ? 'grid w-full' : 'inline-grid'} ${gridColsClass} items-center p-[3px] rounded-full border shrink-0 select-none transition-[background-color,border-color,box-shadow] duration-[200ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${trackStyles} ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute top-[3px] bottom-[3px] left-[3px] rounded-full border pointer-events-none transform-gpu transition-[transform,background-color,border-color,box-shadow] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${thumbStyles}`}
        style={{
          width: `calc((100% - 6px) / ${count})`,
          transform: `translateX(${activeIndex * 100}%)`,
        }}
      />

      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            title={option.title}
            onClick={() => onChange(option.value)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full font-semibold tracking-[-0.01em] whitespace-nowrap cursor-pointer select-none transform-gpu transition-[color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e11d48]/50 ${padClass} ${
              isActive ? activeTextStyles : inactiveTextStyles
            }`}
          >
            {option.icon && <span className="shrink-0 flex items-center">{option.icon}</span>}
            <span className="truncate">{option.label}</span>
            {typeof option.count === 'number' && (
              <span
                className={`text-[11px] font-medium tabular-nums shrink-0 ${
                  isActive
                    ? theme === 'dark'
                      ? 'text-[#f6f2f4]/75'
                      : theme === 'kitty'
                      ? 'text-pink-600/80'
                      : 'text-[#64595e]'
                    : theme === 'dark'
                    ? 'text-[#a89ca4]/75'
                    : theme === 'kitty'
                    ? 'text-pink-700/55'
                    : 'text-[#64595e]/75'
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
