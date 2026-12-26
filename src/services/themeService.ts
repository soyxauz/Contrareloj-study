import { useCallback, useSyncExternalStore } from 'react';
import { authService } from './authService';
import { googleDriveService } from './googleDriveService';
import { safeLocalStorageSetItem } from './storageService';
import { HELLO_KITTY_PNG_DATA_URL } from '../utils/kittyAsset';

export type ThemeMode = 'dark' | 'light' | 'kitty';

export const THEME_STORAGE_KEY = 'thea_theme_mode';
export const THEME_UPDATED_AT_KEY = 'thea_theme_mode_updated_at';

const DEFAULT_CLOCK_FAVICON_DATA_URL = 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%20fill%3D%22none%22%3E%3Cstyle%3E%20.ink%7Bstroke%3A%23181215%7D%20.accent%7Bstroke%3A%23e11d48%7D%20.dot%7Bfill%3A%23e11d48%7D%20%40media%20(prefers-color-scheme%3Adark)%7B%20.ink%7Bstroke%3A%23f6f2f4%7D%20.accent%7Bstroke%3A%23fb7185%7D%20.dot%7Bfill%3A%23fb7185%7D%20%7D%20%3C%2Fstyle%3E%3Cline%20x1%3D%2225%22%20y1%3D%226.5%22%20x2%3D%2239%22%20y2%3D%226.5%22%20class%3D%22accent%22%20stroke-width%3D%224.2%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2232%22%20y1%3D%226.5%22%20x2%3D%2232%22%20y2%3D%2214.5%22%20class%3D%22ink%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2247.2%22%20y1%3D%2215.8%22%20x2%3D%2252.2%22%20y2%3D%2220.8%22%20class%3D%22ink%22%20stroke-width%3D%223.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2236%22%20r%3D%2221%22%20class%3D%22ink%22%20stroke-width%3D%224.2%22%2F%3E%3Cpath%20d%3D%22M%2032%2015%20A%2021%2021%200%200%200%2011%2036%22%20class%3D%22accent%22%20stroke-width%3D%224.4%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2232%22%20y1%3D%2220.2%22%20x2%3D%2232%22%20y2%3D%2222.8%22%20class%3D%22ink%22%20stroke-width%3D%222.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2247.8%22%20y1%3D%2236%22%20x2%3D%2245.2%22%20y2%3D%2236%22%20class%3D%22ink%22%20stroke-width%3D%222.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2232%22%20y1%3D%2251.8%22%20x2%3D%2232%22%20y2%3D%2249.2%22%20class%3D%22ink%22%20stroke-width%3D%222.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2216.2%22%20y1%3D%2236%22%20x2%3D%2218.8%22%20y2%3D%2236%22%20class%3D%22ink%22%20stroke-width%3D%222.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2232%22%20y1%3D%2236%22%20x2%3D%2223.2%22%20y2%3D%2230.2%22%20class%3D%22ink%22%20stroke-width%3D%224.2%22%20stroke-linecap%3D%22round%22%2F%3E%3Cline%20x1%3D%2232%22%20y1%3D%2236%22%20x2%3D%2243.5%22%20y2%3D%2227.2%22%20class%3D%22ink%22%20stroke-width%3D%223.6%22%20stroke-linecap%3D%22round%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2236%22%20r%3D%223.4%22%20class%3D%22dot%22%2F%3E%3C%2Fsvg%3E';

// Store único en memoria: evita crear un MutationObserver por cada componente montado
const themeListeners = new Set<() => void>();
let sharedThemeListenerBound = false;

function notifyThemeListeners(): void {
  themeListeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

function bindSharedStorageListener(): void {
  if (sharedThemeListenerBound || typeof window === 'undefined') return;
  sharedThemeListenerBound = true;
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY && (e.newValue === 'dark' || e.newValue === 'light' || e.newValue === 'kitty')) {
      applyThemeToDom(e.newValue);
      notifyThemeListeners();
    }
  });
}

export function getStoredThemeUpdatedAt(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(THEME_UPDATED_AT_KEY);
    const parsed = raw ? Number.parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    if (typeof document !== 'undefined') {
      const domTheme = document.documentElement.getAttribute('data-theme') as ThemeMode;
      if (domTheme === 'light' || domTheme === 'kitty' || domTheme === 'dark') {
        return domTheme;
      }
    }
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'kitty' || saved === 'dark') {
      return saved;
    }
  } catch (e) {
    console.warn('[ThemeService] Error al leer el tema local:', e);
  }
  return 'dark';
}

export function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.getAttribute('data-theme') !== theme) {
    root.setAttribute('data-theme', theme);
  }
  if (!root.classList.contains(theme) || root.classList.contains(theme === 'dark' ? 'light' : 'dark')) {
    root.classList.remove('dark', 'light', 'kitty');
    root.classList.add(theme);
  }

  // Metatag theme-color para navegadores móviles y desktop (sin pisar document.title dinámico)
  let metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (!metaThemeColor) {
    metaThemeColor = document.createElement('meta');
    metaThemeColor.setAttribute('name', 'theme-color');
    document.head.appendChild(metaThemeColor);
  }
  if (theme === 'kitty') {
    metaThemeColor.setAttribute('content', '#fff0f5');
  } else if (theme === 'light') {
    metaThemeColor.setAttribute('content', '#fbf8f6');
  } else {
    metaThemeColor.setAttribute('content', '#0d090d');
  }

  // Metatags iOS PWA (título y estilo de barra de estado)
  const appleTitleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
  if (appleTitleMeta) {
    appleTitleMeta.setAttribute('content', theme === 'kitty' ? 'Kitty Study' : 'ContraReloj');
  }
  const appleStatusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (appleStatusMeta) {
    appleStatusMeta.setAttribute('content', theme === 'dark' ? 'black-translucent' : 'default');
  }

  // Favicon dinámico (solo rel="icon" / "shortcut icon", sin tocar apple-touch-icon)
  const iconLinks = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="shortcut icon"]');
  const targetFavicon = theme === 'kitty' ? HELLO_KITTY_PNG_DATA_URL : DEFAULT_CLOCK_FAVICON_DATA_URL;
  const targetType = theme === 'kitty' ? 'image/png' : 'image/svg+xml';

  if (iconLinks.length > 0) {
    iconLinks.forEach((link) => {
      if (link.href !== targetFavicon) {
        link.type = targetType;
        link.href = targetFavicon;
      }
    });
  } else {
    const link = document.createElement('link');
    link.rel = 'icon';
    link.type = targetType;
    link.href = targetFavicon;
    document.head.appendChild(link);
  }

  // Ícono PNG opaco 180x180 para pantalla de inicio de iPhone/iPad (dinámico según tema al instalar)
  const targetAppleTouchIcon = theme === 'kitty' ? '/apple-touch-icon-kitty.png?v=1' : '/apple-touch-icon.png?v=1';
  const appleTouchLinks = document.querySelectorAll<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (appleTouchLinks.length > 0) {
    appleTouchLinks.forEach((link) => {
      if (link.getAttribute('href') !== targetAppleTouchIcon) {
        link.setAttribute('href', targetAppleTouchIcon);
      }
    });
  } else {
    const appleLink = document.createElement('link');
    appleLink.rel = 'apple-touch-icon';
    appleLink.setAttribute('sizes', '180x180');
    appleLink.href = targetAppleTouchIcon;
    document.head.appendChild(appleLink);
  }
}

export function setStoredTheme(
  theme: ThemeMode,
  syncToDrive = true,
  updatedAtOverride?: number
): void {
  if (typeof window === 'undefined') return;
  try {
    safeLocalStorageSetItem(THEME_STORAGE_KEY, theme);
    if (syncToDrive) {
      safeLocalStorageSetItem(THEME_UPDATED_AT_KEY, String(Date.now()));
    } else if (typeof updatedAtOverride === 'number' && Number.isFinite(updatedAtOverride) && updatedAtOverride > 0) {
      safeLocalStorageSetItem(THEME_UPDATED_AT_KEY, String(Math.floor(updatedAtOverride)));
    }
  } catch (e) {
    console.warn('[ThemeService] Error al guardar el tema local:', e);
  }

  applyThemeToDom(theme);
  notifyThemeListeners();

  window.dispatchEvent(
    new CustomEvent('thea_theme_changed', {
      detail: { theme },
    })
  );

  if (syncToDrive) {
    try {
      const user = authService.getCurrentUser();
      if (user && user.id && (googleDriveService.isLinked() || googleDriveService.getValidAccessToken())) {
        googleDriveService.pushProgressToDrive(user.id).catch((err) => {
          console.warn('[ThemeService] Error sincronizando tema a Drive:', err);
        });
      }
    } catch (err) {
      console.warn('[ThemeService] Error al disparar guardado de tema en Drive:', err);
    }
  }
}

export function initTheme(): ThemeMode {
  bindSharedStorageListener();
  const theme = getStoredTheme();
  applyThemeToDom(theme);
  notifyThemeListeners();
  window.dispatchEvent(
    new CustomEvent('thea_theme_changed', {
      detail: { theme },
    })
  );
  return theme;
}

function subscribeTheme(listener: () => void): () => void {
  bindSharedStorageListener();
  themeListeners.add(listener);
  return () => {
    themeListeners.delete(listener);
  };
}

export function useTheme() {
  const theme = useSyncExternalStore(
    subscribeTheme,
    getStoredTheme,
    (): ThemeMode => 'dark'
  );

  const setTheme = useCallback((newTheme: ThemeMode) => {
    setStoredTheme(newTheme, true);
  }, []);

  return { theme, setTheme };
}
