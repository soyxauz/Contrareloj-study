import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Share2,
  Copy,
  Check,
  X,
  Cloud,
  RefreshCw,
  CheckCircle2,
  FileText,
  Layers,
  Image as ImageIcon,
  Download,
} from 'lucide-react';
import { googleDriveService } from '../services/googleDriveService';
import { authService } from '../services/authService';
import { getAssetById, purgeAssetMemoryCache } from '../services/storageService';
import { useTheme } from '../services/themeService';
import {
  buildOfflineCrkitBlob,
  downloadBlobAsFile,
  type SharePackageStats,
} from '../utils/kitSharePackage';
import type { StudyKit } from '../types';

interface ShareKitModalProps {
  isOpen: boolean;
  onClose: () => void;
  kit: StudyKit | null;
}

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ShareKitModal: React.FC<ShareKitModalProps> = ({
  isOpen,
  onClose,
  kit,
}) => {
  const { theme } = useTheme();
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDownloadingCrkit, setIsDownloadingCrkit] = useState(false);
  const [progressStatus, setProgressStatus] = useState<string>('');
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [packageStats, setPackageStats] = useState<SharePackageStats | null>(null);
  const [crkitNotice, setCrkitNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setGeneratedUrl(null);
    setPackageStats(null);
    setCrkitNotice(null);
    setCopied(false);
    setErrorMessage(null);
    setProgressStatus('');
  }, [isOpen, kit?.id]);

  const isBusy = isGenerating || isDownloadingCrkit;

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBusy, onClose]);

  if (!isOpen || !kit || typeof document === 'undefined') return null;

  const isLight = theme === 'light';
  const isKitty = theme === 'kitty';

  const handleGenerateAndShare = async () => {
    setIsGenerating(true);
    setErrorMessage(null);
    setCrkitNotice(null);
    setProgressStatus('Preparando material base...');
    try {
      const { shareUrl, stats } = await googleDriveService.shareKitPublicly(kit, undefined, undefined, (status) => {
        setProgressStatus(status);
      });
      setGeneratedUrl(shareUrl);
      setPackageStats(stats);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 2800);
      }
    } catch (err: any) {
      console.warn('[ShareKitModal] Error compartiendo kit:', err);
      setErrorMessage(err?.message || 'No se pudo generar el enlace compartido en Google Drive.');
    } finally {
      setIsGenerating(false);
      setProgressStatus('');
    }
  };

  const handleDownloadOfflinePackage = async () => {
    setIsDownloadingCrkit(true);
    setErrorMessage(null);
    setCrkitNotice(null);
    setProgressStatus('Preparando base del kit...');
    try {
      let sourceKit = kit;
      if (kit._isRamSlimmed || (!kit.chunks?.length && !kit.sourceText)) {
        const full = await authService.getFullKitAsync(authService.getCurrentUser()?.id || null, kit.id);
        if (full) sourceKit = full;
      }
      const ownerName = googleDriveService.getState().userName || 'Usuario de ContraReloj+';
      const resolveAssetDataUrl = async (assetId: string): Promise<string | undefined> => {
        const stored = await getAssetById(assetId, { skipCache: true });
        if (stored?.dataUrl) return stored.dataUrl;
        const driveMap = await googleDriveService.prioritizeAssetsDownload([assetId]);
        return driveMap.get(assetId)?.dataUrl;
      };
      const { blob, fileName, stats } = await buildOfflineCrkitBlob(
        sourceKit,
        ownerName,
        (status) => {
          setProgressStatus(status);
        },
        resolveAssetDataUrl
      );
      downloadBlobAsFile(blob, fileName);
      setPackageStats(stats);
      setCrkitNotice(`Paquete descargado: ${fileName} (${formatBytesCompact(stats.totalBytes)})`);
    } catch (err: any) {
      console.warn('[ShareKitModal] Error generando .crkit:', err);
      setErrorMessage(err?.message || 'No se pudo generar el paquete offline (.crkit).');
    } finally {
      purgeAssetMemoryCache();
      setIsDownloadingCrkit(false);
      setProgressStatus('');
    }
  };

  const handleCopyExisting = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {}
  };

  const chunkCount = kit.chunks?.length || kit._chunksCount || (kit.sourceText ? 1 : 0);
  const flashcardCount = kit.flashcards?.length || 0;
  const assetCount = kit.assets?.length || 0;

  return createPortal(
    <div
      className={`fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 animate-fadeIn select-none ${
        isLight ? 'bg-[#181215]/35 backdrop-blur-sm' : isKitty ? 'bg-pink-950/25 backdrop-blur-sm' : 'bg-black/75 backdrop-blur-sm'
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-kit-modal-title"
        className={`relative w-full max-w-lg rounded-[26px] p-6 sm:p-7 border overflow-hidden ${
          isLight
            ? 'bg-[#fbf8f6] border-[#e5dcda] text-[#181215] shadow-[0_24px_60px_-16px_rgba(24,18,21,0.22)]'
            : isKitty
            ? 'bg-[#fff5f8] border-pink-200/90 text-[#500724] shadow-[0_24px_60px_-16px_rgba(236,72,153,0.25)]'
            : 'bg-[#160f16] border-white/[0.12] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(0,0,0,0.5),0_24px_60px_-12px_rgba(0,0,0,0.72)]'
        }`}
        style={{
          animation: 'fadeIn 180ms cubic-bezier(0.23, 1, 0.32, 1)',
        }}
      >
        {/* Botón Cerrar */}
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          className={`absolute top-5 right-5 p-2 rounded-full border transition-[transform,background-color,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] disabled:opacity-40 ${
            isLight
              ? 'border-[#e5dcda] text-[#64595e] hover:text-[#181215] hover:bg-[#f0e9e6]'
              : isKitty
              ? 'border-pink-200 text-pink-700 hover:text-pink-950 hover:bg-pink-100'
              : 'border-white/[0.08] bg-white/[0.03] text-[#a89ca4] hover:text-[#f6f2f4] hover:bg-white/[0.08]'
          }`}
          title="Cerrar"
          aria-label="Cerrar"
        >
          <X className="w-4 h-4" strokeWidth={1.5} />
        </button>

        {/* Encabezado limpio con icono monoline sin caja IA */}
        <div className="flex items-start gap-3 mb-4 pr-9">
          <Share2
            className={`w-5 h-5 mt-1 shrink-0 ${
              isLight ? 'text-[#9f1239]' : isKitty ? 'text-pink-600' : 'text-[#f43f5e]'
            }`}
            strokeWidth={1.5}
          />
          <div className="min-w-0">
            <h2
              id="share-kit-modal-title"
              className="text-lg sm:text-[19px] font-semibold tracking-[-0.02em] leading-tight truncate"
            >
              Compartir base del Kit
            </h2>
            <p
              className={`text-xs mt-0.5 truncate ${
                isLight ? 'text-[#64595e]' : isKitty ? 'text-pink-700/85' : 'text-[#a89ca4]'
              }`}
            >
              {kit.title}
            </p>
          </div>
        </div>

        <p
          className={`text-xs leading-relaxed mb-4 ${
            isLight ? 'text-[#52464c]' : isKitty ? 'text-pink-900/80' : 'text-[#c9bfc6]'
          }`}
        >
          Exporta únicamente la <strong>base limpia</strong> del kit (documentos, fragmentos, imágenes comprimidas y flashcards en 0%). El receptor creará su propio kit independiente sin tus preguntas, guía ni podcast previos.
        </p>

        {/* Resumen compacto del contenido base */}
        <div
          className={`mb-5 p-3 rounded-2xl border grid grid-cols-3 gap-2 text-center ${
            isLight
              ? 'bg-white border-[#eae3df]'
              : isKitty
              ? 'bg-white/80 border-pink-200/80'
              : 'bg-white/[0.025] border-white/[0.08]'
          }`}
        >
          <div className="py-1.5 px-1">
            <FileText
              className={`w-4 h-4 mx-auto mb-1 opacity-75 ${isKitty ? 'text-pink-600' : ''}`}
              strokeWidth={1.5}
            />
            <div className="text-xs font-semibold tabular-nums">{chunkCount}</div>
            <div
              className={`text-[11px] ${
                isLight ? 'text-[#64595e]' : isKitty ? 'text-pink-700/75' : 'text-[#a89ca4]'
              }`}
            >
              Fragmentos
            </div>
          </div>
          <div
            className={`py-1.5 px-1 border-x ${
              isLight ? 'border-[#eae3df]' : isKitty ? 'border-pink-200/60' : 'border-white/[0.06]'
            }`}
          >
            <Layers
              className={`w-4 h-4 mx-auto mb-1 opacity-75 ${isKitty ? 'text-pink-600' : ''}`}
              strokeWidth={1.5}
            />
            <div className="text-xs font-semibold tabular-nums">{flashcardCount}</div>
            <div
              className={`text-[11px] ${
                isLight ? 'text-[#64595e]' : isKitty ? 'text-pink-700/75' : 'text-[#a89ca4]'
              }`}
            >
              Flashcards (0%)
            </div>
          </div>
          <div className="py-1.5 px-1">
            <ImageIcon
              className={`w-4 h-4 mx-auto mb-1 opacity-75 ${isKitty ? 'text-pink-600' : ''}`}
              strokeWidth={1.5}
            />
            <div className="text-xs font-semibold tabular-nums">{assetCount}</div>
            <div
              className={`text-[11px] ${
                isLight ? 'text-[#64595e]' : isKitty ? 'text-pink-700/75' : 'text-[#a89ca4]'
              }`}
            >
              Imágenes WebP
            </div>
          </div>
        </div>

        {/* Error si existió problema */}
        {errorMessage && (
          <div
            className={`mb-4 p-3 rounded-xl border text-xs leading-relaxed animate-fadeIn ${
              isLight
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : isKitty
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-rose-950/35 border-rose-500/35 text-rose-200'
            }`}
          >
            {errorMessage}
          </div>
        )}

        {/* Aviso de descarga offline .crkit */}
        {crkitNotice && (
          <div
            className={`mb-4 p-3 rounded-xl border text-xs flex items-center gap-2 animate-fadeIn ${
              isLight
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : isKitty
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" strokeWidth={1.5} />
            <span className="min-w-0 break-words leading-snug font-medium tabular-nums">{crkitNotice}</span>
          </div>
        )}

        {/* Enlace corto generado */}
        {generatedUrl ? (
          <div className="space-y-3 animate-fadeIn">
            <div
              className={`p-3 rounded-2xl border text-xs flex items-center gap-2.5 ${
                isLight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : isKitty
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-emerald-950/35 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" strokeWidth={1.5} />
              <span className="font-medium">
                Enlace corto creado y paquete de imágenes respaldado en Drive.
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={generatedUrl}
                className={`flex-1 border rounded-xl px-3.5 py-2.5 text-xs font-mono outline-none select-all ${
                  isLight
                    ? 'bg-white border-[#e2d8d5] text-[#181215]'
                    : isKitty
                    ? 'bg-white border-pink-200 text-pink-950'
                    : 'bg-white/[0.04] border-white/[0.1] text-[#f6f2f4]'
                }`}
                onClick={(e) => (e.target as HTMLInputElement).select()}
              />
              <button
                type="button"
                onClick={handleCopyExisting}
                className={`py-2.5 px-4 rounded-xl font-semibold text-xs flex items-center gap-1.5 cursor-pointer transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] shrink-0 ${
                  isLight
                    ? 'bg-[#181215] hover:bg-[#2d2228] text-white'
                    : isKitty
                    ? 'bg-pink-600 hover:bg-pink-700 text-white'
                    : 'bg-white hover:bg-[#f0eaed] text-[#181215]'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleGenerateAndShare}
            disabled={isBusy}
            className={`w-full py-3 px-5 rounded-xl font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-[transform,background-color,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:opacity-65 disabled:cursor-not-allowed ${
              isLight
                ? 'bg-[#9f1239] hover:bg-[#881337] text-white shadow-[0_6px_18px_-6px_rgba(159,18,57,0.45)]'
                : isKitty
                ? 'bg-pink-600 hover:bg-pink-700 text-white shadow-[0_6px_18px_-6px_rgba(236,72,153,0.4)]'
                : 'bg-[#e11d48] hover:bg-[#f43f5e] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_6px_18px_-6px_rgba(225,29,72,0.5)]'
            }`}
          >
            {isGenerating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" strokeWidth={1.5} />
                <span className="truncate">{progressStatus || 'Empaquetando y subiendo...'}</span>
              </>
            ) : (
              <>
                <Cloud className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>Crear enlace corto (Google Drive)</span>
              </>
            )}
          </button>
        )}

        {/* Acción secundaria: paquete offline .crkit */}
        <div className="mt-2.5">
          <button
            type="button"
            onClick={handleDownloadOfflinePackage}
            disabled={isBusy}
            className={`w-full py-2.5 px-4 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-[transform,background-color,border-color,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] disabled:opacity-55 disabled:cursor-not-allowed ${
              isLight
                ? 'bg-white hover:bg-[#f4eeec] border-[#e2d8d5] text-[#181215]'
                : isKitty
                ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-900'
                : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/[0.1] text-[#f6f2f4]'
            }`}
          >
            {isDownloadingCrkit ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.5} />
                <span className="truncate">{progressStatus || 'Generando .crkit...'}</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 shrink-0 opacity-80" strokeWidth={1.5} />
                <span>Descargar paquete offline (.crkit)</span>
              </>
            )}
          </button>
        </div>

        {/* Estadísticas compactas del paquete generado */}
        {packageStats && (
          <p
            className={`mt-3 text-[11px] text-center tabular-nums ${
              isLight ? 'text-[#64595e]' : isKitty ? 'text-pink-700/80' : 'text-[#a89ca4]'
            }`}
          >
            Manifiesto {formatBytesCompact(packageStats.manifestBytes)}
            {packageStats.assetCount > 0
              ? ` · ${packageStats.assetCount} img en ${packageStats.assetZipParts} ${packageStats.assetZipParts === 1 ? 'parte' : 'partes'} ZIP (${formatBytesCompact(packageStats.totalAssetBytes)})`
              : ' · Sin imágenes adjuntas'}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
};
