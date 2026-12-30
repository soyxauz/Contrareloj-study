import React, { useState, useEffect, useMemo, useEffectEvent } from 'react';
import type { StudyKit, DocumentAsset } from '../types';
import {
  Image as ImageIcon,
  ZoomIn,
  Table as TableIcon,
  Loader2,
  RefreshCw,
  Trash2,
  CheckCircle2
} from 'lucide-react';
import { ImageZoomModal } from './ImageZoomModal';
import { SegmentedControl } from './ui/SegmentedControl';
import { getAssetById } from '../services/storageService';
import { usePageAssets } from './usePageAssets';
import { googleDriveService } from '../services/googleDriveService';
import { useTheme } from '../services/themeService';
import { cleanImageBlackBackground } from '../utils/imageCleaner';
import {
  classifyDocumentAsset,
  type ImageClassificationResult
} from '../utils/imageClassifier';

interface ImagesGalleryViewProps {
  kit: StudyKit;
  onUpdateKit?: (updatedKit: StudyKit) => void;
}

type FilterMode = 'pedagogical' | 'all' | 'high_res';

function GalleryImage({ src, alt }: { src: string; alt: string }) {
  const [clean, setClean] = useState<{ source: string; url: string } | null>(null);
  useEffect(() => {
    if (!src.startsWith('data:image')) return;
    let cancelled = false;
    cleanImageBlackBackground(src).then(url => {
      if (!cancelled && url && url !== src) setClean({ source: src, url });
    }).catch(() => { /* Se utiliza la imagen original. */ });
    return () => { cancelled = true; };
  }, [src]);
  return <img src={clean?.source === src ? clean.url : src} alt={alt}
    className="w-full h-full object-contain rounded-lg bg-white" loading="lazy" />;
}

export const ImagesGalleryView: React.FC<ImagesGalleryViewProps> = props => (
  <KitGallery key={props.kit.id} {...props} />
);

const KitGallery: React.FC<ImagesGalleryViewProps> = ({ kit, onUpdateKit }) => {
  const { theme } = useTheme();
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  const assets = useMemo(() =>
    (kit.assets ?? []).filter(asset => !removed.has(asset.id)), [kit.assets, removed]);
  const [selectedAsset, setSelectedAsset] = useState<DocumentAsset | null>(null);
  // Modo de filtrado: 'pedagogical' (default recomendado), 'all' (todo), 'high_res' (≥400px)
  const [filterMode, setFilterMode] = useState<FilterMode>('pedagogical');
  const [classificationMap, setClassificationMap] = useState<Map<string, ImageClassificationResult>>(new Map());
  const [notification, setNotification] = useState<string | null>(null);

  // Paginación eficiente para mantener el uso de memoria bajo control (máximo 12 imágenes en DOM/RAM a la vez)
  const PAGE_SIZE = 12;
  const [requestedPage, setCurrentPage] = useState(1);

  // Cantidad de elementos de diseño/plantilla clasificados
  const decorativeCount = useMemo(() => {
    return assets.filter(a => {
      const info = classificationMap.get(a.id);
      return a.isDecorative === true || info?.isDecorative === true;
    }).length;
  }, [assets, classificationMap]);

  // Activos resultantes según el filtro activo
  const filteredAssets = useMemo(() => {
    if (filterMode === 'all') return assets;

    return assets.filter(a => {
      const info = classificationMap.get(a.id);
      const isDecorative = a.isDecorative === true || info?.isDecorative === true;

      if (filterMode === 'pedagogical') {
        return !isDecorative;
      }

      if (filterMode === 'high_res') {
        const w = a.width || info?.width || 0;
        const h = a.height || info?.height || 0;
        return !isDecorative && w >= 400 && h >= 400;
      }

      return true;
    });
  }, [assets, classificationMap, filterMode]);

  const totalPages = Math.max(1, Math.ceil(filteredAssets.length / PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);
  const visibleSlice = useMemo(
    () => filteredAssets.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filteredAssets, currentPage]
  );
  const { pageDataUrls, loadSingleAsset, isHydrating, syncProgress } = usePageAssets(visibleSlice);
  const visibleAssets = useMemo(
    () => visibleSlice.map(a => {
      const dataUrl = pageDataUrls.get(a.id);
      return dataUrl ? { ...a, dataUrl } : a;
    }),
    [visibleSlice, pageDataUrls]
  );
  const visibleIdsKey = JSON.stringify(visibleSlice.map(a => a.id));
  const readClassification = useEffectEvent(() => classificationMap);

  // Clasificación priorizada y paginada: primero los 12 visibles, luego lotes de 4 cediendo el hilo
  useEffect(() => {
    let isMounted = true;

    const runClassification = async () => {
      const visibleIds = new Set<string>(JSON.parse(visibleIdsKey));
      const known = readClassification();
      const pending = assets.filter(a => !known.has(a.id) || known.get(a.id)?.pending);
      const pendingList = [
        ...pending.filter(a => visibleIds.has(a.id)),
        ...pending.filter(a => !visibleIds.has(a.id)),
      ];
      if (!pendingList.length) return;

      const BATCH_SIZE = 4;
      for (let i = 0; i < pendingList.length; i += BATCH_SIZE) {
        if (!isMounted) return;
        const batch = pendingList.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map(async asset => {
            const dataUrl = pageDataUrls.get(asset.id);
            const res = await classifyDocumentAsset(dataUrl ? { ...asset, dataUrl } : asset);
            return { id: asset.id, res };
          })
        );
        if (!isMounted) return;

        setClassificationMap(prev => {
          let changed = false;
          const next = new Map(prev);
          for (const { id, res } of batchResults) {
            const existing = prev.get(id);
            if (!res.pending || !existing) {
              if (
                !existing ||
                existing.isDecorative !== res.isDecorative ||
                existing.pending !== res.pending ||
                existing.width !== res.width || existing.height !== res.height
              ) {
                next.set(id, res);
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });

        if (i + BATCH_SIZE < pendingList.length) {
          await new Promise(r => setTimeout(r, 0));
        }
      }
    };

    runClassification();

    return () => {
      isMounted = false;
    };
  }, [assets, visibleIdsKey, pageDataUrls]);

  // Eliminación individual de un activo del Study Kit
  const handleDeleteAsset = (assetId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const updated = assets.filter(a => a.id !== assetId);
    setRemoved(prev => new Set(prev).add(assetId));
    if (selectedAsset?.id === assetId) setSelectedAsset(null);
    if (onUpdateKit) {
      onUpdateKit({
        ...kit,
        assets: updated,
      });
    }
    showNotification('Figura eliminada del material de estudio');
  };

  // Purgar permanentemente todos los adornos y elementos de plantilla detectados
  const handlePurgeDecorativeAssets = () => {
    const cleanAssets = assets.filter(a => {
      const info = classificationMap.get(a.id);
      return !(a.isDecorative === true || info?.isDecorative === true);
    });
    const purgedCount = assets.length - cleanAssets.length;
    const keptIds = new Set(cleanAssets.map(asset => asset.id));
    setRemoved(prev => new Set([...prev, ...assets.filter(asset => !keptIds.has(asset.id)).map(asset => asset.id)]));
    if (onUpdateKit) {
      onUpdateKit({
        ...kit,
        assets: cleanAssets,
      });
    }
    showNotification(`Se purgaron ${purgedCount} imágenes de diseño del kit`);

  };

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => {
      setNotification(prev => (prev === msg ? null : prev));
    }, 3500);
  };

  const currentIndex = selectedAsset
    ? filteredAssets.findIndex((a) => a.id === selectedAsset.id)
    : -1;

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < filteredAssets.length - 1;

  const openAssetInZoom = async (target: DocumentAsset) => {
    const cachedUrl = target.dataUrl || pageDataUrls.get(target.id);
    setSelectedAsset(cachedUrl ? { ...target, dataUrl: cachedUrl } : target);
    if (cachedUrl) return;
    try {
      const local = await getAssetById(target.id);
      const dataUrl = local?.dataUrl ||
        (await googleDriveService.prioritizeAssetsDownload([target.id])).get(target.id)?.dataUrl;
      if (dataUrl) {
        setSelectedAsset(prev => prev?.id === target.id ? { ...target, dataUrl } : prev);
      }
    } catch {
      showNotification('No se pudo cargar la imagen.');
    }
  };

  const handlePrev = () => {
    if (hasPrev) {
      openAssetInZoom(filteredAssets[currentIndex - 1]);
    }
  };

  const handleNext = () => {
    if (hasNext) {
      openAssetInZoom(filteredAssets[currentIndex + 1]);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fadeIn">
      {/* Toast Notification */}
      {notification && (
        <div className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-[99999] bg-zinc-900/95 text-white keep-white border border-white/10 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 backdrop-blur-xl animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold keep-white">{notification}</span>
        </div>
      )}

      {/* View Header — bare monoline icon & clean editorial metadata */}
      <div className={`mb-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b ${
        theme === 'dark' ? 'border-white/[0.08]' : theme === 'kitty' ? 'border-pink-200' : 'border-[#eae3df]'
      }`}>
        <div>
          <div className="flex items-center gap-2.5 mb-1 flex-wrap">
            <ImageIcon
              strokeWidth={1.5}
              className={`w-5 h-5 shrink-0 ${
                theme === 'kitty'
                  ? 'text-pink-600'
                  : theme === 'light'
                  ? 'text-[#64595e]'
                  : 'text-[#a89ca4]'
              }`}
            />
            <h1 className={`text-xl sm:text-2xl font-bold tracking-[-0.02em] ${
              theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#181215]'
            }`}>
              Imágenes del Documento
            </h1>

            {isHydrating && (
              <span className={`text-xs px-2.5 py-0.5 rounded-full border font-medium flex items-center gap-1.5 animate-pulse ${
                theme === 'dark'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-amber-50 text-amber-900 border-amber-200'
              }`}>
                <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
                <span>
                  {syncProgress
                    ? `Restaurando imágenes (${syncProgress.completed}/${syncProgress.total})...`
                    : 'Cargando imágenes de Google Drive...'}
                </span>
              </span>
            )}
          </div>
          <div className={`text-xs sm:text-[13px] font-medium tabular-nums mb-0.5 ${
            theme === 'kitty' ? 'text-pink-700/80' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
          }`}>
            {filteredAssets.length} {filteredAssets.length === 1 ? 'figura' : 'figuras'}
            {decorativeCount > 0 && filterMode === 'pedagogical' && (
              <span> · {decorativeCount} de diseño ocultadas</span>
            )}
          </div>
          <p className={`text-xs max-w-2xl ${
            theme === 'dark' ? 'text-[#a89ca4]/75' : theme === 'kitty' ? 'text-pink-700/65' : 'text-[#64595e]/80'
          }`}>
            Todas las figuras, diagramas, esquemas y tablas extraídos de &quot;{kit.title}&quot;.
          </p>
        </div>

        {/* Toolbar de Filtro y Limpieza */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <SegmentedControl<'pedagogical' | 'all'>
            ariaLabel="Filtrar imágenes del documento"
            size="sm"
            value={filterMode === 'all' ? 'all' : 'pedagogical'}
            onChange={(mode) => {
              setFilterMode(mode);
              setCurrentPage(1);
            }}
            options={[
              {
                value: 'pedagogical',
                label: 'Diagramas',
                count: Math.max(0, assets.length - decorativeCount),
                title: 'Mostrar solo diagramas y figuras pedagógicas (sin adornos ni logos)',
              },
              {
                value: 'all',
                label: 'Todas',
                count: assets.length,
                title: 'Mostrar todas las imágenes del documento incluyendo elementos de plantilla',
              },
            ]}
          />

          {/* Botón Purgar Adornos (solo visible si existen elementos decorativos) */}
          {decorativeCount > 0 && onUpdateKit && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`¿Deseas purgar permanentemente ${decorativeCount} imágenes de diseño/plantilla de este Study Kit?`)) {
                  handlePurgeDecorativeAssets();
                }
              }}
              title="Eliminar permanentemente los fondos planos, logos de licencia y banners de plantilla"
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] flex items-center gap-1.5 border ${
                theme === 'dark'
                  ? 'bg-white/[0.05] hover:bg-white/[0.10] text-[#d8ced4] border-white/[0.10]'
                  : theme === 'kitty'
                  ? 'bg-white hover:bg-pink-50 text-pink-700 border-pink-200'
                  : 'bg-white hover:bg-[#f3ece8] text-[#181215] border-[#eae3df]'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5 opacity-80" strokeWidth={1.5} />
              <span className="tabular-nums">Limpiar {decorativeCount} adornos</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {filteredAssets.length === 0 ? (
        <div className={`max-w-xl mx-auto my-12 p-8 rounded-3xl border text-center space-y-4 apple-glass-panel ${
          theme === 'dark'
            ? 'text-[#f6f2f4]'
            : theme === 'kitty'
            ? 'text-pink-950'
            : 'text-[#181215]'
        }`}>
          <div className={`w-14 h-14 mx-auto rounded-full border flex items-center justify-center ${
            theme === 'dark'
              ? 'bg-white/[0.05] border-white/[0.10] text-[#a89ca4]'
              : theme === 'kitty'
              ? 'bg-pink-50 border-pink-200 text-pink-500'
              : 'bg-[#f3ece8] border-[#eae3df] text-[#64595e]'
          }`}>
            <ImageIcon className="w-6 h-6" strokeWidth={1.5} />
          </div>
          <div className="space-y-1">
            <h3 className={`text-base font-semibold tracking-tight ${
              theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#181215]'
            }`}>
              {filterMode === 'pedagogical' && assets.length > 0
                ? 'Solo se detectaron elementos decorativos de diseño'
                : 'No hay imágenes en este kit'}
            </h3>
            <p className={`text-xs leading-relaxed ${
              theme === 'dark' ? 'text-[#a89ca4]' : theme === 'kitty' ? 'text-pink-800/75' : 'text-[#64595e]'
            }`}>
              {filterMode === 'pedagogical' && assets.length > 0
                ? 'Las imágenes extraídas corresponden a fondos planos o adornos de plantilla. Puedes pulsar "Ver todas" para examinarlas.'
                : 'Las figuras, diagramas y tablas se extraen automáticamente de archivos PDF, Word (DOCX) y presentaciones PowerPoint (PPTX) que contienen recursos visuales.'}
            </p>
          </div>
          {filterMode === 'pedagogical' && assets.length > 0 && (
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition-[background-color,transform] duration-[150ms] active:scale-[0.97] cursor-pointer tabular-nums ${
                theme === 'kitty'
                  ? 'bg-pink-500 hover:bg-pink-600 text-white'
                  : theme === 'light'
                  ? 'bg-[#181215] hover:bg-[#2b2026] text-white'
                  : 'bg-[#f6f2f4] hover:bg-white text-[#150f15]'
              }`}
            >
              Mostrar todas las imágenes ({assets.length})
            </button>
          )}
        </div>
      ) : (
        /* Image Grid */
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {visibleAssets.map((asset, index) => {
              const globalIndex = ((currentPage - 1) * PAGE_SIZE) + index;
              const isImage = asset.type === 'image';
              const pageInfo = asset.pageOrSlide ? `Pág. / Diap. ${asset.pageOrSlide}` : `Elemento #${globalIndex + 1}`;
              const isAssetLoading = isHydrating && !asset.dataUrl;
              const classInfo = classificationMap.get(asset.id);
              const isDec = asset.isDecorative === true || classInfo?.isDecorative === true;

              return (
                <div
                  key={asset.id || `asset-${globalIndex}`}
                  onClick={() => {
                    if (asset.dataUrl) {
                      setSelectedAsset(asset);
                    } else {
                      loadSingleAsset(asset.id);
                    }
                  }}
                  className={`group relative border rounded-2xl overflow-hidden transition-[transform,border-color,box-shadow] duration-[180ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer flex flex-col hover:-translate-y-0.5 active:scale-[0.985] apple-glass-panel ${
                    theme === 'dark'
                      ? 'hover:border-white/[0.22]'
                      : theme === 'kitty'
                      ? 'hover:border-pink-300'
                      : 'hover:border-[#d5c8c2]'
                  }`}
                >
                  {/* Image Box - Pure White Background in all themes (never deform image on hover) */}
                  <div className="relative aspect-video overflow-hidden flex items-center justify-center p-2 border-b bg-white border-black/5">
                    {asset.dataUrl ? (
                      <GalleryImage src={asset.dataUrl} alt={asset.caption || 'Figura del documento'} />
                    ) : isAssetLoading ? (
                      <div className="flex flex-col items-center justify-center gap-2 p-4 text-zinc-500 animate-pulse">
                        <Loader2 className="w-6 h-6 animate-spin text-zinc-500" />
                        <span className="text-[10px] font-medium text-zinc-500">Cargando desde Drive...</span>
                      </div>
                    ) : (
                      <div className="text-zinc-500 flex flex-col items-center gap-1.5 p-2 text-center">
                        <ImageIcon className="w-7 h-7 opacity-40" />
                        <span className="text-[10px]">Sin previsualización</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            loadSingleAsset(asset.id);
                          }}
                          className={`text-[9px] px-2 py-0.5 rounded transition-all flex items-center gap-1 cursor-pointer ${
                            theme === 'dark' ? 'bg-white/[0.05] text-zinc-300 hover:bg-white/10 hover:text-white' : 'bg-slate-200/70 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          <span>Cargar</span>
                        </button>
                      </div>
                    )}

                    {/* Hover Overlay with Zoom Icon */}
                    {asset.dataUrl && (
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <div className="w-9 h-9 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-lg transform translate-y-1 group-hover:translate-y-0 transition-transform">
                          <ZoomIn className="w-4 h-4" />
                        </div>
                      </div>
                    )}

                    {/* Page/Slide Badge */}
                    <span className={`absolute top-2 left-2 text-[10px] font-bold px-2 py-0.5 rounded-md border tabular-nums z-10 ${
                      theme === 'dark'
                        ? 'bg-black/85 border-white/10 text-zinc-200'
                        : theme === 'kitty'
                        ? 'bg-white/95 border-pink-200 text-pink-700 shadow-xs'
                        : 'bg-white/95 border-slate-200 text-slate-800 shadow-xs'
                    }`}>
                      {pageInfo}
                    </span>

                    {/* Badges Derecha: Tipo + Badge de Diseño si corresponde */}
                    <div className="absolute top-2 right-2 flex items-center gap-1 z-10">
                      {isDec && filterMode === 'all' && (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500 text-zinc-950 shadow-sm">
                          Diseño
                        </span>
                      )}
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border flex items-center gap-1 ${
                        theme === 'dark'
                          ? 'bg-black/85 border-white/10 text-zinc-300'
                          : theme === 'kitty'
                          ? 'bg-white/95 border-pink-200 text-pink-700 shadow-xs'
                          : 'bg-white/95 border-slate-200 text-slate-700 shadow-xs'
                      }`}>
                        {isImage ? <ImageIcon className="w-3 h-3" /> : <TableIcon className="w-3 h-3" />}
                        <span>{isImage ? 'Figura' : 'Tabla'}</span>
                      </span>
                    </div>

                    {/* Botón de Papelera Rápida para Eliminar Imagen Individual */}
                    {onUpdateKit && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm('¿Deseas quitar esta figura de tu Study Kit?')) {
                            handleDeleteAsset(asset.id, e);
                          }
                        }}
                        title="Eliminar figura del kit"
                        className="absolute bottom-2 right-2 z-10 p-1.5 rounded-lg bg-black/75 hover:bg-rose-600 text-white keep-white border border-white/20 transition-transform duration-150 active:scale-90 cursor-pointer opacity-100 sm:opacity-0 sm:group-hover:opacity-100 shadow-md"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Caption Footer */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between">
                    <p className={`text-xs font-medium line-clamp-2 leading-relaxed ${
                      theme === 'dark' ? 'text-zinc-300' : 'text-zinc-800'
                    }`}>
                      {asset.caption || `Figura ${globalIndex + 1} extraída del material`}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between text-[10px]">
                      <span className={`font-semibold flex items-center gap-1 ${
                        theme === 'dark' ? 'text-zinc-400' : theme === 'kitty' ? 'text-pink-600' : 'text-slate-500'
                      }`}>
                        {asset.dataUrl ? (
                          <>
                            <ZoomIn className="w-3 h-3" />
                            <span>Clic para ampliar</span>
                          </>
                        ) : (
                          <>
                            <RefreshCw className="w-3 h-3" />
                            <span>Clic para cargar</span>
                          </>
                        )}
                      </span>

                      {/* Dimensiones en píxeles si están disponibles */}
                      {(classInfo?.width || asset.width) && (
                        <span className="text-[10px] text-zinc-500 font-mono tabular-nums">
                          {asset.width || classInfo?.width}x{asset.height || classInfo?.height} px
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Paginador optimizado a 120 FPS sin lag en memoria */}
          {totalPages > 1 && (
            <div className={`flex items-center justify-between p-4 rounded-2xl border ${
              theme === 'dark'
                ? 'bg-white/[0.02] border-white/[0.08]'
                : 'bg-slate-50 border-slate-200'
            }`}>
              <span className="text-xs text-zinc-400 font-medium tabular-nums">
                Página {currentPage} de {totalPages} ({filteredAssets.length} figuras visibles)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => {
                    setCurrentPage(Math.max(1, currentPage - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-transform duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-30 disabled:pointer-events-none ${
                    theme === 'dark'
                      ? 'bg-white/[0.08] text-white hover:bg-white/[0.14] border border-white/[0.1]'
                      : 'bg-white text-slate-800 hover:bg-slate-100 border border-slate-200 shadow-xs'
                  }`}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={currentPage === totalPages}
                  onClick={() => {
                    setCurrentPage(Math.min(totalPages, currentPage + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-transform duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-30 disabled:pointer-events-none ${
                    theme === 'dark'
                      ? 'bg-white/[0.08] text-white hover:bg-white/[0.14] border border-white/[0.1]'
                      : 'bg-white text-slate-800 hover:bg-slate-100 border border-slate-200 shadow-xs'
                  }`}
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de Zoom Centrado con Soporte de Eliminación (permanece montado mientras descarga de Drive) */}
      {selectedAsset && (
        <ImageZoomModal
          isOpen={Boolean(selectedAsset)}
          onClose={() => setSelectedAsset(null)}
          imageUrl={selectedAsset.dataUrl || ''}
          title={selectedAsset.type === 'image' ? 'Figura del Documento' : 'Tabla de Datos'}
          subtitle={selectedAsset.pageOrSlide ? `Página o Diapositiva ${selectedAsset.pageOrSlide}` : undefined}
          caption={selectedAsset.caption}
          onPrev={hasPrev ? handlePrev : undefined}
          onNext={hasNext ? handleNext : undefined}
          hasPrev={hasPrev}
          hasNext={hasNext}
          currentIndex={currentIndex >= 0 ? currentIndex : undefined}
          totalCount={filteredAssets.length}
          onDelete={onUpdateKit ? () => handleDeleteAsset(selectedAsset.id) : undefined}
        />
      )}
    </div>
  );
};
