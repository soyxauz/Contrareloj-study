import React, { useState } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, GripVertical, ListOrdered, XCircle } from 'lucide-react';
import { useTheme } from '../../services/themeService';
import { FormattedText } from '../FormattedText';

export interface OrderingRendererProps {
  orderingItems: string[];
  orderingOrder: number[];
  orderingHint?: string;
  isAnswered: boolean;
  onReorder: (newOrder: number[]) => void;
  onCheckOrdering: () => void;
}

export const OrderingRenderer: React.FC<OrderingRendererProps> = ({
  orderingItems,
  orderingOrder,
  orderingHint,
  isAnswered,
  onReorder,
  onCheckOrdering,
}) => {
  const { theme } = useTheme();
  const [draggedPos, setDraggedPos] = useState<number | null>(null);
  const [dragOverPos, setDragOverPos] = useState<number | null>(null);

  const safeOrder =
    orderingOrder.length === orderingItems.length
      ? orderingOrder
      : orderingItems.map((_, idx) => idx);

  const moveItem = (fromPos: number, toPos: number) => {
    if (isAnswered || fromPos === toPos) return;
    if (fromPos < 0 || toPos < 0 || fromPos >= safeOrder.length || toPos >= safeOrder.length) return;
    const next = [...safeOrder];
    const [moved] = next.splice(fromPos, 1);
    next.splice(toPos, 0, moved);
    onReorder(next);
  };

  const correctPositionsCount = safeOrder.reduce(
    (acc, itemIdx, pos) => (itemIdx === pos ? acc + 1 : acc),
    0
  );
  const hasAnyMisplaced = isAnswered && correctPositionsCount < orderingItems.length;

  return (
    <div className="space-y-3 mb-4 sm:mb-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListOrdered
            className={`w-4 h-4 shrink-0 ${
              theme === 'kitty'
                ? 'text-pink-600'
                : theme === 'light'
                ? 'text-[#64595e]'
                : 'text-[#a89ca4]'
            }`}
          />
          <p
            className={`text-xs font-medium ${
              theme === 'kitty'
                ? 'text-pink-800'
                : theme === 'light'
                ? 'text-slate-600'
                : 'text-slate-400'
            }`}
          >
            Ordena los pasos de principio a fin (arrastra o usa las flechas):
          </p>
        </div>
        {orderingHint && (
          <span
            className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${
              theme === 'kitty'
                ? 'bg-pink-100/80 border-pink-200 text-pink-700'
                : theme === 'light'
                ? 'bg-[#f3ece8] border-[#eae3df] text-[#64595e]'
                : 'bg-white/[0.06] border-white/[0.10] text-[#a89ca4]'
            }`}
          >
            Criterio: <FormattedText text={orderingHint} inlineOnly={true} />
          </span>
        )}
      </div>

      <div className="space-y-2">
        {safeOrder.map((canonicalIdx, pos) => {
          const text = orderingItems[canonicalIdx] || '';
          const isPositionCorrect = canonicalIdx === pos;
          const isBeingDragged = draggedPos === pos;
          const isDropTarget = dragOverPos === pos && draggedPos !== null && draggedPos !== pos;

          let cardClass =
            theme === 'kitty'
              ? 'bg-white/95 border-pink-200/90 text-pink-950 hover:border-pink-400 shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(236,72,153,0.08)]'
              : theme === 'light'
              ? 'bg-white border-[#ddd0ca] text-[#181215] hover:border-[#be123c]/50 shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05)]'
              : 'bg-[#1f171e] border-[rgba(255,228,234,0.16)] text-[#f6f2f4] hover:border-[#fb7185]/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_2px_0_rgba(0,0,0,0.45)]';

          if (isAnswered) {
            if (isPositionCorrect) {
              cardClass =
                theme === 'kitty'
                  ? 'bg-emerald-50/90 border-emerald-400 text-emerald-950'
                  : theme === 'light'
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                  : 'bg-emerald-950/35 border-emerald-500/60 text-emerald-100';
            } else {
              cardClass =
                theme === 'kitty'
                  ? 'bg-rose-50/90 border-rose-300 text-rose-950'
                  : theme === 'light'
                  ? 'bg-rose-50 border-rose-300 text-rose-950'
                  : 'bg-rose-950/35 border-rose-500/60 text-rose-100';
            }
          } else if (isDropTarget) {
            cardClass =
              theme === 'kitty'
                ? 'bg-pink-50 border-pink-500 ring-2 ring-pink-300/60 text-pink-950'
                : theme === 'light'
                ? 'bg-indigo-50 border-indigo-500 ring-2 ring-indigo-300/60 text-slate-950'
                : 'bg-[#3b0b1e]/85 border-rose-400 ring-2 ring-rose-500/35 text-white';
          }

          return (
            <div
              key={`${canonicalIdx}-${pos}`}
              draggable={!isAnswered}
              onDragStart={e => {
                if (isAnswered) return;
                setDraggedPos(pos);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(pos));
              }}
              onDragOver={e => {
                if (isAnswered) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverPos !== pos) setDragOverPos(pos);
              }}
              onDragLeave={() => {
                if (dragOverPos === pos) setDragOverPos(null);
              }}
              onDrop={e => {
                if (isAnswered) return;
                e.preventDefault();
                const source = draggedPos ?? Number(e.dataTransfer.getData('text/plain'));
                setDraggedPos(null);
                setDragOverPos(null);
                if (Number.isInteger(source)) {
                  moveItem(source, pos);
                }
              }}
              onDragEnd={() => {
                setDraggedPos(null);
                setDragOverPos(null);
              }}
              className={`group flex items-center gap-2.5 sm:gap-3 px-3.5 py-3 rounded-xl border transition-[transform,border-color,background-color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                !isAnswered ? 'cursor-grab active:cursor-grabbing active:scale-[0.99]' : ''
              } ${isBeingDragged ? 'opacity-50 scale-[0.985]' : ''} ${cardClass}`}
            >
              {!isAnswered && (
                <GripVertical
                  className={`w-4 h-4 shrink-0 ${
                    theme === 'kitty'
                      ? 'text-pink-400'
                      : theme === 'light'
                      ? 'text-slate-400'
                      : 'text-slate-500'
                  }`}
                />
              )}

              <span
                className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold tabular-nums shrink-0 border ${
                  isAnswered
                    ? isPositionCorrect
                      ? theme === 'dark'
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                        : 'bg-emerald-100 border-emerald-300 text-emerald-800'
                      : theme === 'dark'
                      ? 'bg-rose-500/20 border-rose-400/50 text-rose-300'
                      : 'bg-rose-100 border-rose-300 text-rose-800'
                    : theme === 'kitty'
                    ? 'bg-pink-100/80 border-pink-200 text-pink-700'
                    : theme === 'light'
                    ? 'bg-rose-50 border-rose-200/90 text-[#be123c]'
                    : 'bg-[#e11d48]/18 border-[#fb7185]/35 text-[#fda4af]'
                }`}
              >
                {pos + 1}
              </span>

              <span className="flex-1 text-xs sm:text-sm font-medium leading-snug">
                <FormattedText text={text} inlineOnly={true} />
              </span>

              {isAnswered ? (
                <div className="flex items-center gap-1.5 shrink-0">
                  {!isPositionCorrect && (
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums border ${
                        theme === 'dark'
                          ? 'bg-white/[0.06] border-white/10 text-slate-300'
                          : 'bg-white border-slate-200 text-slate-700'
                      }`}
                    >
                      Debe ir #{canonicalIdx + 1}
                    </span>
                  )}
                  {isPositionCorrect ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500" />
                  )}
                </div>
              ) : (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Subir paso ${pos + 1}`}
                    disabled={pos === 0}
                    onClick={() => moveItem(pos, pos - 1)}
                    className={`p-1.5 rounded-lg border disabled:opacity-25 transition-[transform,background-color,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.94] cursor-pointer disabled:cursor-default ${
                      theme === 'kitty'
                        ? 'border-pink-200 bg-pink-50/70 hover:bg-pink-100 text-pink-700'
                        : theme === 'light'
                        ? 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.1] text-slate-300'
                    }`}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Bajar paso ${pos + 1}`}
                    disabled={pos === safeOrder.length - 1}
                    onClick={() => moveItem(pos, pos + 1)}
                    className={`p-1.5 rounded-lg border disabled:opacity-25 transition-[transform,background-color,opacity] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.94] cursor-pointer disabled:cursor-default ${
                      theme === 'kitty'
                        ? 'border-pink-200 bg-pink-50/70 hover:bg-pink-100 text-pink-700'
                        : theme === 'light'
                        ? 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.1] text-slate-300'
                    }`}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {hasAnyMisplaced && (
        <div
          className={`p-3.5 rounded-xl border text-xs space-y-1.5 animate-fadeIn ${
            theme === 'kitty'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : theme === 'light'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : 'bg-emerald-950/20 border-emerald-500/30 text-emerald-100'
          }`}
        >
          <span
            className={`text-[10px] font-bold uppercase tracking-wider block ${
              theme === 'dark' ? 'text-emerald-300' : 'text-emerald-700'
            }`}
          >
            Secuencia correcta ({correctPositionsCount}/{orderingItems.length} en su sitio):
          </span>
          <ol className="space-y-1 list-decimal list-inside tabular-nums">
            {orderingItems.map((item, idx) => (
              <li key={idx} className="leading-snug">
                <FormattedText text={item} inlineOnly={true} />
              </li>
            ))}
          </ol>
        </div>
      )}

      {!isAnswered && (
        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onCheckOrdering}
            className={`px-6 py-2.5 rounded-full font-semibold text-xs sm:text-sm transition-[transform,background-color,box-shadow] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
              theme === 'kitty'
                ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-[0_4px_14px_rgba(236,72,153,0.25)]'
                : theme === 'light'
                ? 'bg-[#181215] hover:bg-[#2b2026] text-white shadow-sm'
                : 'bg-[#f6f2f4] hover:bg-white text-[#150f15] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_4px_14px_rgba(0,0,0,0.35)]'
            }`}
          >
            Comprobar Orden
          </button>
        </div>
      )}
    </div>
  );
};
