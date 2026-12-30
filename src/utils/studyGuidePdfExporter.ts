import type { DocumentAsset } from '../types';
import { escapeHtml, safeImageSrc } from './urlSafety';
import { cleanHeadingDisplayText } from './markdownHeadingSanitizer';
import { getAssetById, hydrateKitAssets } from '../services/storageService';

export interface BuildStudyGuidePrintHtmlOptions {
  title: string;
  category?: string;
  depthLabel?: string;
  bodyHtml: string;
  includeFigures?: boolean;
  assets?: DocumentAsset[];
  katexCss?: string;
  generatedAt?: Date;
}

export interface ExportStudyGuidePdfOptions {
  title: string;
  category?: string;
  depthLabel?: string;
  contentElement: HTMLElement;
  includeFigures?: boolean;
  assets?: DocumentAsset[];
}

export function buildPdfFilename(title: string): string {
  const cleaned = String(title || 'Estudio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 60);
  return `Guia_${cleaned || 'Estudio'}`;
}

export function collectKatexCssText(): string {
  if (typeof document === 'undefined' || !document.styleSheets) return '';
  const chunks: string[] = [];
  for (let i = 0; i < document.styleSheets.length; i++) {
    const sheet = document.styleSheets[i];
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (let j = 0; j < rules.length; j++) {
        const rule = rules[j];
        const css = rule.cssText || '';
        if (css.includes('.katex') || (rule instanceof CSSFontFaceRule && css.toLowerCase().includes('katex'))) {
          chunks.push(css);
        }
      }
    } catch {
      // Hojas cross-origin ignoradas de forma segura
    }
  }
  return chunks.join('\n');
}

/**
 * Clona y sanea el DOM renderizado de la guía de estudio para impresión PDF limpia:
 * - Preserva árboles `.katex`, tablas, listas, encabezados y bloques de texto.
 * - Elimina controles interactivos, tooltips, manejadores on* y URLs inseguras.
 * - Desenvuelve términos del glosario para conservar el texto sin subrayados de botón.
 */
export function sanitizeGuideDomForPrint(rootEl: HTMLElement): string {
  const clone = rootEl.cloneNode(true) as HTMLElement;

  // Eliminar elementos puramente de interfaz / no imprimibles
  clone.querySelectorAll('script, style, iframe, object, embed, [data-no-print], [role="tooltip"], .sr-only').forEach((node) => {
    node.remove();
  });

  // Desenvolver botones de términos de glosario (tienen texto útil) y eliminar botones de solo icono
  clone.querySelectorAll('button').forEach((btn) => {
    const text = (btn.textContent || '').trim();
    const isGlossaryLike =
      btn.hasAttribute('data-glossary-term') ||
      btn.hasAttribute('data-concept') ||
      btn.className.toString().includes('glossary') ||
      btn.className.toString().includes('dotted') ||
      btn.className.toString().includes('dashed');

    if (text && (isGlossaryLike || !btn.querySelector('svg'))) {
      const span = document.createElement('span');
      span.className = 'print-term';
      span.textContent = text;
      btn.replaceWith(span);
    } else if (!text) {
      btn.remove();
    } else {
      const span = document.createElement('span');
      span.textContent = text;
      btn.replaceWith(span);
    }
  });

  // Limpieza defensiva de hashes Markdown residuales (ej. "2.### ") en encabezados impresos
  clone.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((heading) => {
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) {
        textNodes.push(current as Text);
      }
      current = walker.nextNode();
    }
    for (const node of textNodes) {
      const val = node.nodeValue || '';
      if (/#{2,6}/.test(val)) {
        node.nodeValue = cleanHeadingDisplayText(val);
      }
    }
  });

  // Sanear atributos de seguridad en todos los nodos restantes
  const allNodes = clone.querySelectorAll('*');
  allNodes.forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'src' && el.tagName.toLowerCase() === 'img') {
        const safe = safeImageSrc(attr.value);
        if (safe) {
          el.setAttribute('src', safe);
        } else {
          el.remove();
          break;
        }
      }
      if (name === 'href') {
        const val = attr.value.trim().toLowerCase();
        if (val.startsWith('javascript:') || val.startsWith('data:')) {
          el.removeAttribute(attr.name);
        }
      }
      // Evitar desbordamientos ocultos y scrollbars al imprimir
      if (name === 'class') {
        const cleanedClass = attr.value
          .split(/\s+/)
          .filter((cls) => !cls.startsWith('overflow-x-') && cls !== 'overflow-hidden' && cls !== 'truncate' && cls !== 'line-clamp-2' && cls !== 'line-clamp-3')
          .join(' ');
        el.setAttribute('class', cleanedClass);
      }
    }
  });

  return clone.innerHTML;
}

/**
 * Genera el documento HTML A4 autónomo de alta nitidez vectorial para impresión / Guardar como PDF.
 */
export function buildStudyGuidePrintHtml(options: BuildStudyGuidePrintHtmlOptions): string {
  const safeTitle = escapeHtml(options.title || 'Guía de Estudio');
  const safeCategory = escapeHtml(options.category || 'General');
  const safeDepth = escapeHtml(options.depthLabel || 'Guía Adaptativa');
  const dateObj = options.generatedAt || new Date();
  const formattedDate = escapeHtml(
    dateObj.toLocaleDateString('es-ES', { day: '2-digit', month: 'long', year: 'numeric' })
  );
  const docTitle = escapeHtml(buildPdfFilename(options.title));
  const katexCss = options.katexCss || '';

  const validFigures = (options.includeFigures && Array.isArray(options.assets) ? options.assets : [])
    .map((asset, idx) => {
      const src = safeImageSrc(asset?.dataUrl);
      if (!src) return null;
      return {
        src,
        caption: escapeHtml(asset.caption || `Figura ${idx + 1}`),
        context: asset.contextNearby ? escapeHtml(asset.contextNearby.slice(0, 320)) : '',
        page: asset.pageOrSlide !== undefined ? escapeHtml(String(asset.pageOrSlide)) : '',
      };
    })
    .filter((item): item is { src: string; caption: string; context: string; page: string } => Boolean(item));

  const appendixHtml = validFigures.length > 0
    ? `
      <section class="appendix-section">
        <h2 class="appendix-title">Apéndice Visual: Figuras y Diagramas (${validFigures.length})</h2>
        <div class="figures-grid">
          ${validFigures
            .map(
              (fig, idx) => `
            <figure class="figure-card">
              <div class="figure-img-wrap">
                <img src="${escapeHtml(fig.src)}" alt="${fig.caption}" />
              </div>
              <figcaption>
                <strong>Figura ${idx + 1}${fig.page ? ` · Pág./Diap. ${fig.page}` : ''}:</strong> ${fig.caption}
                ${fig.context ? `<div class="figure-context">${fig.context}</div>` : ''}
              </figcaption>
            </figure>
          `
            )
            .join('\n')}
        </div>
      </section>
    `
    : '';

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${docTitle}</title>
  <style>
    ${katexCss}

    @page {
      size: A4;
      margin: 16mm 14mm 18mm 14mm;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff !important;
      color: #181215 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif;
      font-size: 10.2pt;
      line-height: 1.56;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    .doc-header {
      border-bottom: 1.5px solid #9f1239;
      padding-bottom: 10px;
      margin-bottom: 18px;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .doc-meta-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 8.5pt;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #6b5b63;
      margin-bottom: 5px;
      font-weight: 600;
    }

    .doc-title {
      margin: 0 0 4px 0;
      font-size: 19pt;
      line-height: 1.18;
      letter-spacing: -0.02em;
      color: #181215;
      font-weight: 750;
    }

    .doc-subtitle {
      font-size: 9pt;
      color: #5b4d54;
      margin: 0;
    }

    .guide-body {
      color: #181215 !important;
    }

    /* Forzar contraste legible claro sobre cualquier clase oscura heredada sin dañar KaTeX */
    .guide-body *:not(.katex):not(.katex *) {
      color: inherit;
      background-color: transparent !important;
      border-color: #d8cfd4 !important;
      box-shadow: none !important;
      text-shadow: none !important;
    }

    .guide-body h1,
    .guide-body h2,
    .guide-body h3,
    .guide-body h4,
    .guide-body h5,
    .guide-body h6 {
      color: #181215 !important;
      font-weight: 700 !important;
      letter-spacing: -0.015em;
      break-after: avoid !important;
      page-break-after: avoid !important;
      margin-top: 1.25em;
      margin-bottom: 0.45em;
    }

    .guide-body h5,
    .guide-body h6 {
      font-size: 9.8pt;
    }

    .guide-body h1 {
      font-size: 14.5pt;
      border-bottom: 1px solid #e6dee2;
      padding-bottom: 4px;
    }

    .guide-body h2 {
      font-size: 12.2pt;
      color: #7f1d3a !important;
    }

    .guide-body h3 {
      font-size: 10.6pt;
    }

    .guide-body p {
      margin: 0.45em 0 0.65em 0;
      orphans: 3;
      widows: 3;
    }

    .guide-body ul,
    .guide-body ol {
      margin: 0.35em 0 0.7em 0;
      padding-left: 1.45em;
    }

    .guide-body li {
      margin-bottom: 0.25em;
    }

    .guide-body strong, .guide-body b {
      font-weight: 700;
      color: #120c0f !important;
    }

    .guide-body .print-term {
      font-weight: 600;
      border-bottom: 0.5px dotted #8a7580;
    }

    .guide-body blockquote {
      margin: 0.8em 0;
      padding: 8px 12px;
      border-left: 3px solid #9f1239 !important;
      background-color: #faf6f7 !important;
      color: #2b2126 !important;
      break-inside: avoid;
      page-break-inside: avoid;
      border-radius: 0 4px 4px 0;
    }

    .guide-body table {
      width: 100%;
      border-collapse: collapse;
      margin: 0.85em 0 1.1em 0;
      font-size: 9pt;
    }

    .guide-body thead {
      display: table-header-group;
    }

    .guide-body th {
      background-color: #f6eff2 !important;
      color: #4c1124 !important;
      font-weight: 700;
      text-align: left;
      padding: 6px 8px;
      border: 0.75px solid #d5c7ce !important;
    }

    .guide-body td {
      padding: 6px 8px;
      border: 0.75px solid #e2d8dd !important;
      vertical-align: top;
      color: #1d1519 !important;
    }

    .guide-body tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .guide-body pre,
    .guide-body code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 8.8pt;
    }

    .guide-body pre {
      padding: 8px 10px;
      background-color: #f7f4f5 !important;
      border: 0.75px solid #dfd6da !important;
      border-radius: 4px;
      white-space: pre-wrap;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .guide-body img {
      max-width: 100%;
      height: auto;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .guide-body svg:not(.katex svg) {
      max-width: 100%;
      height: auto;
    }

    .katex-display {
      overflow: visible !important;
      margin: 0.65em 0 !important;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .katex {
      color: #181215 !important;
    }

    .appendix-section {
      page-break-before: always;
      break-before: page;
    }

    .appendix-title {
      margin: 0 0 12px 0;
      font-size: 13.5pt;
      color: #7f1d3a;
      border-bottom: 1.5px solid #9f1239;
      padding-bottom: 4px;
      break-after: avoid;
      page-break-after: avoid;
    }

    .figures-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .figure-card {
      margin: 0;
      padding: 8px;
      border: 0.75px solid #dfd6da;
      border-radius: 6px;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }

    .figure-img-wrap {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 110px;
      max-height: 220px;
      overflow: hidden;
      background: #faf8f9;
      border-radius: 4px;
      padding: 4px;
      margin-bottom: 6px;
    }

    .figure-img-wrap img {
      max-width: 100%;
      max-height: 210px;
      object-fit: contain;
    }

    .figure-card figcaption {
      font-size: 8.2pt;
      line-height: 1.38;
      color: #2b2126;
    }

    .figure-context {
      margin-top: 3px;
      color: #6b5b63;
      font-size: 7.7pt;
    }

    .doc-footer {
      margin-top: 24px;
      padding-top: 8px;
      border-top: 0.75px solid #e6dee2;
      font-size: 8pt;
      color: #7c6b74;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <header class="doc-header">
    <div class="doc-meta-row">
      <span>${safeCategory}</span>
      <span>${safeDepth}</span>
    </div>
    <h1 class="doc-title">${safeTitle}</h1>
    <p class="doc-subtitle">Exportado el ${formattedDate} · ContraReloj Study</p>
  </header>

  <main class="guide-body">
    ${options.bodyHtml}
  </main>

  ${appendixHtml}

  <footer class="doc-footer">
    <span>${safeTitle}</span>
    <span>ContraReloj Study · PDF Vectorial</span>
  </footer>
</body>
</html>`;
}

/**
 * Exporta la guía de estudio renderizada a PDF vectorial mediante un iframe oculto A4
 * (texto seleccionable, KaTeX nítido, 0 dependencias extra).
 */
export async function exportStudyGuideToPdf(options: ExportStudyGuidePdfOptions): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('La exportación a PDF solo está disponible en el navegador.');
  }

  const bodyHtml = sanitizeGuideDomForPrint(options.contentElement);
  if (!bodyHtml.trim()) {
    throw new Error('No hay contenido de guía de estudio para exportar.');
  }

  let hydratedAssets: DocumentAsset[] = [];
  if (options.includeFigures && Array.isArray(options.assets) && options.assets.length > 0) {
    try {
      const hydratedKit = await hydrateKitAssets({
        id: 'pdf-export',
        title: options.title,
        assets: options.assets,
      } as any);
      hydratedAssets = Array.isArray(hydratedKit?.assets) ? hydratedKit.assets : options.assets;
    } catch {
      hydratedAssets = options.assets;
    }
    hydratedAssets = await Promise.all(
      hydratedAssets.map(async (asset) => {
        if (asset.dataUrl) return asset;
        try {
          const fromDb = await getAssetById(asset.id);
          return fromDb?.dataUrl ? { ...asset, dataUrl: fromDb.dataUrl } : asset;
        } catch {
          return asset;
        }
      })
    );
  }

  const katexCss = collectKatexCssText();
  const printHtml = buildStudyGuidePrintHtml({
    title: options.title,
    category: options.category,
    depthLabel: options.depthLabel,
    bodyHtml,
    includeFigures: options.includeFigures,
    assets: hydratedAssets,
    katexCss,
  });

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('title', 'Vista de impresión de Guía de Estudio');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  const prevTitle = document.title;
  const pdfTitle = buildPdfFilename(options.title);

  await new Promise<void>((resolve, reject) => {
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.title = prevTitle;
      setTimeout(() => {
        try {
          iframe.remove();
        } catch {}
      }, 250);
    };

    iframe.onload = async () => {
      try {
        const win = iframe.contentWindow;
        const doc = iframe.contentDocument;
        if (!win || !doc) {
          cleanup();
          reject(new Error('No se pudo inicializar el entorno de impresión PDF.'));
          return;
        }

        // Esperar fuentes (incl. KaTeX) e imágenes del apéndice antes de imprimir
        const waitPromises: Promise<unknown>[] = [];
        if (doc.fonts && typeof doc.fonts.ready?.then === 'function') {
          waitPromises.push(doc.fonts.ready);
        }
        const imgs = Array.from(doc.querySelectorAll('img'));
        for (const img of imgs) {
          if (!img.complete) {
            waitPromises.push(
              new Promise<void>((res) => {
                img.addEventListener('load', () => res(), { once: true });
                img.addEventListener('error', () => res(), { once: true });
              })
            );
          }
        }
        if (waitPromises.length > 0) {
          await Promise.race([
            Promise.all(waitPromises),
            new Promise<void>((res) => setTimeout(res, 4000)),
          ]);
        }

        const origTitle = document.title;
        let settled = false;
        const finishExport = () => {
          if (settled) return;
          settled = true;
          document.title = origTitle;
          resolve();
        };

        document.title = pdfTitle;
        win.addEventListener('afterprint', () => {
          cleanup();
          finishExport();
        }, { once: true });

        window.addEventListener('focus', () => {
          setTimeout(finishExport, 300);
        }, { once: true });

        win.focus();
        win.print();

        // Liberar el botón en <= 2s sin destruir el iframe de vista previa de impresión todavía
        setTimeout(() => {
          finishExport();
        }, 2000);

        // Limpieza diferida del iframe (120s) para no cortar el diálogo de impresión en ningún navegador
        setTimeout(() => {
          cleanup();
        }, 120000);
      } catch (err) {
        cleanup();
        reject(err);
      }
    };

    iframe.srcdoc = printHtml;
    document.body.appendChild(iframe);
  });
}
