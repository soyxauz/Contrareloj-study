import React, { useState, useEffect } from 'react';
import type { Question, DocumentAsset, DocumentChunk } from '../types';
import { searchIllustrationForQuestion, type WebImageResult } from '../services/imageSearchService';
import { ZoomIn, ExternalLink, Search } from 'lucide-react';
import { useTheme } from '../services/themeService';
import { buildAnswerFeedback, explanationAnswer } from '../utils/answerFeedback';
import { asksForException } from '../utils/questionEvidence';
import { safeExternalHref, safeImageSrc } from '../utils/urlSafety';
import { FormattedText } from './FormattedText';
import { stripLatexToPlainText } from '../utils/mathDomainDetector';

interface TheaExplanationViewProps {
  question: Question;
  kitAssets?: DocumentAsset[];
  source?: DocumentChunk;
  feedback?: string[];
  kitCategory?: string;
  onZoomImage?: (asset: DocumentAsset) => void;
}

const noAssets: DocumentAsset[] = [];

export const TheaExplanationView: React.FC<TheaExplanationViewProps> = props => (
  <QuestionExplanation key={props.question.id} {...props} />
);

const QuestionExplanation: React.FC<TheaExplanationViewProps> = ({
  question,
  kitAssets = noAssets,
  source,
  feedback,
  kitCategory,
  onZoomImage,
}) => {
  const { theme } = useTheme();
  const [image, setImage] = useState<{ term: string; category?: string; result: WebImageResult } | null>(null);
  const [loadedUrl, setLoadedUrl] = useState('');

  const correctOption = explanationAnswer(question);
  const bullets = feedback || buildAnswerFeedback(question);
  const isSingle = !question.type || question.type === 'multiple-choice';
  const answerConcept = isSingle && !asksForException(question.question) ? correctOption : '';
  const searchTerm = stripLatexToPlainText(
    question.googleOverview?.query || question.topic || answerConcept
  ).slice(0, 110);
  const imageResult = image && image.term === searchTerm && image.category === kitCategory ? image.result : null;
  const isImgLoaded = loadedUrl === imageResult?.imageUrl;

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const timer = setTimeout(() => {
      const overview = question.googleOverview;
      const assets = question.sourceAsset ? [question.sourceAsset, ...kitAssets] : kitAssets;
      const assetIds = source?.assetIds || (question.sourceAsset ? [question.sourceAsset.id] : undefined);
      void searchIllustrationForQuestion({
        query: searchTerm,
        topic: question.topic,
        correctAnswer: answerConcept,
        questionText: question.question,
        topicDiscipline: kitCategory,
        imageSearchTerm: overview?.imageSearchTerm,
        savedImage: overview?.imageUrl ? {url:overview.imageUrl,caption:overview.imageCaption || ''} : undefined,
        kitAssets: assets,
        assetIds,
        materialIndex: source?.materialIndex,
        page: source?.pageOrSlide ?? question.sourcePageOrSlide,
      },undefined,undefined,signal).then(result => {
        if (!signal.aborted) setImage(result?.imageUrl ? {term:searchTerm, category:kitCategory, result} : null);
      }).catch(() => { if (!signal.aborted) setImage(null); });
    }, 80);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchTerm, question, answerConcept, source, kitAssets, kitCategory]);

  const handleImageClick = () => {
    if (!onZoomImage || !imageResult?.imageUrl) return;
    const assetToZoom: DocumentAsset = {
      id: `thea-web-img-${Date.now()}`,
      dataUrl: imageResult.imageUrl,
      caption: imageResult.caption || searchTerm,
      type: 'image',
    };
    onZoomImage(assetToZoom);
  };

  const hasValidImage = Boolean(safeImageSrc(imageResult?.imageUrl));

  return (
    <div className={`explanation-wrapper w-full max-w-full min-w-0 overflow-hidden flex flex-col md:flex-row items-center md:items-start justify-between gap-6 md:gap-10 mt-6 pt-4 text-left animate-fadeIn ${
      hasValidImage ? '' : 'max-w-4xl'
    }`}>
      {/* ── COLUMNA IZQUIERDA: BÚSQUEDA INTERACTIVA Y JUSTIFICACIÓN ── */}
      <div className={`explanation-body flex-1 min-w-0 w-full max-w-full overflow-hidden ${hasValidImage ? 'max-w-2xl' : 'w-full'}`}>
        <div className="top-level-explanation space-y-3.5 w-full max-w-full min-w-0">
          {/* Barra de Búsqueda Interactiva Externa (Google / Wikipedia) */}
          <div className={`flex flex-col xs:flex-row xs:items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs border w-full max-w-full min-w-0 ${
            theme === 'dark'
              ? 'bg-white/[0.03] border-white/[0.08] text-slate-300'
              : theme === 'kitty'
              ? 'bg-pink-50/70 border-pink-200 text-pink-900'
              : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}>
            <div className="flex items-center gap-2 min-w-0 w-full xs:w-auto truncate">
              <Search className={`w-3.5 h-3.5 shrink-0 ${theme === 'kitty' ? 'text-pink-500' : theme === 'light' ? 'text-rose-500' : 'text-slate-400'}`} />
              <span className={`text-[10px] uppercase tracking-wider font-mono shrink-0 ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500 font-bold'}`}>Búsqueda:</span>
              <span className={`font-semibold truncate max-w-[180px] xs:max-w-[240px] sm:max-w-none ${theme === 'dark' ? 'text-white' : 'text-zinc-950 font-bold'}`}>&quot;{searchTerm}&quot;</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 w-full xs:w-auto justify-end">
              <a
                href={safeExternalHref(
                  question?.googleOverview?.searchUrl,
                  `https://www.google.com/search?q=${encodeURIComponent(searchTerm)}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-[background-color,border-color,color,transform] duration-150 flex items-center gap-1 cursor-pointer active-press border ${
                  theme === 'dark'
                    ? 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] hover:border-white/20 text-slate-300 hover:text-white'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-100/60 border-pink-200 text-pink-700'
                    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700 hover:text-zinc-950'
                }`}
                title="Abrir búsqueda directa en Google"
              >
                <span>Google</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
              <a
                href={safeExternalHref(
                  imageResult?.sourceUrl || question?.googleOverview?.wikipediaUrl,
                  `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchTerm)}`
                )}
                target="_blank"
                rel="noopener noreferrer"
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-[background-color,border-color,color,transform] duration-150 flex items-center gap-1 cursor-pointer active-press border ${
                  theme === 'dark'
                    ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.06] hover:border-white/15 text-slate-400 hover:text-white'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-100/60 border-pink-200 text-pink-700'
                    : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700 hover:text-zinc-950'
                }`}
                title={imageResult?.sourceUrl ? `Consultar en ${imageResult.sourceName}` : 'Consultar fuente web'}
              >
                <span className="truncate max-w-[120px]">{imageResult?.sourceUrl ? imageResult.sourceName : 'Web'}</span>
                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
              </a>
            </div>
          </div>

          <ul className="space-y-4 text-[15px] sm:text-base leading-relaxed list-none m-0 p-0 w-full max-w-full min-w-0">
            {bullets.map((bullet, idx) => (
              <li key={idx} className="flex items-start gap-3 w-full max-w-full min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full mt-2 select-none shrink-0 ${
                  theme === 'kitty' ? 'bg-pink-500' : theme === 'light' ? 'bg-rose-500' : 'bg-indigo-400'
                }`} />
                <span className={`flex-1 min-w-0 w-full overflow-hidden break-words font-normal leading-relaxed text-[15px] sm:text-base ${
                  theme === 'dark' ? 'text-slate-200' : 'text-zinc-900'
                }`}>
                  <FormattedText
                    text={bullet}
                    inlineOnly={!bullet.includes('$$') && !bullet.includes('\\[') && !bullet.includes('\n')}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* ── COLUMNA DERECHA: IMAGEN / DIAGRAMA CON CRÉDITO Y ENLACE A LA FUENTE ── */}
      {hasValidImage && imageResult && safeImageSrc(imageResult.imageUrl) ? (
        <figure
          className={`explanation-figure w-full md:w-[320px] lg:w-[360px] shrink-0 text-center flex flex-col items-center transition-opacity duration-500 ${
            isImgLoaded ? 'opacity-100' : 'opacity-80'
          }`}
        >
          <button
            type="button"
            onClick={handleImageClick}
            className="explanation-img-box group relative w-full rounded-2xl overflow-hidden bg-white shadow-md cursor-pointer border border-slate-200 hover:border-slate-300 transition-[border-color,box-shadow,transform] duration-200 flex items-center justify-center min-h-[160px] max-h-[260px] p-2 active:scale-[0.985]"
            title="Clic para ampliar diagrama en alta definición"
          >
            <img
              src={safeImageSrc(imageResult.imageUrl)}
              alt={imageResult.caption || 'Ilustración de referencia'}
              onError={() => setImage(null)}
              width={360}
              height={240}
              loading="lazy"
              decoding="async"
              onLoad={() => setLoadedUrl(imageResult.imageUrl)}
              className="w-full h-auto max-h-[244px] object-contain rounded-xl group-hover:scale-[1.02] transition-transform duration-300 bg-white"
            />
            <div className="explanation-hover-overlay absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center rounded-2xl pointer-events-none">
              <div className="w-9 h-9 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow-xl transform translate-y-1 group-hover:translate-y-0 transition-transform duration-150 ease-out">
                <ZoomIn className="w-4 h-4 stroke-[2.2]" />
              </div>
            </div>
          </button>

          <figcaption className={`mt-2 text-xs flex items-center justify-center gap-1.5 flex-wrap ${
            theme === 'dark' ? 'text-slate-400' : 'text-slate-500'
          }`}>
            {imageResult.sourceUrl ? <a
              href={safeExternalHref(
                imageResult.sourceUrl,
                `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchTerm)}`
              )}
              target="_blank"
              rel="noopener noreferrer"
              className={`underline transition-colors cursor-pointer flex items-center gap-1 max-w-[260px] truncate ${
                theme === 'dark'
                  ? 'text-slate-300 hover:text-white decoration-white/30 hover:decoration-white'
                  : 'text-slate-700 hover:text-zinc-950 decoration-slate-300 hover:decoration-slate-700 font-medium'
              }`}
              title={imageResult.title || imageResult.sourceName || 'Abrir fuente de la imagen'}
            >
              <span className="truncate">{imageResult.sourceName || 'Enlace a la fuente'}</span>
              <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
            </a> : <span>{imageResult.sourceName}</span>}
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
};
