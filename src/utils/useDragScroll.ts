import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

interface DragState {
  active: boolean;
  startX: number;
  startScrollLeft: number;
  lastX: number;
  lastTime: number;
  velocityX: number;
  moved: boolean;
}

/**
 * Hook ligero a 120 FPS para deslizar contenedores horizontales haciendo clic y arrastrando con el ratón
 * sin interferir con el clic normal en botones hijos ni con el scroll táctil nativo.
 */
export function useDragScroll<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const suppressClickRef = useRef(false);
  const momentumRafRef = useRef<number | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const dragRef = useRef<DragState>({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    moved: false,
  });

  const stopMomentum = useCallback(() => {
    if (momentumRafRef.current !== null) {
      cancelAnimationFrame(momentumRafRef.current);
      momentumRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopMomentum();
      cleanupListenersRef.current?.();
    };
  }, [stopMomentum]);

  const onPointerDown = useCallback((e: React.PointerEvent<T>) => {
    // Mantener intacto el desplazamiento táctil nativo en móviles/tablets
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const el = ref.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return;

    stopMomentum();
    suppressClickRef.current = false;

    const now = performance.now();
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      lastX: e.clientX,
      lastTime: now,
      velocityX: 0,
      moved: false,
    };

    const handlePointerMove = (moveEvt: PointerEvent) => {
      const state = dragRef.current;
      const target = ref.current;
      if (!state.active || !target) return;

      const dxTotal = moveEvt.clientX - state.startX;
      if (!state.moved && Math.abs(dxTotal) > 4) {
        state.moved = true;
        suppressClickRef.current = true;
        setIsDragging(true);
        document.body.style.cursor = 'grabbing';
      }

      if (state.moved) {
        target.scrollLeft = state.startScrollLeft - dxTotal;
        const currNow = performance.now();
        const dt = Math.max(1, currNow - state.lastTime);
        state.velocityX = (moveEvt.clientX - state.lastX) / dt;
        state.lastX = moveEvt.clientX;
        state.lastTime = currNow;
      }
    };

    const handlePointerUp = () => {
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;

      const state = dragRef.current;
      state.active = false;
      document.body.style.cursor = '';

      if (state.moved) {
        setIsDragging(false);
        // Desaceleración suave tipo Apple/Linear tras soltar el arrastre
        let v = Math.max(-2.2, Math.min(2.2, state.velocityX));
        let prevTime = performance.now();

        const glide = (frameNow: number) => {
          const target = ref.current;
          if (!target) return;
          const dt = Math.min(32, frameNow - prevTime);
          prevTime = frameNow;
          target.scrollLeft -= v * dt;
          v *= Math.pow(0.92, dt / 16);
          if (Math.abs(v) > 0.04) {
            momentumRafRef.current = requestAnimationFrame(glide);
          } else {
            momentumRafRef.current = null;
          }
        };

        if (Math.abs(v) > 0.12) {
          momentumRafRef.current = requestAnimationFrame(glide);
        }

        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 40);
      } else {
        suppressClickRef.current = false;
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    cleanupListenersRef.current = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.cursor = '';
    };
  }, [stopMomentum]);

  const onClickCapture = useCallback((e: React.MouseEvent<T>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  const onDragStart = useCallback((e: React.DragEvent<T>) => {
    e.preventDefault();
  }, []);

  return {
    ref,
    isDragging,
    dragProps: {
      ref,
      onPointerDown,
      onClickCapture,
      onDragStart,
    },
  };
}
