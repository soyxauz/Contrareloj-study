import { useEffect, useEffectEvent, useState } from 'react';
import type { DocumentAsset } from '../types';
import { getAssetsMap } from '../services/storageService';

interface Request {
  key: string;
  id: string;
}

interface AssetPage {
  key: string;
  retry: Request | null;
  urls: Map<string, string>;
  loading: boolean;
  progress: { completed: number; total: number } | null;
}

const emptyUrls = new Map<string, string>();

// Las páginas se identifican por los activos pendientes. Un cambio de clasificación
// sin cambio de página no vuelve a leer IndexedDB ni a descargar desde Drive.
export function usePageAssets(assets: DocumentAsset[]) {
  const key = JSON.stringify(assets.filter(a => a.id && !a.dataUrl).map(a => a.id));
  const [retry, setRetry] = useState<Request | null>(null);
  const [page, setPage] = useState<AssetPage | null>(null);
  const pageDataUrls = page?.key === key ? page.urls : emptyUrls;
  const readCache = useEffectEvent(() => pageDataUrls);

  useEffect(() => {
    const ids: string[] = JSON.parse(key);
    const urls = new Map(readCache());
    let cancelled = false;
    let loading = true;
    let progress: AssetPage['progress'] = null;

    function publish() {
      if (!cancelled) setPage({ key, retry, urls: new Map(urls), loading, progress });
    }

    function merge(data: Map<string, DocumentAsset>) {
      let changed = false;
      for (const id of ids) {
        const url = data.get(id)?.dataUrl;
        if (url && urls.get(id) !== url) {
          urls.set(id, url);
          changed = true;
        }
      }
      return changed;
    }

    async function readLocal() {
      const missing = ids.filter(id => !urls.has(id));
      if (!missing.length) return;
      const found = await getAssetsMap(missing);
      if (!cancelled && merge(found)) publish();
    }

    async function load() {
      try {
        await readLocal();
        if (cancelled) return;
        const missing = ids.filter(id => !urls.has(id));
        const requested = retry?.key === key && missing.includes(retry.id) ? [retry.id] : missing;
        if (!requested.length) return;
        const { googleDriveService } = await import('../services/googleDriveService');
        if (cancelled) return;
        progress = { completed: 0, total: requested.length };
        publish();
        // El servicio ya guarda cada lote en IndexedDB y emite thea_assets_synced.
        const downloaded = await googleDriveService.prioritizeAssetsDownload(requested, (completed, total) => {
          progress = { completed, total };
          publish();
        });
        if (!cancelled) merge(downloaded);
      } catch (error) {
        console.warn('No se pudieron recuperar todas las imágenes de la página.', error);
      } finally {
        loading = false;
        progress = null;
        publish();
      }
    }

    const onSynced = () => {
      void readLocal().catch(error => console.warn('No se pudieron actualizar las imágenes.', error));
    };
    window.addEventListener('thea_assets_synced', onSynced);
    void load();
    return () => {
      cancelled = true;
      window.removeEventListener('thea_assets_synced', onSynced);
    };
  }, [key, retry]);

  const current = page?.key === key && page.retry === retry;
  const isHydrating = key !== '[]' && (!current || page.loading);
  function loadSingleAsset(id: string) {
    if (id && !isHydrating && !pageDataUrls.has(id)) setRetry({ key, id });
  }
  return { pageDataUrls, loadSingleAsset, isHydrating, syncProgress: current ? page.progress : null };
}
