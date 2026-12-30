import type { DocumentAsset, StudyKit } from '../types';

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|x-icon);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_SVG_DATA_REGEX = /^data:image\/svg\+xml[;,]/i;

/**
 * Escapa caracteres HTML peligrosos para evitar inyección XSS al renderizar texto en nodos HTML.
 */
export function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Valida que una URL externa utilice estrictamente http: o https:.
 */
export function safeExternalHref(raw: unknown, fallback?: string): string | undefined {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.toString();
        }
      } catch {
        // URL inválida o relativa malformada
      }
    }
  }
  return fallback;
}

/**
 * Valida orígenes seguros para etiquetas <img> (https/http, blob, o data:image seguro sin SVG ejecutable).
 */
export function safeImageSrc(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith('blob:')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'blob:') return trimmed;
    } catch {
      return undefined;
    }
  }

  if (SAFE_DATA_IMAGE_REGEX.test(trimmed)) {
    return trimmed;
  }

  if (SAFE_SVG_DATA_REGEX.test(trimmed)) {
    try {
      let decoded = '';
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx === -1) return undefined;
      const meta = trimmed.slice(0, commaIdx).toLowerCase();
      const payload = trimmed.slice(commaIdx + 1);
      if (meta.includes(';base64')) {
        const cleanB64 = payload.replace(/\s+/g, '');
        if (typeof atob === 'function') {
          const bin = atob(cleanB64);
          const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
          decoded = new TextDecoder('utf-8').decode(bytes);
        } else if (typeof Buffer !== 'undefined') {
          decoded = Buffer.from(cleanB64, 'base64').toString('utf8');
        } else {
          return undefined;
        }
      } else {
        decoded = decodeURIComponent(payload);
      }
      if (/<script\b|<foreignObject\b|<iframe\b|<object\b|<embed\b|\bon[a-z]+\s*=|javascript:|xlink:href\s*=\s*["']?\s*javascript:/i.test(decoded)) {
        return undefined;
      }
      return trimmed;
    } catch {
      return undefined;
    }
  }

  if (trimmed.startsWith('/')) {
    if (!trimmed.startsWith('//') && !/[\r\n]/.test(trimmed)) {
      return trimmed;
    }
    return undefined;
  }

  return safeExternalHref(trimmed);
}

/**
 * Comprueba de forma estricta si una URL apunta a localhost o 127.0.0.1 mediante parser URL (sin .includes).
 */
export function isLocalHostUrl(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/**
 * Comprueba si una URL pública es segura para lectura remota (solo http/https público, sin IPs privadas ni credenciales).
 */
export function isSafePublicFetchUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\.\d+\.\d+\.\d+$/.test(host) ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host) ||
      /^169\.254\.\d+\.\d+$/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Clona un elemento SVG eliminando scripts, foreignObject, manejadores on* y enlaces javascript/data antes de serializar.
 */
export function serializeSafeSvgElement(svgEl: SVGElement): string {
  const clone = svgEl.cloneNode(true) as SVGElement;
  const dangerous = clone.querySelectorAll('script, foreignObject');
  dangerous.forEach(node => node.remove());

  const walker = [clone, ...Array.from(clone.querySelectorAll('*'))];
  for (const el of walker) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'xlink:href' || name === 'src') && !val.startsWith('#')) {
        if (!safeImageSrc(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }
  return new XMLSerializer().serializeToString(clone);
}

/**
 * Elimina claves peligrosas contra prototype pollution en objetos JSON externos.
 */
export function stripPrototypePollution<T>(input: T, depth = 0): T {
  if (depth > 12 || input === null || typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map(item => stripPrototypePollution(item, depth + 1)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_PROTO_KEYS.has(k)) continue;
    clean[k] = stripPrototypePollution(v, depth + 1);
  }
  return clean as T;
}

/**
 * Valida y sanea un StudyKit importado desde enlace compartido o Google Drive antes de persistirlo.
 */
export function sanitizeImportedKit(
  raw: unknown,
  options?: { allowMetadataOnlyAssets?: boolean }
): StudyKit {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Formato de kit compartido no válido.');
  }
  const allowMetadataOnly = options?.allowMetadataOnlyAssets === true;
  const cleanObj = stripPrototypePollution(raw as Record<string, any>);
  const title = typeof cleanObj.title === 'string' ? cleanObj.title.trim().slice(0, 240) : '';
  if (!title) {
    throw new Error('El kit compartido no contiene un título válido.');
  }

  const cleanAssets: DocumentAsset[] = Array.isArray(cleanObj.assets)
    ? cleanObj.assets
        .filter((a: any) => a && typeof a === 'object')
        .map((a: any, idx: number): DocumentAsset | null => {
          const safeUrl = safeImageSrc(a.dataUrl);
          const hasId = typeof a.id === 'string' && a.id.trim().length > 0;
          if (!safeUrl && !a.driveFileId && !(allowMetadataOnly && hasId)) return null;
          return {
            ...a,
            id: hasId ? a.id.slice(0, 120) : `asset-imp-${idx}`,
            type: a.type === 'table' || a.type === 'diagram' ? a.type : 'image',
            ...(safeUrl ? { dataUrl: safeUrl } : { dataUrl: undefined }),
            caption: typeof a.caption === 'string' ? a.caption.slice(0, 500) : '',
            contextNearby: typeof a.contextNearby === 'string' ? a.contextNearby.slice(0, 800) : '',
          };
        })
        .filter((a: DocumentAsset | null): a is DocumentAsset => Boolean(a))
    : [];

  const cleanSectionTitles =
    cleanObj.sectionTitles && typeof cleanObj.sectionTitles === 'object' && !Array.isArray(cleanObj.sectionTitles)
      ? Object.fromEntries(
          Object.entries(cleanObj.sectionTitles)
            .filter(([k, v]) => /^\d+$/.test(k) && typeof v === 'string')
            .map(([k, v]) => [Number(k), String(v).slice(0, 160)])
        )
      : undefined;

  return {
    ...(cleanObj as StudyKit),
    id: typeof cleanObj.id === 'string' && cleanObj.id.trim() ? cleanObj.id.slice(0, 120) : `kit-imp-${Date.now()}`,
    title,
    description: typeof cleanObj.description === 'string' ? cleanObj.description.slice(0, 2000) : '',
    category: typeof cleanObj.category === 'string' ? cleanObj.category.slice(0, 120) : 'General',
    icon: typeof cleanObj.icon === 'string' ? cleanObj.icon.slice(0, 16) : '📘',
    color: typeof cleanObj.color === 'string' ? cleanObj.color.slice(0, 64) : 'violet',
    flashcards: Array.isArray(cleanObj.flashcards) ? cleanObj.flashcards : [],
    chunks: Array.isArray(cleanObj.chunks) ? cleanObj.chunks : [],
    sourceMaterials: Array.isArray(cleanObj.sourceMaterials) ? cleanObj.sourceMaterials : undefined,
    ...(typeof cleanObj.sourceLanguage === 'string' ? { sourceLanguage: cleanObj.sourceLanguage.slice(0, 32) } : {}),
    ...(cleanSectionTitles ? { sectionTitles: cleanSectionTitles } : {}),
    questions: Array.isArray(cleanObj.questions)
      ? cleanObj.questions.map((q: any) => {
          if (!q || typeof q !== 'object') return q;
          if (q.googleOverview && typeof q.googleOverview === 'object') {
            return {
              ...q,
              googleOverview: {
                ...q.googleOverview,
                imageUrl: safeImageSrc(q.googleOverview.imageUrl),
                searchUrl: safeExternalHref(q.googleOverview.searchUrl),
                wikipediaUrl: safeExternalHref(q.googleOverview.wikipediaUrl),
              },
            };
          }
          return q;
        })
      : [],
    assets: cleanAssets,
    studyGuideMarkdown: typeof cleanObj.studyGuideMarkdown === 'string' ? cleanObj.studyGuideMarkdown : '',
  };
}
