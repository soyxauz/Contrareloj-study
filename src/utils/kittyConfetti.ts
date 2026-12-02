import confetti from 'canvas-confetti';
import { HELLO_KITTY_PNG_DATA_URL } from './kittyAsset';
import { getStoredTheme } from '../services/themeService';

let cachedKittyImage: HTMLImageElement | null = null;
let activeKittyCleanup: (() => void) | null = null;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getKittyImage(): Promise<HTMLImageElement> {
  if (cachedKittyImage && cachedKittyImage.complete) {
    return Promise.resolve(cachedKittyImage);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.src = HELLO_KITTY_PNG_DATA_URL;
    img.onload = () => {
      cachedKittyImage = img;
      resolve(img);
    };
    img.onerror = () => {
      resolve(img);
    };
  });
}

interface KittyParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  rotation: number;
  vRot: number;
  width: number;
  height: number;
  opacity: number;
  life: number;
  decay: number;
  color?: string;
  isSparkle?: boolean;
}

export function fireKittyConfetti(options?: {
  particleCount?: number;
  spread?: number;
  origin?: { x?: number; y?: number };
}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || prefersReducedMotion()) return;

  if (activeKittyCleanup) {
    activeKittyCleanup();
    activeKittyCleanup = null;
  }

  // Cap strict de partículas y duración (<700ms a dpr=1) para cero lag en equipos modestos
  const count = Math.min(options?.particleCount || 20, 22);
  const originX = (options?.origin?.x ?? 0.5) * window.innerWidth;
  const originY = (options?.origin?.y ?? 0.6) * window.innerHeight;

  getKittyImage().then((kittyImg) => {
    const canvas = document.createElement('canvas');
    canvas.style.position = 'fixed';
    canvas.style.inset = '0';
    canvas.style.width = '100vw';
    canvas.style.height = '100vh';
    canvas.style.zIndex = '99999';
    canvas.style.pointerEvents = 'none';
    document.body.appendChild(canvas);

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    canvas.width = vw;
    canvas.height = vh;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      return;
    }

    const particles: KittyParticle[] = [];
    const aspectRatio = kittyImg.width && kittyImg.height ? kittyImg.height / kittyImg.width : 0.64;

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI / 180) * (270 + (Math.random() - 0.5) * (options?.spread || 65));
      const velocity = Math.random() * 14 + 9;
      const baseWidth = Math.random() * 16 + 24;

      particles.push({
        x: originX + (Math.random() - 0.5) * 32,
        y: originY + (Math.random() - 0.5) * 16,
        vx: Math.cos(angle) * velocity + (Math.random() - 0.5) * 3,
        vy: Math.sin(angle) * velocity,
        gravity: 0.55,
        drag: 0.97,
        rotation: (Math.random() - 0.5) * 0.7,
        vRot: (Math.random() - 0.5) * 0.14,
        width: baseWidth,
        height: baseWidth * aspectRatio,
        opacity: 1,
        life: 1,
        decay: Math.random() * 0.014 + 0.022,
      });

      if (i % 3 === 0) {
        const starAngle = Math.random() * Math.PI * 2;
        const starVel = Math.random() * 11 + 5;
        particles.push({
          x: originX,
          y: originY,
          vx: Math.cos(starAngle) * starVel,
          vy: Math.sin(starAngle) * starVel - 4,
          gravity: 0.45,
          drag: 0.96,
          rotation: 0,
          vRot: 0,
          width: Math.random() * 6 + 4,
          height: Math.random() * 6 + 4,
          opacity: 1,
          life: 1,
          decay: Math.random() * 0.016 + 0.025,
          isSparkle: true,
          color: Math.random() > 0.5 ? '#f472b6' : '#ffffff',
        });
      }
    }

    let animId = 0;
    const cleanup = () => {
      if (animId) cancelAnimationFrame(animId);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      if (activeKittyCleanup === cleanup) activeKittyCleanup = null;
    };
    activeKittyCleanup = cleanup;

    const render = () => {
      ctx.clearRect(0, 0, vw, vh);

      let alive = 0;
      for (const p of particles) {
        if (p.life <= 0) continue;
        alive++;

        p.vy += p.gravity;
        p.vx *= p.drag;
        p.vy *= p.drag;
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.vRot;
        p.life -= p.decay;
        p.opacity = Math.max(0, Math.min(1, p.life * 2));

        ctx.save();
        ctx.globalAlpha = p.opacity;
        ctx.translate(p.x, p.y);
        if (p.rotation) ctx.rotate(p.rotation);

        if (p.isSparkle) {
          ctx.fillStyle = p.color || '#f472b6';
          ctx.beginPath();
          ctx.arc(0, 0, p.width / 2, 0, Math.PI * 2);
          ctx.fill();
        } else if (kittyImg.complete) {
          ctx.drawImage(kittyImg, -p.width / 2, -p.height / 2, p.width, p.height);
        }

        ctx.restore();
      }

      if (alive > 0) {
        animId = requestAnimationFrame(render);
      } else {
        cleanup();
      }
    };

    animId = requestAnimationFrame(render);
  });
}

export function triggerThemeAwareConfetti(options?: {
  particleCount?: number;
  spread?: number;
  origin?: { x?: number; y?: number };
}): void {
  if (prefersReducedMotion()) return;

  const lightweightCount = Math.min(options?.particleCount ?? 24, 24);
  const lightweightOptions = {
    spread: options?.spread ?? 60,
    origin: options?.origin ?? { y: 0.6 },
    particleCount: lightweightCount,
    ticks: 60,
    gravity: 1.25,
    decay: 0.9,
    disableForReducedMotion: true,
  };

  const currentTheme = getStoredTheme();
  if (currentTheme === 'kitty') {
    fireKittyConfetti(lightweightOptions);
  } else if (currentTheme === 'light') {
    confetti({
      colors: ['#e11d48', '#2563eb', '#059669', '#d97706', '#7c3aed'],
      ...lightweightOptions,
    });
  } else {
    confetti(lightweightOptions);
  }
}
