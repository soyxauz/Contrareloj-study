import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { useTheme } from '../services/themeService';
import type { StudyKit, PodcastFormat, PodcastDuration } from '../types';
import {
  Plus,
  Play,
  Pause,
  RotateCcw,
  Headphones,
    Loader2,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { generateAIPodcast } from '../services/aiService';
import { preparePodcastArchive } from '../services/podcastArchive';
import { hasPodcastAudio, safeLocalStorageSetItem } from '../services/storageService';
import { sanitizePodcastText } from '../utils/podcastTextSanitizer';
import {
  estimateTurnDurationSecs,
  parseRequestedMinutesFromOrientation,
} from '../utils/podcastPromptBuilder';

function parseTimeToSeconds(timeStr: string): number {
  if (!timeStr) return 0;
  const match = timeStr.match(/(\d+):(\d{1,2})/);
  if (match) {
    const mins = parseInt(match[1], 10);
    const secs = parseInt(match[2], 10);
    if (!isNaN(mins) && !isNaN(secs)) {
      return mins * 60 + secs;
    }
  }
  return 0;
}

function formatSeconds(totalSecs: number): string {
  const safe = Math.max(0, Number.isFinite(totalSecs) ? totalSecs : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

const cleanPodcastDialogueText = sanitizePodcastText;

function normalizeSpeakerKey(name?: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function stripExplicitDurationFromOrientation(orientation: string): string {
  if (!orientation) return '';
  return orientation
    .replace(/\b(?:hazlo\s+(?:de|en)\s+|de\s+|en\s+|duraci[oó]n\s*(?:de\s*)?)?\d{1,2}(?:[.,]\d)?\s*(?:a|[-–—]|y|hasta)\s*\d{1,2}(?:[.,]\d)?\s*min(?:uto)?s?\b/gi, '')
    .replace(/\b(?:hazlo\s+(?:de|en)\s+|de\s+|en\s+|duraci[oó]n\s*(?:de\s*)?)?\d{2,4}\s*seg(?:undo)?s?\b/gi, '')
    .replace(/\b(?:hazlo\s+(?:de|en)\s+|de\s+|en\s+|duraci[oó]n\s*(?:de\s*)?)?\d{1,2}(?:[.,]\d)?\s*min(?:uto)?s?\b/gi, '')
    .replace(/\b(?:media\s+hora|cuarto\s+de\s+hora|una?\s+hora)\b/gi, '')
    .replace(/\b(?:hazlo\s+(?:de|en)\s+|de\s+|en\s+)?(?:un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|veinticinco|treinta|cuarenta)\s+minutos?\b/gi, '')
    .replace(/\s*[,;.]\s*[,;.]+\s*/g, ', ')
    .replace(/^\s*[,;.\-–—]+\s*|\s*[,;.\-–—]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatPodcastGenerationError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (/402|usage credits|ollama\.com\/plans/i.test(raw)) {
    return 'Tu cuenta de Ollama Cloud se quedó sin créditos disponibles (HTTP 402). Agrega créditos en ollama.com/plans o cambia la clave/modelo en Configurar IA.';
  }
  if (/401|unauthorized|api key/i.test(raw)) {
    return 'Clave de API no válida o ausente. Verifica tu API Key en Configurar IA e inténtalo de nuevo.';
  }
  return raw || 'No se pudo generar el guión del podcast. Por favor inténtalo de nuevo.';
}
import {
  getPodcastSettings,
  savePodcastSettings,
} from '../services/geminiAudioService';
import {
  AZURE_EDGE_VOICES,
  type AzureEdgeVoiceOption,
  isFemalePodcastSpeaker,
  getAzureVoiceForSpeaker,
  synthesizeAzureEdgeSpeech,
  podcastSegmentUrl,
  preloadEntireAzurePodcast,
  getCachedAudioDuration,
  setActiveAzureAudioUrl,
} from '../services/azureEdgeTtsService';
import { googleDriveService } from '../services/googleDriveService';
import {
  ConfirmReplacePodcastModal,
  PodcastVoiceModal,
  PodcastSetupView,
  PodcastTranscriptView,
  PodcastReplacingCard,
  PODCAST_FORMAT_OPTIONS,
  PODCAST_DURATION_OPTIONS,
} from './podcast';

export { PODCAST_FORMAT_OPTIONS, PODCAST_DURATION_OPTIONS };

interface PodcastViewProps {
  kit: StudyKit;
  onUpdateKit?: (updatedKit: StudyKit) => void;
}

// Al cambiar de episodio, desmontar su reproductor y descartar solo sus opciones locales.
export const PodcastView: React.FC<PodcastViewProps> = (props) => {
  const { id, podcast } = props.kit;
  const key = JSON.stringify([id, podcast?.id, podcast?.format, podcast?.durationMode, podcast?.audio?.sha256]);
  return <PodcastPlayer key={key} {...props} />;
};

const PodcastPlayer: React.FC<PodcastViewProps> = ({ kit, onUpdateKit }) => {
  const podcast = kit.podcast;
  const dialogue = podcast?.dialogue;
  const currentKitRef = useRef(kit);
  useLayoutEffect(() => {
    currentKitRef.current = kit;
  }, [kit]);
  const [initialPosition] = useState(() => {
    try {
      const raw = localStorage.getItem(`thea_podcast_pos_${kit.id}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          (!parsed.episodeId || parsed.episodeId === podcast?.id) &&
          typeof parsed.lineIndex === 'number' &&
          typeof parsed.wordIndexInSegment === 'number' &&
          typeof parsed.globalIndex === 'number'
        ) {
          const maxLine = (kit.podcast?.dialogue?.length || 1) - 1;
          const safeLine = Math.max(0, Math.min(maxLine, parsed.lineIndex));
          return {
            playbackSecs: parsed.playbackSecs,
            lineIndex: safeLine,
            wordIndexInSegment: Math.max(0, parsed.wordIndexInSegment),
            globalIndex: Math.max(0, parsed.globalIndex),
          };
        }
      }
    } catch {}
    return { lineIndex: 0, wordIndexInSegment: 0, globalIndex: 0 };
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const { theme } = useTheme();
  const [currentLineIndex, setCurrentLineIndex] = useState(initialPosition.lineIndex);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => getPodcastSettings().playbackSpeed || 1);
  const [activeTab, setActiveTab] = useState<'player' | 'transcript'>('player');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStatus, setGenerationStatus] = useState<string>('');
  const [replacement, setReplacement] = useState<{
    format: PodcastFormat;
    duration: PodcastDuration;
    orientation: string;
  } | null>(null);
  const isReplacingEpisode = replacement !== null;
  const [isMuted, setIsMuted] = useState(false);
  const [isAudioActive, setIsAudioActive] = useState(false);

  // Motor de voz exclusivo: Microsoft Azure Neural ('edge')
  const [edgeSofiaVoice, setEdgeSofiaVoice] = useState<string>(() =>
    podcast?.audio?.sofia || getPodcastSettings().edgeSofiaVoice || 'es-ES-ElviraNeural');
  const [edgeMateoVoice, setEdgeMateoVoice] = useState<string>(() =>
    podcast?.audio?.mateo || getPodcastSettings().edgeMateoVoice || 'es-ES-AlvaroNeural');
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [voiceModalTab, setVoiceModalTab] = useState<'azure' | 'new_episode'>('azure');
  const [showConfirmReplaceModal, setShowConfirmReplaceModal] = useState(false);
  const [selectedFormat, setSelectedFormat] = useState<PodcastFormat>(kit.podcast?.format || 'detailed');
  const [selectedDuration, setSelectedDuration] = useState<PodcastDuration>(kit.podcast?.durationMode || 'normal');
  const [orientationInput, setOrientationInput] = useState<string>(() => getPodcastSettings().orientation || '');

  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);

  const isPlayingRef = useRef(isPlaying);
  const currentLineIndexRef = useRef(currentLineIndex);
  const playbackSpeedRef = useRef(playbackSpeed);
  const isMutedRef = useRef(isMuted);
  const isManualInterruptionRef = useRef(false);
  const speechRequestGenRef = useRef(0);
  const isMountedRef = useRef(true);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const mutedAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekRestartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistRef = useRef<{ ts: number; segIdx: number }>({ ts: 0, segIdx: -1 });
  const synthesisRetryCountRef = useRef(0);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    currentLineIndexRef.current = currentLineIndex;
  }, [currentLineIndex]);

  useEffect(() => {
    playbackSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const archive = useMemo(() => {
    if (!podcast || !hasPodcastAudio(podcast) || podcast.audio?.sofia !== edgeSofiaVoice ||
        podcast.audio.mateo !== edgeMateoVoice) return null;
    return podcast.audio;
  }, [podcast, edgeSofiaVoice, edgeMateoVoice]);
  const loadingAudio = useRef<{ id: string; parts: Promise<Blob[]> } | null>(null);
  const loadTurn = useCallback(async (index: number, text: string, voice: string) => {
    if (!archive || !podcast) return synthesizeAzureEdgeSpeech(text, voice);
    if (loadingAudio.current?.id !== archive.sha256) {
      loadingAudio.current = { id: archive.sha256, parts: googleDriveService.openPodcastAudio(podcast) };
    }
    const task = loadingAudio.current;
    try {
      const parts = await task.parts;
      return podcastSegmentUrl(archive.sha256, index, parts[index]);
    } catch (err) {
      if (loadingAudio.current === task) loadingAudio.current = null;
      throw err;
    }
  }, [archive, podcast]);

  // Las mediciones solo se aplican al texto y las voces con que se obtuvieron.
  const cachedDurations = useMemo(() => {
    const seconds: Record<number, number> = {};
    if (archive) {
      archive.seconds.forEach((value, i) => { seconds[i] = value; });
      return seconds;
    }
    dialogue?.forEach((item, index) => {
      const voice = getAzureVoiceForSpeaker(item.speaker, edgeSofiaVoice, edgeMateoVoice);
      const duration = getCachedAudioDuration(item.text, voice);
      if (typeof duration === 'number' && duration > 0) seconds[index] = duration;
    });
    return seconds;
  }, [archive, dialogue, edgeSofiaVoice, edgeMateoVoice]);
  const [measured, setMeasured] = useState(() => ({ source: cachedDurations, seconds: cachedDurations }));
  const realSegmentDurations = measured.source === cachedDurations ? measured.seconds : cachedDurations;

  const recordRealSegmentDuration = useCallback((segIdx: number, durationSec: number) => {
    if (archive || !Number.isFinite(durationSec) || durationSec <= 0) return;
    setMeasured(prev => {
      const seconds = prev.source === cachedDurations ? prev.seconds : cachedDurations;
      if (Math.abs(seconds[segIdx] - durationSec) < 0.05) return prev;
      return { source: cachedDurations, seconds: { ...seconds, [segIdx]: durationSec } };
    });
  }, [archive, cachedDurations]);

  const segmentTimelines = useMemo(() => {
    const timeline = [];
    let startSecs = 0;
    for (const [idx, item] of (dialogue || []).entries()) {
      const durationSecs = realSegmentDurations[idx] ?? estimateTurnDurationSecs(cleanPodcastDialogueText(item.text));
      const endSecs = startSecs + durationSecs;
      timeline.push({ startSecs, durationSecs, endSecs, timeLabel: formatSeconds(Math.round(startSecs)) });
      startSecs = endSecs;
    }
    return timeline;
  }, [dialogue, realSegmentDurations]);

  const segmentTimelinesRef = useRef(segmentTimelines);
  useLayoutEffect(() => {
    segmentTimelinesRef.current = segmentTimelines;
  }, [segmentTimelines]);

  // Duración total real del podcast en segundos
  const totalDurationSecs = useMemo(() => {
    if (segmentTimelines.length > 0) {
      return Math.max(1, segmentTimelines[segmentTimelines.length - 1].endSecs);
    }
    const parsed = parseTimeToSeconds(kit.podcast?.duration || '');
    return parsed > 0 ? parsed : 60;
  }, [segmentTimelines, kit.podcast?.duration]);

  const totalDurationLabel = useMemo(() => {
    return formatSeconds(Math.round(totalDurationSecs));
  }, [totalDurationSecs]);

  // Tiempo continuo actual en segundos (resolución continua para animación ultra-suave a 60fps)
  const [currentPlaybackSecs, setCurrentPlaybackSecs] = useState<number>(() => {
    const seg = segmentTimelines[initialPosition.lineIndex];
    if (!seg) return 0;
    if (archive && Number.isFinite(initialPosition.playbackSecs) &&
        initialPosition.playbackSecs >= seg.startSecs && initialPosition.playbackSecs < seg.endSecs) {
      return initialPosition.playbackSecs;
    }
    const item = kit.podcast?.dialogue?.[initialPosition.lineIndex];
    const clean = item ? cleanPodcastDialogueText(item.text) : '';
    const wordsCount = clean ? clean.split(/\s+/).filter(Boolean).length : 0;
    const wordRatio = wordsCount > 0 ? Math.min(0.99, initialPosition.wordIndexInSegment / wordsCount) : 0;
    return seg.startSecs + wordRatio * seg.durationSecs;
  });
  const currentPlaybackSecsRef = useRef<number>(currentPlaybackSecs);
  const prevTotalDurationRef = useRef<number>(totalDurationSecs);

  // Estados y referencias para navegación y resaltado sincronizado
  const [currentWordIndexInSegment, setCurrentWordIndexInSegment] = useState(initialPosition.wordIndexInSegment);
  const [currentGlobalWordIndex, setCurrentGlobalWordIndex] = useState(initialPosition.globalIndex);
  const currentWordIndexRef = useRef(initialPosition.wordIndexInSegment);
  const currentGlobalWordIndexRef = useRef(initialPosition.globalIndex);
  const speakDialogueLineRef = useRef<((index: number, startWordIdx?: number) => void) | null>(null);

  // Control de arrastre y desplazamiento del scrubber suave
  const [isScrubbing, setIsScrubbing] = useState(false);
  const isScrubbingRef = useRef(false);
  const wasPlayingBeforeScrubRef = useRef(false);
  const isAudioSeekingRef = useRef(false);
  const loadedAudioSegmentRef = useRef<number>(-1);
  const preloadedNextAudioRef = useRef<{
    index: number;
    audio: HTMLAudioElement;
    voice: string;
    text: string;
  } | null>(null);

  // Helper síncrono para mantener estado y referencias siempre alineados en el mismo tick
  // Persiste en localStorage solo al cambiar de segmento, cada >= 4s o cuando forcePersist=true
  const setWordPosition = useCallback((
    globalIdx: number,
    segIdx: number,
    wordInSegIdx: number,
    secs?: number,
    forcePersist: boolean = false
  ) => {
    currentGlobalWordIndexRef.current = globalIdx;
    currentWordIndexRef.current = wordInSegIdx;
    currentLineIndexRef.current = segIdx;

    setCurrentGlobalWordIndex(globalIdx);
    setCurrentWordIndexInSegment(wordInSegIdx);
    setCurrentLineIndex(segIdx);

    const now = Date.now();
    const shouldPersist =
      forcePersist ||
      segIdx !== lastPersistRef.current.segIdx ||
      now - lastPersistRef.current.ts >= 4000;

    if (!shouldPersist) return;
    lastPersistRef.current = { ts: now, segIdx };

    const safeSecs = secs !== undefined ? secs : currentPlaybackSecsRef.current;

    try {
      safeLocalStorageSetItem(`thea_podcast_pos_${kit.id}`, JSON.stringify({
        episodeId: podcast?.id,
        lineIndex: segIdx,
        wordIndexInSegment: wordInSegIdx,
        globalIndex: globalIdx,
        playbackSecs: safeSecs,
        updatedAt: now,
      }));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('contrareloj_podcast_pos_changed'));
      }
    } catch {}
  }, [kit.id, podcast]);

  useEffect(() => {
    currentWordIndexRef.current = currentWordIndexInSegment;
  }, [currentWordIndexInSegment]);

  useEffect(() => {
    currentGlobalWordIndexRef.current = currentGlobalWordIndex;
  }, [currentGlobalWordIndex]);

  // Escuchar sincronización reactiva de episodios y posición de reproducción desde Google Drive
  useEffect(() => {
    loadedAudioSegmentRef.current = -1;
    const syncPosFromStorage = () => {
      if (isPlayingRef.current) return;
      try {
        const raw = localStorage.getItem(`thea_podcast_pos_${kit.id}`);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed.episodeId && parsed.episodeId !== kit.podcast?.id) return;
        if (typeof parsed.lineIndex === 'number') {
          const maxLine = Math.max(0, (kit.podcast?.dialogue?.length || 1) - 1);
          const safeLine = Math.max(0, Math.min(maxLine, parsed.lineIndex));
          setCurrentLineIndex(safeLine);
          currentLineIndexRef.current = safeLine;
          const tl = segmentTimelinesRef.current[safeLine];
          if (tl && Number.isFinite(parsed.playbackSecs) && parsed.playbackSecs >= tl.startSecs &&
              parsed.playbackSecs < tl.endSecs) {
            currentPlaybackSecsRef.current = parsed.playbackSecs;
            setCurrentPlaybackSecs(parsed.playbackSecs);
          }
          setCurrentWordIndexInSegment(Math.max(0, parsed.wordIndexInSegment || 0));
          setCurrentGlobalWordIndex(Math.max(0, parsed.globalIndex || 0));
        }
      } catch {}
    };

    window.addEventListener('contrareloj_podcast_position_synced', syncPosFromStorage);
    return () => {
      window.removeEventListener('contrareloj_podcast_position_synced', syncPosFromStorage);
    };
  }, [kit.id, kit.podcast?.id, kit.podcast?.dialogue?.length]);

  // Escuchar sincronización reactiva en tiempo real (desde la nube o ajustes)
  useEffect(() => {
    let previous = getPodcastSettings();
    const handleSettingsChanged = () => {
      const fresh = getPodcastSettings();
      if (fresh.playbackSpeed && fresh.playbackSpeed !== playbackSpeedRef.current) {
        setPlaybackSpeed(fresh.playbackSpeed);
        playbackSpeedRef.current = fresh.playbackSpeed;
      }
      if (fresh.edgeSofiaVoice && fresh.edgeSofiaVoice !== previous.edgeSofiaVoice) setEdgeSofiaVoice(fresh.edgeSofiaVoice);
      if (fresh.edgeMateoVoice && fresh.edgeMateoVoice !== previous.edgeMateoVoice) setEdgeMateoVoice(fresh.edgeMateoVoice);
      previous = fresh;
      if (fresh.orientation !== undefined) setOrientationInput(fresh.orientation);
    };

    window.addEventListener('contrareloj_podcast_settings_changed', handleSettingsChanged);
    window.addEventListener('thea_ai_settings_changed', handleSettingsChanged);
    return () => {
      window.removeEventListener('contrareloj_podcast_settings_changed', handleSettingsChanged);
      window.removeEventListener('thea_ai_settings_changed', handleSettingsChanged);
    };
  }, []);

  // Detener de forma limpia y unificada la reproducción de audio HTML5 (Azure Neural)
  const stopCurrentAudio = useCallback((dismantle: boolean = false) => {
    speechRequestGenRef.current += 1;
    loadedAudioSegmentRef.current = -1;
    isAudioSeekingRef.current = false;
    if (mutedAdvanceTimerRef.current) {
      clearTimeout(mutedAdvanceTimerRef.current);
      mutedAdvanceTimerRef.current = null;
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (seekRestartTimerRef.current) {
      clearTimeout(seekRestartTimerRef.current);
      seekRestartTimerRef.current = null;
    }
    if (seekClearTimerRef.current) {
      clearTimeout(seekClearTimerRef.current);
      seekClearTimerRef.current = null;
    }
    if (audioPlayerRef.current) {
      const audio = audioPlayerRef.current;
      audio.onseeked = null;
      audio.ontimeupdate = null;
      audio.onended = null;
      audio.onerror = null;
      audio.onplay = null;
      audio.onloadedmetadata = null;
      audio.pause();
      if (dismantle) {
        setActiveAzureAudioUrl(null);
        audio.src = '';
        audio.load();
        audioPlayerRef.current = null;
      }
    }
    if (preloadedNextAudioRef.current?.audio) {
      const nextAudio = preloadedNextAudioRef.current.audio;
      nextAudio.ontimeupdate = null;
      nextAudio.onended = null;
      nextAudio.onerror = null;
      nextAudio.onplay = null;
      nextAudio.onloadedmetadata = null;
      nextAudio.pause();
      if (dismantle) {
        nextAudio.src = '';
        nextAudio.load();
        preloadedNextAudioRef.current = null;
      }
    }
    if (isMountedRef.current) {
      setIsAudioActive(false);
      setIsSynthesizing(false);
    }
  }, []);

  // Invalidar las peticiones antes de que se active el reproductor del siguiente episodio.
  useLayoutEffect(() => {
    isMountedRef.current = true;
    isManualInterruptionRef.current = false;
    return () => {
      isMountedRef.current = false;
      isManualInterruptionRef.current = true;
      isPlayingRef.current = false;
      stopCurrentAudio(true);
    };
  }, [stopCurrentAudio]);



  // Escuchar evento explícito de detención global desde el enrutador de la aplicación
  useEffect(() => {
    const handleStopRequest = () => {
      isManualInterruptionRef.current = true;
      isPlayingRef.current = false;
      setIsPlaying(false);
      stopCurrentAudio(true);
    };

    window.addEventListener('thea_podcast_stop_request', handleStopRequest);
    return () => {
      window.removeEventListener('thea_podcast_stop_request', handleStopRequest);
    };
  }, [stopCurrentAudio]);

  // Pre-sintetizar turno 0 y medir en segundo plano la duración real de todos los segmentos de audio (sin retener Blobs en RAM)
  useEffect(() => {
    if (!podcast?.dialogue || podcast.dialogue.length === 0 || isReplacingEpisode) return;

    let cancelled = false;
    const preloadGen = speechRequestGenRef.current;
    const firstItem = podcast.dialogue[0];
    const firstVoice = getAzureVoiceForSpeaker(firstItem.speaker, edgeSofiaVoice, edgeMateoVoice);
    loadTurn(0, firstItem.text, firstVoice)
      .then((url) => {
        if (cancelled || !isMountedRef.current || speechRequestGenRef.current !== preloadGen) return;
        const firstAudio = new Audio();
        firstAudio.preload = 'auto';
        firstAudio.onloadedmetadata = () => {
          if (!cancelled && Number.isFinite(firstAudio.duration) && firstAudio.duration > 0) {
            recordRealSegmentDuration(0, firstAudio.duration);
          }
        };
        firstAudio.src = url;
        firstAudio.load();
        preloadedNextAudioRef.current = { index: 0, audio: firstAudio, voice: firstVoice, text: firstItem.text };

        // Pre-cargar los siguientes turnos para reproducción sin pausas (las duraciones reales se registran bajo demanda al cargar metadata)
        if (!archive) preloadEntireAzurePodcast(podcast.dialogue, edgeSofiaVoice, edgeMateoVoice, 1, 3);
      })
      .catch((err) => {
        console.warn('[PodcastView] Error en precarga inicial Azure Neural Turno 0:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [podcast?.id, podcast?.dialogue, edgeSofiaVoice, edgeMateoVoice, recordRealSegmentDuration, isReplacingEpisode, archive, loadTurn]);

  // Analizar el guion una vez. El resaltado y los dos tipos de salto comparten los mismos índices.
  const { allWords, segmentStartGlobalIndices, wordsBySegment } = useMemo(() => {
    const allWords: { segmentIndex: number; wordIndexInSegment: number; globalIndex: number; word: string }[] = [];
    const segmentStartGlobalIndices: number[] = [];
    const wordsBySegment = (dialogue || []).map((item, segmentIndex) => {
      const clean = cleanPodcastDialogueText(item.text);
      const words = clean ? clean.split(/\s+/).filter(Boolean) : [];
      segmentStartGlobalIndices.push(allWords.length);
      const visibleWords = words.length > 0 ? words : ['...'];
      visibleWords.forEach((word, wordIndexInSegment) => {
        allWords.push({ segmentIndex, wordIndexInSegment, globalIndex: allWords.length, word });
      });
      return words;
    });
    return { allWords, segmentStartGlobalIndices, wordsBySegment };
  }, [dialogue]);

  const currentItem = dialogue?.[currentLineIndex] || dialogue?.[0] || null;
  const currentSegmentWords = wordsBySegment[currentLineIndex] || wordsBySegment[0] || [];

  // Tiempo formateado actual sincronizado exactamente con la duración total real al llegar al final
  const currentTimeDisplay = useMemo(() => {
    if (totalDurationSecs > 0 && currentPlaybackSecs >= totalDurationSecs - 0.2) {
      return formatSeconds(Math.round(totalDurationSecs));
    }
    return formatSeconds(Math.floor(Math.max(0, currentPlaybackSecs)));
  }, [currentPlaybackSecs, totalDurationSecs]);

  // Porcentaje fluido de 0% a 100% para la barra interactiva
  const progressPercent = useMemo(() => {
    if (totalDurationSecs <= 0) return 0;
    const pct = (currentPlaybackSecs / totalDurationSecs) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [currentPlaybackSecs, totalDurationSecs]);

  // Conservar el reloj preciso para saltos y guardado. La interfaz sólo necesita
  // diez actualizaciones por segundo y el modo silencioso tiene su propio reloj.
  useEffect(() => {
    if (!isPlaying || isMuted) return;
    let animId: number;
    let lastDisplay = -Infinity;
    const updateSmoothTick = (now: number) => {
      if (
        isMountedRef.current &&
        !isScrubbingRef.current &&
        !isAudioSeekingRef.current &&
        audioPlayerRef.current
      ) {
        const audio = audioPlayerRef.current;
        if (!audio.paused && audio.duration && Number.isFinite(audio.duration)) {
          const tl = segmentTimelinesRef.current[currentLineIndexRef.current];
          const segStart = tl ? tl.startSecs : 0;
          const exact = Math.min(tl ? tl.endSecs : segStart + audio.currentTime, segStart + audio.currentTime);
          currentPlaybackSecsRef.current = exact;
          if (now - lastDisplay >= 100) {
            lastDisplay = now;
            setCurrentPlaybackSecs(exact);
          }
        }
      }
      animId = requestAnimationFrame(updateSmoothTick);
    };
    animId = requestAnimationFrame(updateSmoothTick);
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, isMuted]);

  // Reajustar suavemente el reloj si la duración real se recalibra mientras está en pausa (nunca pisar seeks al medio/final de un segmento)
  useEffect(() => {
    const prevTotal = prevTotalDurationRef.current;
    prevTotalDurationRef.current = totalDurationSecs;
    if (archive || isPlayingRef.current || isScrubbingRef.current || isAudioSeekingRef.current) return;
    const tl = segmentTimelines[currentLineIndexRef.current];
    if (!tl) return;

    // Si el usuario dejó la barra al 100% del final, mantenerla alineada con el nuevo total real
    if (prevTotal > 0 && currentPlaybackSecsRef.current >= prevTotal - 0.25) {
      currentPlaybackSecsRef.current = totalDurationSecs;
      setCurrentPlaybackSecs(totalDurationSecs);
      return;
    }

    const item = podcast?.dialogue?.[currentLineIndexRef.current];
    const wordsCount = item ? cleanPodcastDialogueText(item.text).split(/\s+/).filter(Boolean).length : 0;
    const ratio = wordsCount > 0 ? Math.min(0.99, currentWordIndexRef.current / wordsCount) : 0;
    const updatedSecs = tl.startSecs + ratio * tl.durationSecs;
    currentPlaybackSecsRef.current = updatedSecs;
    setCurrentPlaybackSecs(updatedSecs);
  }, [archive, segmentTimelines, totalDurationSecs, podcast?.dialogue]);

  // Timbre armónico de introducción al estilo radio/podcast con Web Audio API
  const playIntroChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      // Nota 1 (C5 - 523.25Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, now);
      gain1.gain.setValueAtTime(0.08, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.35);

      // Nota 2 (G5 - 783.99Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(783.99, now + 0.15);
      gain2.gain.setValueAtTime(0.1, now + 0.15);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.15);
      osc2.stop(now + 0.6);
      setTimeout(() => {
        try {
          if (ctx.state !== 'closed') {
            ctx.close().catch(() => {});
          }
        } catch {}
      }, 650);
    } catch {
      // AudioContext opcional y no bloqueante
    }
  }, []);

  // Avanzar a la siguiente intervención de diálogo
  const advanceToNextLine = useCallback((fromIndex: number) => {
    if (!isMountedRef.current || isManualInterruptionRef.current || !isPlayingRef.current) return;
    if (!dialogue) return;

    if (fromIndex < dialogue.length - 1) {
      const nextSeg = fromIndex + 1;
      const nextGlobal = segmentStartGlobalIndices[nextSeg] || 0;
      const nextStartSecs = segmentTimelinesRef.current[nextSeg]?.startSecs || 0;
      currentPlaybackSecsRef.current = nextStartSecs;
      setCurrentPlaybackSecs(nextStartSecs);
      setWordPosition(nextGlobal, nextSeg, 0, nextStartSecs, true);

      // Deslizar ventana de precarga para los próximos turnos de diálogo con Azure Neural
      if (!archive) preloadEntireAzurePodcast(dialogue, edgeSofiaVoice, edgeMateoVoice, nextSeg);

      speakDialogueLineRef.current?.(nextSeg, 0);
    } else {
      setIsPlaying(false);
      isPlayingRef.current = false;
      setIsAudioActive(false);
      currentPlaybackSecsRef.current = 0;
      setCurrentPlaybackSecs(0);
      setWordPosition(0, 0, 0, 0, true);
    }
  }, [archive, dialogue, segmentStartGlobalIndices, setWordPosition, edgeSofiaVoice, edgeMateoVoice]);

  // Reproducir vocalmente una línea del diálogo con soporte para Azure Neural TTS y Fallback local
  const speakDialogueLine = useCallback(async (index: number, startWordIdx: number = 0) => {
    if (!isMountedRef.current || isManualInterruptionRef.current) return;
    if (!podcast || !podcast.dialogue || !podcast.dialogue[index]) return;

    // Desconectar los eventos del turno anterior, conservando el audio precargado.
    stopCurrentAudio();
    const item = podcast.dialogue[index];
    const cleanText = cleanPodcastDialogueText(item.text);

    if (!cleanText) {
      advanceToNextLine(index);
      return;
    }

    const rawWords = cleanText.split(/\s+/).filter(Boolean);
    const safeWordIdx = Math.max(0, Math.min(rawWords.length - 1, startWordIdx));
    const baseGlobal = segmentStartGlobalIndices[index] || 0;
    const tlInit = segmentTimelinesRef.current[index];
    const ratioInit = rawWords.length > 0 ? Math.min(0.99, safeWordIdx / rawWords.length) : 0;
    const resume = currentPlaybackSecsRef.current;
    const exactInitSecs = archive && tlInit && resume >= tlInit.startSecs && resume < tlInit.endSecs
      ? resume
      : tlInit ? tlInit.startSecs + ratioInit * tlInit.durationSecs : resume;
    currentPlaybackSecsRef.current = exactInitSecs;
    setCurrentPlaybackSecs(exactInitSecs);
    setWordPosition(baseGlobal + safeWordIdx, index, safeWordIdx, exactInitSecs);

    const reqGen = ++speechRequestGenRef.current;
    if (isMutedRef.current) {
      if (mutedAdvanceTimerRef.current) {
        clearTimeout(mutedAdvanceTimerRef.current);
        mutedAdvanceTimerRef.current = null;
      }
      const remainingWords = rawWords.slice(safeWordIdx);
      const estTotalMs = archive && tlInit
        ? Math.max(1, (tlInit.endSecs - exactInitSecs) * 1000 / playbackSpeedRef.current)
        : Math.max(1500, Math.round(estimateTurnDurationSecs(remainingWords.join(' ')) * 1000 / playbackSpeedRef.current));
      const startWallMs = Date.now();
      const startSegSecs = exactInitSecs;
      const endSegSecs = tlInit ? tlInit.startSecs + tlInit.durationSecs : startSegSecs + estTotalMs / 1000;
      setIsAudioActive(true);
      const tickMuted = () => {
        if (!isMountedRef.current || !isPlayingRef.current || isManualInterruptionRef.current || speechRequestGenRef.current !== reqGen || !isMutedRef.current) {
          mutedAdvanceTimerRef.current = null;
          return;
        }
        const elapsedMs = Date.now() - startWallMs;
        const frac = Math.min(1, elapsedMs / estTotalMs);
        const curSecs = startSegSecs + (endSegSecs - startSegSecs) * frac;
        currentPlaybackSecsRef.current = curSecs;
        setCurrentPlaybackSecs(curSecs);
        const nextWordIdx = Math.min(
          rawWords.length - 1,
          safeWordIdx + Math.floor(frac * Math.max(1, remainingWords.length))
        );
        setWordPosition(baseGlobal + nextWordIdx, index, nextWordIdx, curSecs);
        if (frac >= 1) {
          mutedAdvanceTimerRef.current = null;
          setIsAudioActive(false);
          advanceToNextLine(index);
          return;
        }
        mutedAdvanceTimerRef.current = setTimeout(tickMuted, 120);
      };
      mutedAdvanceTimerRef.current = setTimeout(tickMuted, 120);
      return;
    }

    // Motor exclusivo: Microsoft Azure Neural (Edge Neural TTS)
    const targetVoice = getAzureVoiceForSpeaker(item.speaker, edgeSofiaVoice, edgeMateoVoice);

      try {
        let audioUrl: string;
        // Reutilizar SIEMPRE la instancia `audioPlayerRef.current` desbloqueada por el gesto del usuario (fix autoplay iOS/Safari)
        if (!audioPlayerRef.current) {
          audioPlayerRef.current = new Audio();
          audioPlayerRef.current.preload = 'auto';
        }
        const audio = audioPlayerRef.current;

        const preloaded = preloadedNextAudioRef.current;
        if (preloaded?.index === index && preloaded.audio.src &&
            preloaded.voice === targetVoice && preloaded.text === item.text) {
          audioUrl = preloaded.audio.src;
          preloadedNextAudioRef.current = null;
        } else {
          setIsSynthesizing(true);
          audioUrl = await loadTurn(index, cleanText, targetVoice);
          if (speechRequestGenRef.current !== reqGen) return;
          setIsSynthesizing(false);

          if (!isMountedRef.current || !isPlayingRef.current || isManualInterruptionRef.current || speechRequestGenRef.current !== reqGen) {
            return;
          }
        }

        if (audio.src !== audioUrl) {
          audio.src = audioUrl;
        }

        audioPlayerRef.current = audio;
        setActiveAzureAudioUrl(audioUrl);
        loadedAudioSegmentRef.current = index;
        audio.playbackRate = playbackSpeedRef.current;
        audio.muted = isMutedRef.current;

        // Iniciar de inmediato la pre-síntesis y pre-carga en memoria del SIGUIENTE turno de diálogo con prioridad alta
        if (podcast.dialogue[index + 1]) {
          const nextIdx = index + 1;
          const nextItem = podcast.dialogue[nextIdx];
          const nextClean = cleanPodcastDialogueText(nextItem.text);
          const nextVoice = getAzureVoiceForSpeaker(nextItem.speaker, edgeSofiaVoice, edgeMateoVoice);

          loadTurn(nextIdx, nextClean, nextVoice)
            .then((nextUrl) => {
              if (isMountedRef.current && isPlayingRef.current && !isManualInterruptionRef.current &&
                  speechRequestGenRef.current === reqGen) {
                const nextAudio = new Audio();
                nextAudio.preload = 'auto';
                nextAudio.onloadedmetadata = () => {
                  if (speechRequestGenRef.current === reqGen && Number.isFinite(nextAudio.duration) && nextAudio.duration > 0) {
                    recordRealSegmentDuration(nextIdx, nextAudio.duration);
                  }
                };
                nextAudio.src = nextUrl;
                nextAudio.load();
                preloadedNextAudioRef.current = { index: nextIdx, audio: nextAudio, voice: nextVoice, text: nextItem.text };
              }
            })
            .catch((err) => {
              console.warn('[AzureEdgeTTS] Error en pre-carga silenciosa del siguiente parlamento:', err);
            });
        }

        // Si se especificó una palabra inicial dentro del segmento, saltar a ese punto exacto y registrar duración real
        const setAudioTimeFromWord = () => {
          if (audio && audio.duration && Number.isFinite(audio.duration)) {
            recordRealSegmentDuration(index, audio.duration);
            if (rawWords.length > 0) {
              const targetTime = archive && tlInit
                ? Math.min(audio.duration, exactInitSecs - tlInit.startSecs)
                : (safeWordIdx / rawWords.length) * audio.duration;
              if (Math.abs(audio.currentTime - targetTime) > 0.15) {
                audio.currentTime = targetTime;
              }
            }
          }
        };

        audio.onloadedmetadata = setAudioTimeFromWord;
        if (audio.readyState >= 1) {
          setAudioTimeFromWord();
        }

        audio.onplay = () => {
          setIsAudioActive(true);
          synthesisRetryCountRef.current = 0;
          setSynthesisError(null);
        };

        let hasAdvancedThisLine = false;
        const triggerAdvance = () => {
          if (!isMountedRef.current || hasAdvancedThisLine || !isPlayingRef.current || isManualInterruptionRef.current) return;
          hasAdvancedThisLine = true;
          advanceToNextLine(index);
        };

        // Seguimiento continuo palabra por palabra con el reloj de audio
        audio.ontimeupdate = () => {
          if (!isMountedRef.current || isScrubbingRef.current || isAudioSeekingRef.current || isManualInterruptionRef.current) return;
          if (!isPlayingRef.current) return;
          if (audio && audio.duration && Number.isFinite(audio.duration) && rawWords.length > 0) {
            const ratio = Math.max(0, Math.min(0.999, audio.currentTime / audio.duration));
            const currentW = Math.floor(ratio * rawWords.length);
            setWordPosition(baseGlobal + currentW, index, currentW);

            // Transición imperceptible entre Host y Tutor al concluir la locución
            if (
              audio.duration > 0.8 &&
              audio.currentTime >= audio.duration - 0.05 &&
              preloadedNextAudioRef.current &&
              preloadedNextAudioRef.current.index === index + 1
            ) {
              audio.ontimeupdate = null;
              audio.onended = null;
              audio.pause();
              triggerAdvance();
            }
          }
        };

        audio.onended = () => {
          setIsAudioActive(false);
          triggerAdvance();
        };

        audio.onerror = (err) => {
          if (!isMountedRef.current || isManualInterruptionRef.current || isScrubbingRef.current || !isPlayingRef.current) {
            setIsAudioActive(false);
            return;
          }
          console.warn('[AudioPlayer] Error en reproducción de audio Azure Neural:', err);
          setIsAudioActive(false);
          setIsSynthesizing(false);
          if (synthesisRetryCountRef.current < 2) {
            synthesisRetryCountRef.current += 1;
            setSynthesisError('Reintentando conexión con Azure Neural...');
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            const retryGen = speechRequestGenRef.current;
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              if (isMountedRef.current && isPlayingRef.current && speechRequestGenRef.current === retryGen) {
                speakDialogueLineRef.current?.(index, safeWordIdx);
              }
            }, 800);
          } else {
            setSynthesisError('Conexión con Azure Neural inestable. Haz clic en Reproducir para reintentar.');
            isPlayingRef.current = false;
            setIsPlaying(false);
          }
        };

        if (!isMountedRef.current || !isPlayingRef.current || isManualInterruptionRef.current) {
          audio.pause();
          setIsAudioActive(false);
          return;
        }

        try {
          await audio.play();
        } catch (playErr: unknown) {
          if (speechRequestGenRef.current !== reqGen) return;
          const isAbort =
            playErr instanceof Error &&
            (playErr.name === 'AbortError' ||
              playErr.message.includes('interrupted') ||
              playErr.message.includes('pause'));
          if (!isMountedRef.current || isAbort || isManualInterruptionRef.current || isScrubbingRef.current || !isPlayingRef.current) {
            setIsAudioActive(false);
            return;
          }
          throw playErr;
        }
        return;
      } catch (err: unknown) {
        if (speechRequestGenRef.current !== reqGen) return;
        setIsSynthesizing(false);
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' ||
            err.message.includes('interrupted') ||
            err.message.includes('pause'));
        if (!isMountedRef.current || isAbort || isManualInterruptionRef.current || isScrubbingRef.current || !isPlayingRef.current) {
          setIsAudioActive(false);
          return;
        }
        console.warn('[NeuralTTS] Error en síntesis de voz neuronal:', err);
        setIsAudioActive(false);

        if (synthesisRetryCountRef.current < 2) {
          synthesisRetryCountRef.current += 1;
          setSynthesisError(archive ? 'Recuperando audio guardado...' : 'Reintentando enlace con voz Azure Neural...');
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            if (isMountedRef.current && isPlayingRef.current && speechRequestGenRef.current === reqGen) {
              speakDialogueLineRef.current?.(index, safeWordIdx);
            }
          }, 800);
        } else {
          setSynthesisError(archive ? 'No se pudo recuperar el audio completo. Revisa Drive y vuelve a reproducir.' : 'No se pudo conectar con Azure Neural. Haz clic en Reproducir para reintentar.');
          setIsPlaying(false);
          isPlayingRef.current = false;
        }
        return;
      }
  }, [podcast, edgeSofiaVoice, edgeMateoVoice, stopCurrentAudio, advanceToNextLine, segmentStartGlobalIndices, setWordPosition, recordRealSegmentDuration, loadTurn, archive]);

  // Mantener referencia mutable siempre actualizada
  useLayoutEffect(() => {
    speakDialogueLineRef.current = speakDialogueLine;
  }, [speakDialogueLine]);

  // Cambio de velocidad sin reiniciar el guion ni la posición de palabra
  const handleSpeedChange = (newSpeed: number) => {
    setPlaybackSpeed(newSpeed);
    playbackSpeedRef.current = newSpeed;

    const updated = savePodcastSettings({ playbackSpeed: newSpeed });
    if (googleDriveService.isLinked() || googleDriveService.getValidAccessToken()) {
      googleDriveService.syncPodcastSettingsToDrive(updated).catch(console.warn);
    }

    if (audioPlayerRef.current) {
      audioPlayerRef.current.playbackRate = newSpeed;
    }
  };

  const playVoiceSample = async (text: string, voice: string) => {
    stopCurrentAudio();
    isPlayingRef.current = false;
    setIsPlaying(false);
    const previewGen = speechRequestGenRef.current;
    const isCurrent = () => isMountedRef.current && speechRequestGenRef.current === previewGen;
    setIsTestingVoice(true);
    try {
      const testUrl = await synthesizeAzureEdgeSpeech(text, voice);
      if (!isCurrent()) return;
      if (!audioPlayerRef.current) audioPlayerRef.current = new Audio();
      const audio = audioPlayerRef.current;
      audio.muted = false;
      audio.src = testUrl;
      audio.playbackRate = 1;
      setActiveAzureAudioUrl(testUrl);
      const finishSample = () => {
        if (isCurrent()) setIsTestingVoice(false);
      };
      audio.onended = finishSample;
      audio.onerror = finishSample;
      await audio.play();
    } catch (err: unknown) {
      if (!isCurrent()) return;
      setIsTestingVoice(false);
      const isAbort = err instanceof Error && /abort|interrupted|pause/i.test(`${err.name} ${err.message}`);
      if (!isAbort) {
        const msg = err instanceof Error ? err.message : String(err);
        setSynthesisError('Error al reproducir voz Azure Neural: ' + (msg || 'Error de conexión'));
      }
    }
  };

  const previewAzureVoiceSample = (e: React.MouseEvent, voiceOption: AzureEdgeVoiceOption) => {
    e.stopPropagation();
    const cleanName = voiceOption.name.replace(' Neural', '');
    return playVoiceSample(`¡Hola! Soy ${cleanName} con la voz natural y emotiva de Microsoft Azure.`, voiceOption.id);
  };

  const testVoiceSample = (speaker: 'sofia' | 'mateo') => {
    const isSofia = speaker === 'sofia';
    const text = isSofia
      ? `¡Hola! Soy Sofía en ${theme === 'kitty' ? 'Kitty Study' : 'Contrareloj Study'}. ¡Me alegra mucho que estemos repasando juntos hoy!`
      : '¡Y yo soy Mateo! Vamos a profundizar en cada concepto para que apruebes con la máxima nota.';
    return playVoiceSample(text, isSofia ? edgeSofiaVoice : edgeMateoVoice);
  };

  // Los saltos por palabra y por tiempo comparten un único reloj y un solo reinicio cancelable.
  const seekToPosition = useCallback((
    segment: number, word: number, secs: number, offset: number, forcePlay?: boolean
  ) => {
    currentPlaybackSecsRef.current = secs;
    setCurrentPlaybackSecs(secs);
    setWordPosition((segmentStartGlobalIndices[segment] || 0) + word, segment, word, secs, true);
    const willPlay = forcePlay ?? isPlayingRef.current;
    const audio = audioPlayerRef.current;
    const sameSegment = loadedAudioSegmentRef.current === segment;
    if (audio && sameSegment && !isMutedRef.current && audio.duration && Number.isFinite(audio.duration)) {
      isManualInterruptionRef.current = false;
      isAudioSeekingRef.current = true;
      if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
      const finishSeek = () => {
        if (seekClearTimerRef.current) clearTimeout(seekClearTimerRef.current);
        seekClearTimerRef.current = null;
        audio.onseeked = null;
        isAudioSeekingRef.current = false;
      };
      audio.onseeked = finishSeek;
      seekClearTimerRef.current = setTimeout(finishSeek, 350);
      const maxOffset = Math.max(0, audio.duration - (willPlay ? 0.15 : 0.01));
      audio.currentTime = Math.max(0, Math.min(maxOffset, offset));
      setIsPlaying(willPlay);
      isPlayingRef.current = willPlay;
      if (!willPlay) audio.pause();
      else if (audio.paused) audio.play().catch(console.warn);
      return;
    }

    isManualInterruptionRef.current = true;
    stopCurrentAudio();
    const restartGen = speechRequestGenRef.current;
    seekRestartTimerRef.current = setTimeout(() => {
      seekRestartTimerRef.current = null;
      if (!isMountedRef.current || speechRequestGenRef.current !== restartGen) return;
      isManualInterruptionRef.current = false;
      isPlayingRef.current = willPlay;
      setIsPlaying(willPlay);
      if (willPlay) speakDialogueLineRef.current?.(segment, word);
    }, 60);
  }, [segmentStartGlobalIndices, setWordPosition, stopCurrentAudio]);

  // Navegar a una palabra global específica en el podcast
  const seekToGlobalWord = useCallback((targetGlobalIndex: number, forcePlay?: boolean) => {
    if (allWords.length === 0) return;
    const safeGlobal = Math.max(0, Math.min(allWords.length - 1, targetGlobalIndex));
    const target = allWords[safeGlobal];
    if (!target) return;

    // Calcular instante exacto usando la línea de tiempo real unificada
    const tl = segmentTimelinesRef.current[target.segmentIndex];
    const words = wordsBySegment[target.segmentIndex];
    const ratio = words?.length ? Math.min(0.99, target.wordIndexInSegment / words.length) : 0;
    const measured = loadedAudioSegmentRef.current === target.segmentIndex ? audioPlayerRef.current?.duration : undefined;
    const duration = measured && Number.isFinite(measured) ? measured : (tl?.durationSecs || 0);
    const secs = tl ? tl.startSecs + ratio * tl.durationSecs : currentPlaybackSecsRef.current;
    seekToPosition(target.segmentIndex, target.wordIndexInSegment, secs, ratio * duration, forcePlay);
  }, [allWords, wordsBySegment, seekToPosition]);

  // Navegar a un segundo específico en el podcast de forma continua y suave usando la línea de tiempo real
  const seekToTime = useCallback((targetSecs: number, forcePlay?: boolean) => {
    if (!wordsBySegment.length) return;
    const timelines = segmentTimelinesRef.current;
    const safeSecs = Math.max(0, Math.min(totalDurationSecs, targetSecs));

    // Encontrar qué segmento real corresponde al segundo destino
    let targetSegIdx = 0;
    for (let i = 0; i < timelines.length; i++) {
      if (timelines[i].startSecs <= safeSecs) {
        targetSegIdx = i;
      } else {
        break;
      }
    }

    const segTl = timelines[targetSegIdx];
    const segStartSecs = segTl ? segTl.startSecs : 0;
    const segDuration = segTl ? Math.max(0.5, segTl.durationSecs) : 15;
    const offsetInSeg = Math.max(0, safeSecs - segStartSecs);

    const wordCount = wordsBySegment[targetSegIdx]?.length ?? 0;
    const wordRatio = Math.max(0, Math.min(0.99, offsetInSeg / segDuration));
    const approxWordIdx = Math.floor(wordRatio * wordCount);
    seekToPosition(targetSegIdx, approxWordIdx, safeSecs, offsetInSeg, forcePlay);
  }, [wordsBySegment, totalDurationSecs, seekToPosition]);

  // Avanzar o retroceder segundos (ej. -10s o +10s)
  const handleSkipSeconds = useCallback((deltaSecs: number) => {
    const target = currentPlaybackSecsRef.current + deltaSecs;
    seekToTime(target);
  }, [seekToTime]);

  // Control interactivo del slider continuo
  const handleProgressPointerDown = useCallback(() => {
    isManualInterruptionRef.current = true;
    isScrubbingRef.current = true;
    setIsScrubbing(true);
    wasPlayingBeforeScrubRef.current = isPlayingRef.current;

    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
    }
    setIsAudioActive(false);
  }, []);

  const handleProgressChange = useCallback((stepVal: number) => {
    if (totalDurationSecs <= 0) return;
    const ratio = Math.max(0, Math.min(1, stepVal / 1000));
    const targetSecs = ratio * totalDurationSecs;
    currentPlaybackSecsRef.current = targetSecs;
    setCurrentPlaybackSecs(targetSecs);

    const timelines = segmentTimelinesRef.current;
    if (timelines.length > 0) {
      let previewSeg = 0;
      for (let i = 0; i < timelines.length; i++) {
        if (timelines[i].startSecs <= targetSecs) {
          previewSeg = i;
        } else {
          break;
        }
      }
      if (previewSeg !== currentLineIndexRef.current) {
        currentLineIndexRef.current = previewSeg;
        setCurrentLineIndex(previewSeg);
      }
    }
  }, [totalDurationSecs]);

  const handleProgressPointerUp = useCallback((e?: React.SyntheticEvent | Event) => {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    setIsScrubbing(false);

    let targetSecs = currentPlaybackSecsRef.current;
    if (e && 'target' in e && (e.target as HTMLInputElement)?.value !== undefined) {
      const inputVal = Number((e.target as HTMLInputElement).value);
      if (!isNaN(inputVal) && totalDurationSecs > 0) {
        targetSecs = (Math.max(0, Math.min(1000, inputVal)) / 1000) * totalDurationSecs;
      }
    }

    const shouldResume = wasPlayingBeforeScrubRef.current;
    seekToTime(targetSecs, shouldResume);
  }, [seekToTime, totalDurationSecs]);

  // Listener global de pointerup para asegurar que si el usuario suelta fuera de la barra, se consolide el salto
  useEffect(() => {
    if (!isScrubbing) return;

    const onGlobalPointerUp = () => {
      handleProgressPointerUp();
    };

    window.addEventListener('pointerup', onGlobalPointerUp);
    window.addEventListener('pointercancel', onGlobalPointerUp);
    return () => {
      window.removeEventListener('pointerup', onGlobalPointerUp);
      window.removeEventListener('pointercancel', onGlobalPointerUp);
    };
  }, [isScrubbing, handleProgressPointerUp]);



  // Adelantar o atrasar a un segmento completo
  const handleSeek = useCallback((targetIndex: number, forcePlay?: boolean) => {
    if (!dialogue?.length) return;
    const safeIdx = Math.max(0, Math.min(dialogue.length - 1, targetIndex));
    const targetGlobal = segmentStartGlobalIndices[safeIdx] || 0;
    seekToGlobalWord(targetGlobal, forcePlay);
  }, [dialogue, segmentStartGlobalIndices, seekToGlobalWord]);

  const handleSkipBackward = () => {
    if (currentLineIndexRef.current > 0) {
      handleSeek(currentLineIndexRef.current - 1);
    }
  };

  const handleSkipForward = () => {
    if (podcast?.dialogue && currentLineIndexRef.current < podcast.dialogue.length - 1) {
      handleSeek(currentLineIndexRef.current + 1);
    }
  };

  // Alternar reproducción
  const handleTogglePlay = useCallback(() => {
    if (isGenerating) return;
    setSynthesisError(null);
    synthesisRetryCountRef.current = 0;
    if (isPlayingRef.current) {
      setIsPlaying(false);
      isPlayingRef.current = false;
      isManualInterruptionRef.current = true;
      setCurrentPlaybackSecs(currentPlaybackSecsRef.current);
      stopCurrentAudio();
      setWordPosition(
        currentGlobalWordIndexRef.current,
        currentLineIndexRef.current,
        currentWordIndexRef.current,
        currentPlaybackSecsRef.current,
        true
      );
    } else {
      if (currentLineIndexRef.current === 0 && currentWordIndexRef.current === 0 && !isMutedRef.current) {
        playIntroChime();
      }
      setIsPlaying(true);
      isPlayingRef.current = true;
      isManualInterruptionRef.current = false;
      speakDialogueLineRef.current?.(currentLineIndexRef.current, currentWordIndexRef.current);
    }
  }, [isGenerating, stopCurrentAudio, playIntroChime, setWordPosition]);

  // Control de reproducción por teclado: Espacio (Play/Pausa) y Flechas (Adelantar / Retroceder 10s)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignorar si el usuario está interactuando con inputs, textareas, selects o elementos editables
      const activeElement = document.activeElement;
      const isInputFocused =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement ||
        Boolean(activeElement?.getAttribute('contenteditable'));

      if (isInputFocused) return;

      // Ignorar si hay algún modal abierto
      if (showVoiceModal || showConfirmReplaceModal) return;

      // No ejecutar si no hay podcast o si aún se está generando
      if (!podcast || isGenerating) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSkipSeconds(10);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSkipSeconds(-10);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    handleTogglePlay,
    handleSkipSeconds,
    showVoiceModal,
    showConfirmReplaceModal,
    podcast,
    isGenerating,
  ]);

  // Reiniciar episodio desde el principio
  const handleRestart = () => {
    setSynthesisError(null);
    synthesisRetryCountRef.current = 0;
    isManualInterruptionRef.current = true;
    stopCurrentAudio();
    loadedAudioSegmentRef.current = -1;
    if (audioPlayerRef.current) {
      audioPlayerRef.current.currentTime = 0;
    }
    currentPlaybackSecsRef.current = 0;
    setCurrentPlaybackSecs(0);
    setWordPosition(0, 0, 0, 0, true);

    const restartGen = speechRequestGenRef.current;
    seekRestartTimerRef.current = setTimeout(() => {
      seekRestartTimerRef.current = null;
      if (!isMountedRef.current || speechRequestGenRef.current !== restartGen) return;
      isManualInterruptionRef.current = false;
      if (isPlayingRef.current) {
        if (!isMutedRef.current) playIntroChime();
        speakDialogueLineRef.current?.(0, 0);
      }
    }, 60);
  };

  // Alternar silencio; al quitar silencio durante reproducción, sintetizar y reproducir el turno activo de inmediato
  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    isMutedRef.current = nextMuted;
    if (audioPlayerRef.current) {
      audioPlayerRef.current.muted = nextMuted;
    }
    if (isPlayingRef.current && !isScrubbingRef.current) {
      isManualInterruptionRef.current = false;
      speakDialogueLineRef.current?.(currentLineIndexRef.current, currentWordIndexRef.current);
    }
  };

  const handleCloseVoiceModal = () => {
    stopCurrentAudio(true);
    isPlayingRef.current = false;
    setIsPlaying(false);
    loadedAudioSegmentRef.current = -1;
    setIsTestingVoice(false);
    setShowVoiceModal(false);
    const updated = savePodcastSettings({ orientation: orientationInput.trim() });
    if (googleDriveService.isLinked() || googleDriveService.getValidAccessToken()) {
      googleDriveService.syncPodcastSettingsToDrive(updated).catch(console.warn);
    }
  };

  const prepareEpisode = (episode: NonNullable<StudyKit['podcast']>) =>
    preparePodcastArchive(episode, edgeSofiaVoice, edgeMateoVoice, (complete, total) => {
      if (isMountedRef.current) setGenerationStatus('Preparando audio · ' + complete + ' de ' + total);
    }, () => !isMountedRef.current);

  const archiveExisting = async () => {
    if (!podcast || !onUpdateKit || isGenerating || isPlaying) return;
    setIsGenerating(true);
    setSynthesisError(null);
    try {
      const complete = await prepareEpisode(podcast);
      const latest = currentKitRef.current.podcast;
      if (isMountedRef.current && latest?.id === podcast.id && latest.updatedAt === podcast.updatedAt &&
          latest.audio?.sha256 === podcast.audio?.sha256) {
        onUpdateKit({ ...currentKitRef.current, podcast: complete });
      }
    } catch {
      if (isMountedRef.current) setSynthesisError('No se pudo guardar el audio completo. Se conserva el episodio anterior.');
    } finally {
      if (isMountedRef.current) {
        setGenerationStatus('');
        setIsGenerating(false);
      }
    }
  };

  const pendingScript = useRef<{ key: string; episode: NonNullable<StudyKit['podcast']> } | null>(null);
  const handleGeneratePodcast = async (overrideOptions?: {
    format?: PodcastFormat;
    duration?: PodcastDuration;
    orientation?: string;
    isReplacement?: boolean;
  }) => {
    setIsGenerating(true);
    setGenerationStatus('Preparando guion y extensión...');
    setSynthesisError(null);

    const activeFormat = overrideOptions?.format || selectedFormat;
    const activeDuration = overrideOptions?.duration || selectedDuration;
    const activeOrientation = (
      overrideOptions?.orientation !== undefined ? overrideOptions.orientation : orientationInput
    ).trim();
    savePodcastSettings({ orientation: activeOrientation });

    if (overrideOptions?.isReplacement) {
      setReplacement({ format: activeFormat, duration: activeDuration, orientation: activeOrientation });
      setIsPlaying(false);
      isPlayingRef.current = false;
      loadedAudioSegmentRef.current = -1;
      stopCurrentAudio(true);
    }

    try {
      const seenMaterialKeys = new Set<string>();
      const dedupedChunks: string[] = [];
      const rawCandidates = [
        kit.sourceText,
        kit.studyGuideMarkdown,
        ...(kit.sourceMaterials?.map((m) => m.rawText) || []),
        kit.description,
      ];
      for (const candidate of rawCandidates) {
        const trimmed = (candidate || '').trim();
        if (!trimmed) continue;
        const normalizedKey = trimmed.replace(/\s+/g, ' ').slice(0, 600).toLowerCase();
        if (seenMaterialKeys.has(normalizedKey)) continue;
        seenMaterialKeys.add(normalizedKey);
        dedupedChunks.push(trimmed);
      }
      const fullSourceText = dedupedChunks.join('\n\n---\n\n').slice(0, 70000);

      const scriptKey = JSON.stringify([kit.id, activeFormat, activeDuration, activeOrientation, fullSourceText]);
      const generated = pendingScript.current?.key === scriptKey
        ? pendingScript.current.episode
        : await generateAIPodcast(
            fullSourceText,
            kit.title,
            kit.category,
            {
              format: activeFormat,
              duration: activeDuration,
              orientation: activeOrientation,
              previousPodcast: kit.podcast || undefined,
              onProgress: (status) => { if (isMountedRef.current) setGenerationStatus(status); },
            }
          );
      if (!isMountedRef.current) return;
      if (generated?.dialogue?.length) {
        if (onUpdateKit) {
          pendingScript.current = { key: scriptKey, episode: generated };
          const complete = await prepareEpisode(generated);
          pendingScript.current = null;
          if (!isMountedRef.current) return;
          // Conservar la posición y la caché anterior hasta que haya un episodio válido.
          if (overrideOptions?.isReplacement) setWordPosition(0, 0, 0, 0, true);
          onUpdateKit({ ...currentKitRef.current, podcast: complete });
        }
        setActiveTab('player');
        setReplacement(null);
      } else {
        setSynthesisError('No se pudo generar el nuevo episodio. Verifica tu configuración de IA e inténtalo de nuevo.');
      }
    } catch (e) {
      if (isMountedRef.current) {
        console.error(e);
        setSynthesisError(formatPodcastGenerationError(e));
      }
    } finally {
      if (isMountedRef.current) {
        setIsGenerating(false);
        setGenerationStatus('');
      }
    }
  };

  const renderConfirmReplaceModal = () => {
    const explicitReq = parseRequestedMinutesFromOrientation(orientationInput);
    const durationSubtitle =
      explicitReq?.label ||
      PODCAST_DURATION_OPTIONS.find((d) => d.id === selectedDuration)?.subtitle ||
      'Normal';
    return (
      <ConfirmReplacePodcastModal
        show={showConfirmReplaceModal}
        formatTitle={PODCAST_FORMAT_OPTIONS.find((f) => f.id === selectedFormat)?.title || 'Personalizado'}
        durationSubtitle={durationSubtitle}
        onClose={() => setShowConfirmReplaceModal(false)}
        onConfirm={async () => {
          setShowConfirmReplaceModal(false);
          setShowVoiceModal(false);
          await handleGeneratePodcast({
            format: selectedFormat,
            duration: selectedDuration,
            orientation: orientationInput,
            isReplacement: true,
          });
        }}
      />
    );
  };

  const handleSelectDuration = useCallback((nextDuration: PodcastDuration) => {
    setSelectedDuration(nextDuration);
    if (parseRequestedMinutesFromOrientation(orientationInput)) {
      const cleaned = stripExplicitDurationFromOrientation(orientationInput);
      setOrientationInput(cleaned);
      savePodcastSettings({ orientation: cleaned });
    }
  }, [orientationInput]);

  const renderVoiceModal = () => (
    <PodcastVoiceModal
      show={showVoiceModal}
      voiceModalTab={voiceModalTab}
      onTabChange={setVoiceModalTab}
      onClose={handleCloseVoiceModal}
      edgeSofiaVoice={edgeSofiaVoice}
      onSelectEdgeSofiaVoice={setEdgeSofiaVoice}
      edgeMateoVoice={edgeMateoVoice}
      onSelectEdgeMateoVoice={setEdgeMateoVoice}
      isTestingVoice={isTestingVoice}
      onPreviewAzureVoice={previewAzureVoiceSample}
      onTestVoiceSample={testVoiceSample}
      selectedFormat={selectedFormat}
      onSelectFormat={setSelectedFormat}
      selectedDuration={selectedDuration}
      onSelectDuration={handleSelectDuration}
      orientationInput={orientationInput}
      onOrientationChange={setOrientationInput}
      onRequestConfirmReplace={() => setShowConfirmReplaceModal(true)}
      isGenerating={isGenerating}
    />
  );

  const speeds = [0.75, 1, 1.25, 1.5, 2];

  if (replacement) {
    const replaceFormatTitle =
      PODCAST_FORMAT_OPTIONS.find((f) => f.id === replacement.format)?.title ||
      'Personalizado';
    const activeReq = parseRequestedMinutesFromOrientation(replacement.orientation);
    const replaceDurationSubtitle =
      activeReq?.label ||
      PODCAST_DURATION_OPTIONS.find((d) => d.id === replacement.duration)?.subtitle ||
      'Normal';

    return (
      <PodcastReplacingCard
        formatTitle={replaceFormatTitle}
        durationSubtitle={replaceDurationSubtitle}
        isGenerating={isGenerating}
        generationStatus={generationStatus}
        error={synthesisError}
        onRetry={() =>
          handleGeneratePodcast({
            ...replacement,
            isReplacement: true,
          })
        }
        onCancelRestore={() => {
          pendingScript.current = null;
          setSynthesisError(null);
          setReplacement(null);
        }}
      />
    );
  }

  if (!podcast || !podcast.dialogue || podcast.dialogue.length === 0) {
    return (
      <PodcastSetupView
        selectedFormat={selectedFormat}
        onSelectFormat={setSelectedFormat}
        selectedDuration={selectedDuration}
        onSelectDuration={handleSelectDuration}
        orientationInput={orientationInput}
        onOrientationChange={setOrientationInput}
        edgeSofiaVoice={edgeSofiaVoice}
        edgeMateoVoice={edgeMateoVoice}
        isGenerating={isGenerating}
        generationStatus={generationStatus}
        error={synthesisError}
        onOpenVoiceModal={() => {
          setVoiceModalTab('azure');
          setShowVoiceModal(true);
        }}
        onGeneratePodcast={() => handleGeneratePodcast()}
      >
        {renderVoiceModal()}
        {renderConfirmReplaceModal()}
      </PodcastSetupView>
    );
  }

  if (!currentItem) return null;

  return (
    <div
      key={podcast.id || podcast.title}
      className="max-w-5xl w-full mx-auto px-3 sm:px-6 py-2 sm:py-3 h-full flex flex-col min-h-0 overflow-y-auto md:overflow-hidden animate-podcast-panel-enter"
    >
      {/* Top Controls Bar (Limpio y Espacioso) */}
      <div className="mb-2 sm:mb-3 pb-2 border-b border-thea-border shrink-0 flex items-center justify-between gap-3">
        {/* Selector de Pestañas [Reproductor | Transcripción] */}
        <div className={`flex items-center gap-1 rounded-xl p-1 text-xs shrink-0 border ${
          theme === 'dark'
            ? 'bg-thea-surface border-thea-border'
            : 'thea-glass-pill'
        }`}>
          <button
            type="button"
            onClick={() => setActiveTab('player')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-[transform,background-color,color,box-shadow] duration-150 cursor-pointer text-xs ${
              activeTab === 'player'
                ? (theme === 'light' ? 'bg-white/90 text-zinc-950 shadow-sm border border-white/80' : theme === 'kitty' ? 'bg-white/90 text-pink-700 shadow-sm border border-pink-200/90' : 'bg-white/10 text-white shadow-sm border border-white/10')
                : (theme === 'light' ? 'text-slate-600 hover:text-zinc-950' : theme === 'kitty' ? 'text-pink-700/80 hover:text-pink-950' : 'text-zinc-400 hover:text-white')
            }`}
          >
            Reproductor
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('transcript')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-[transform,background-color,color,box-shadow] duration-150 cursor-pointer text-xs ${
              activeTab === 'transcript'
                ? (theme === 'light' ? 'bg-white/90 text-zinc-950 shadow-sm border border-white/80' : theme === 'kitty' ? 'bg-white/90 text-pink-700 shadow-sm border border-pink-200/90' : 'bg-white/10 text-white shadow-sm border border-white/10')
                : (theme === 'light' ? 'text-slate-600 hover:text-zinc-950' : theme === 'kitty' ? 'text-pink-700/80 hover:text-pink-950' : 'text-zinc-400 hover:text-white')
            }`}
          >
            Transcripción
          </button>
        </div>

        {/* Acciones */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setVoiceModalTab('new_episode');
              setShowVoiceModal(true);
            }}
            className={`px-3.5 py-1.5 rounded-xl border font-semibold text-xs flex items-center gap-1.5 transition-[transform,background-color,border-color,color] duration-150 cursor-pointer active:scale-[0.985] ${
              theme === 'dark'
                ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.12] text-zinc-200 hover:text-white'
                : theme === 'kitty'
                ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                : 'thea-glass-pill thea-glass-pill-hover text-slate-900'
            }`}
            title="Crear un nuevo episodio con otras configuraciones de formato y duración"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Nuevo Episodio</span>
          </button>
        </div>
      </div>

      {activeTab === 'player' ? (
        <div className="flex-1 min-h-0 flex flex-col justify-between overflow-hidden">
          {/* Main Visual Player Card */}
          <div className={`flex-1 min-h-0 flex flex-col justify-between rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-7 relative overflow-hidden border ${
            theme === 'dark'
              ? 'bg-[#0e0b16]/95 border-white/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)]'
              : 'thea-glass-card text-zinc-950'
          }`}>
            {/* Background Glow */}
            <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-96 bg-violet-600/10 rounded-full blur-3xl pointer-events-none" />

            {/* Episode Title Row (Compact Header) */}
            <div className="relative z-10 mb-3 sm:mb-4 pb-2.5 sm:pb-3 border-b border-thea-border/30 shrink-0 flex items-center justify-between gap-3 flex-wrap">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className={`text-[10px] sm:text-xs font-bold uppercase tracking-wider ${
                    theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
                  }`}>
                    REPASO DE AUDIO DINÁMICO
                  </span>
                  {podcast.format && (
                    <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                      theme === 'dark'
                        ? 'bg-white/[0.05] text-zinc-300 border-white/[0.08]'
                        : theme === 'kitty'
                        ? 'bg-pink-100 text-pink-700 border-pink-200 font-bold'
                        : 'bg-slate-100 text-slate-700 border-slate-200 font-bold'
                    }`}>
                      {podcast.format === 'detailed'
                        ? 'Información detallada'
                        : podcast.format === 'brief'
                        ? 'Breve'
                        : podcast.format === 'critique'
                        ? 'Crítica'
                        : 'Debate'}
                    </span>
                  )}
                  {podcast.durationMode && (() => {
                    const explicitReq = podcast.orientation
                      ? parseRequestedMinutesFromOrientation(podcast.orientation)
                      : null;
                    const baseLabel =
                      podcast.durationMode === 'short'
                        ? 'Corto (-2 min)'
                        : podcast.durationMode === 'normal'
                        ? 'Normal (4-6 min)'
                        : 'Largo (10-30 min)';
                    return (
                      <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border tabular-nums ${
                        theme === 'dark'
                          ? 'bg-white/[0.05] text-zinc-300 border-white/[0.08]'
                          : theme === 'kitty'
                          ? 'bg-pink-100 text-pink-700 border-pink-200 font-bold'
                          : 'bg-slate-100 text-slate-700 border-slate-200 font-bold'
                      }`}>
                        {explicitReq ? `${baseLabel.split(' (')[0]} (${explicitReq.label})` : baseLabel}
                      </span>
                    );
                  })()}
                </div>
                <h2 className={`text-base sm:text-lg md:text-xl font-black leading-snug tracking-tight truncate ${
                  theme === 'dark' ? 'text-white' : 'text-zinc-950'
                }`}>
                  {cleanPodcastDialogueText(podcast.title) || podcast.title}
                </h2>
              </div>
              <span className={`text-xs sm:text-sm tabular-nums shrink-0 font-medium ${
                theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
              }`}>
                {archive ? 'Duración' : 'Duración estimada'}: {totalDurationLabel} min
                {archive && <span className="block text-right text-xs" title={archive.bytes + ' bytes'}>
                  {archive.bytes < 1000000
                    ? (archive.bytes / 1000).toLocaleString('es', { maximumFractionDigits: 2 }) + ' kB'
                    : (archive.bytes / 1000000).toLocaleString('es', { maximumFractionDigits: 2 }) + ' MB'}
                </span>}
              </span>
            </div>

            {!archive && onUpdateKit && (
              <button type="button" disabled={isGenerating || isPlaying} onClick={archiveExisting}
                className="mb-2 text-xs font-medium underline underline-offset-2 disabled:opacity-60">
                {isGenerating ? generationStatus : 'Guardar audio completo y medir duración'}
              </button>
            )}

            {/* Alerta visible si la síntesis de voz experimenta un error */}
            {synthesisError && (
              <div className="mb-2 px-3 py-1.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-2 shadow-lg animate-fadeIn shrink-0">
                <span className="flex-1 leading-relaxed font-medium text-left truncate">
                  {synthesisError}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowVoiceModal(true)}
                    className="px-2 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-zinc-200 hover:text-white font-semibold text-[11px]"
                  >
                    Ajustes
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSynthesisError(null);
                      handleTogglePlay();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-[11px] active:scale-95"
                  >
                    Reintentar
                  </button>
                </div>
              </div>
            )}

            {/* ── 2 COLUMNAS CON ESPACIADO GENEROSO Y REDISTRIBUCIÓN ARMÓNICA ── */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-8 flex-1 min-h-0 items-center relative z-10">
              {/* COLUMNA IZQUIERDA: Presentadores y Diálogo Activo */}
              <div className="md:col-span-7 flex flex-col justify-between h-full min-h-0 space-y-3 sm:space-y-4">
                {/* Host Cards + Equalizer Waveform Row */}
                <div className="flex items-center justify-between gap-4 shrink-0">
                  <div className="flex items-center gap-4">
                    {(podcast.hosts || []).map((host, idx) => {
                      const hostFirst = normalizeSpeakerKey((host?.name || 'H').split(' ')[0]);
                      const isCurrentHostSpeaking =
                        isPlaying &&
                        isAudioActive &&
                        normalizeSpeakerKey(currentItem.speaker).includes(hostFirst);

                      return (
                        <div key={idx} className="flex items-center gap-2.5">
                          <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl border flex items-center justify-center font-bold text-sm sm:text-base shadow-sm transition-[transform,background-color,border-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] relative ${
                            isCurrentHostSpeaking
                              ? theme === 'dark'
                                ? 'border-white/40 ring-4 ring-white/10 scale-105 shadow-white/5 bg-white/10 text-white'
                                : 'border-pink-400 ring-4 ring-pink-300/40 scale-105 bg-pink-100 text-pink-700'
                              : theme === 'dark'
                              ? 'border-white/[0.08] bg-white/[0.03] text-zinc-300 opacity-70'
                              : 'border-slate-200 bg-slate-100 text-zinc-800 opacity-80'
                          }`}>
                            {host.name.charAt(0)}
                            {isCurrentHostSpeaking && (
                              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-emerald-400 rounded-full border-2 border-white animate-pulse" />
                            )}
                          </div>
                          <div className="text-left">
                            <div className={`text-xs sm:text-sm font-bold leading-tight ${
                              theme === 'dark' ? 'text-white' : 'text-zinc-950'
                            }`}>{host.name}</div>
                            <div className={`text-[10px] sm:text-xs leading-tight ${
                              theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
                            }`}>{host.role}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Equalizer Waveform */}
                  {isPlaying && isAudioActive && (
                    <div className="flex items-center gap-1 h-6 shrink-0 animate-fadeIn" aria-hidden="true">
                      {[45, 70, 95, 60, 85, 100, 65, 50, 80, 90, 55, 70, 40].map((heightPct, i) => (
                        <span
                          key={i}
                          style={{
                            height: `${heightPct}%`,
                            animationDelay: `${(i % 5) * 110}ms`,
                          }}
                          className={`w-1 rounded-full animate-podcast-wave-bar origin-bottom ${
                            theme === 'kitty' ? 'bg-gradient-to-t from-pink-500 to-rose-400' : 'bg-gradient-to-t from-violet-500 to-zinc-100'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Current Active Dialogue Bubble */}
                <div className={`rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 shadow-inner text-left flex-1 min-h-0 flex flex-col justify-between border ${
                  theme === 'dark'
                    ? 'bg-white/[0.03] border-white/[0.08]'
                    : theme === 'kitty'
                    ? 'bg-pink-50/70 border-pink-200'
                    : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    <span className={`font-bold text-xs sm:text-sm flex items-center gap-2 ${
                      theme === 'dark' ? 'text-zinc-200' : 'text-zinc-950 font-black'
                    }`}>
                      <Volume2 className={`w-4 h-4 ${isAudioActive ? 'text-violet-400 animate-pulse' : theme === 'dark' ? 'text-zinc-500' : 'text-slate-400'}`} />
                      {currentItem.speaker}
                    </span>
                    <div className="flex items-center gap-2">
                      {isSynthesizing ? (
                        <span className={`text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 animate-pulse ${
                          theme === 'dark' ? 'bg-white/[0.05] border-white/10 text-zinc-300' : 'bg-pink-100 border-pink-200 text-pink-700'
                        }`}>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Sintetizando...</span>
                        </span>
                      ) : (
                        <span className={`text-[10px] sm:text-xs px-2.5 py-0.5 rounded-full border flex items-center gap-1.5 font-medium ${
                          theme === 'dark' ? 'bg-white/[0.05] border-white/10 text-zinc-300' : 'bg-slate-100 border-slate-200 text-slate-700'
                        }`}>
                          <Headphones className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          <span>Azure ({isFemalePodcastSpeaker(currentItem.speaker) ? (AZURE_EDGE_VOICES.find(v => v.id === edgeSofiaVoice)?.name || 'Elvira') : (AZURE_EDGE_VOICES.find(v => v.id === edgeMateoVoice)?.name || 'Álvaro')})</span>
                        </span>
                      )}
                      <span className={`text-xs font-mono tabular-nums ${
                        theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
                      }`}>
                        {segmentTimelines[currentLineIndex]?.timeLabel || currentItem.time}
                      </span>
                    </div>
                  </div>
                  <div className="text-sm sm:text-base font-medium leading-relaxed sm:leading-loose flex flex-wrap gap-x-2 gap-y-1 select-none overflow-y-auto max-h-32 sm:max-h-48 modal-smooth-scroll pr-1.5">
                    {currentSegmentWords.map((word, wIdx) => {
                      const isCurrent = wIdx === currentWordIndexInSegment;
                      const isPast = wIdx < currentWordIndexInSegment;
                      return (
                        <span
                          key={wIdx}
                          onClick={() => {
                            const baseGlobal = segmentStartGlobalIndices[currentLineIndex] || 0;
                            seekToGlobalWord(baseGlobal + wIdx);
                          }}
                          className={`cursor-pointer font-medium transition-colors duration-150 ${
                            theme === 'dark'
                              ? isCurrent
                                ? 'text-white underline decoration-violet-400 decoration-2 underline-offset-4'
                                : isPast
                                ? 'text-zinc-400 hover:text-white'
                                : 'text-zinc-500 hover:text-white'
                              : isCurrent
                              ? theme === 'kitty'
                                ? 'text-pink-700 underline decoration-pink-500 decoration-2 underline-offset-4 bg-pink-100/80 rounded shadow-[0_0_0_2px_rgba(244,114,182,0.22)]'
                                : 'text-zinc-950 underline decoration-rose-500 decoration-2 underline-offset-4 bg-rose-50/90 rounded shadow-[0_0_0_2px_rgba(244,63,94,0.18)]'
                              : isPast
                              ? 'text-zinc-600 hover:text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-950'
                          }`}
                          title={`Saltar a la palabra "${word}"`}
                        >
                          {word}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* COLUMNA DERECHA: Controles de Reproducción Amplios y Espaciados */}
              <div className="md:col-span-5 flex flex-col justify-between h-full min-h-0 border-t md:border-t-0 md:border-l border-thea-border/40 md:pl-7 pt-4 md:pt-0 space-y-4 sm:space-y-6">
                {/* 1. Scrubber Line */}
                <div className="w-full">
                  <div className="flex items-center justify-between text-xs sm:text-sm font-mono mb-2 tabular-nums">
                    <span className={`font-bold text-xs sm:text-sm ${
                      theme === 'dark' ? 'text-zinc-100' : 'text-zinc-950'
                    }`}>{currentTimeDisplay}</span>
                    <span className={`font-semibold font-sans ${
                      theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
                    }`}>
                      Segmento {currentLineIndex + 1} de {podcast.dialogue.length}
                    </span>
                    <span className={theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'}>{totalDurationLabel} min</span>
                  </div>

                  <div className="relative flex items-center group py-2">
                    <div className={`w-full h-2 group-hover:h-2.5 rounded-full overflow-hidden transition-[height,background-color] duration-150 relative ${
                      theme === 'dark' ? 'bg-white/10' : 'bg-slate-200'
                    }`}>
                      <div
                        className={`h-full rounded-full ${
                          theme === 'kitty'
                            ? 'bg-gradient-to-r from-pink-500 via-rose-400 to-pink-300'
                            : 'bg-gradient-to-r from-violet-500 via-indigo-500 to-zinc-200'
                        }`}
                        style={{
                          transformOrigin: 'left center',
                          transform: `scaleX(${progressPercent / 100})`,
                          transition: isPlaying && !isScrubbing ? 'transform 100ms linear' : undefined,
                        }}
                      />
                    </div>
                    <div className="absolute inset-x-0 -mx-3 px-3 py-2 overflow-hidden pointer-events-none">
                      <div
                        className="w-full"
                        style={{
                          transform: `translateX(${progressPercent}%)`,
                          transition: isPlaying && !isScrubbing ? 'transform 100ms linear' : undefined,
                        }}
                      >
                        <div className="-translate-x-1/2 w-4 h-4 rounded-full bg-white border border-zinc-300 shadow-md transition-transform group-hover:scale-125" />
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1000}
                      step={1}
                      value={Math.round(progressPercent * 10)}
                      onPointerDown={handleProgressPointerDown}
                      onChange={(e) => handleProgressChange(Number(e.target.value))}
                      onPointerUp={handleProgressPointerUp}
                      onKeyUp={handleProgressPointerUp}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                      title="Arrastra para avanzar o retroceder suavemente en el podcast"
                    />
                  </div>
                </div>

                {/* 2. Botones Primarios de Reproducción */}
                <div className="flex items-center justify-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={handleRestart}
                    className={`p-2.5 rounded-2xl border transition-colors cursor-pointer active:scale-95 ${
                      theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                    title="Reiniciar podcast desde el principio"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handleSkipBackward}
                    disabled={currentLineIndex === 0}
                    className={`p-2.5 rounded-2xl border transition-colors cursor-pointer active:scale-95 disabled:opacity-30 ${
                      theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                    title="Atrasar al segmento anterior"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(-10)}
                    disabled={currentPlaybackSecs <= 0}
                    className={`px-3 py-1.5 rounded-2xl border transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer flex items-center gap-0.5 font-bold text-xs sm:text-sm font-mono tabular-nums active:scale-95 disabled:opacity-30 ${
                      theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300 hover:text-white'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                    title="Retroceder 10 segundos"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>-10s</span>
                  </button>

                  {/* Play / Pausa Botón Central Ampliado */}
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={handleTogglePlay}
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl sm:rounded-3xl active:scale-95 transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] shadow-xl sm:shadow-2xl flex items-center justify-center font-bold cursor-pointer shrink-0 ${
                      theme === 'kitty'
                        ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-pink-500/25'
                        : theme === 'light'
                        ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/25'
                        : 'bg-white hover:bg-zinc-200 text-zinc-950'
                    }`}
                    title={isPlaying ? 'Pausar' : 'Reproducir'}
                  >
                    {isPlaying ? (
                      <Pause className="w-6 h-6 fill-current" />
                    ) : (
                      <Play className="w-6 h-6 fill-current ml-0.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSkipSeconds(10)}
                    disabled={currentPlaybackSecs >= totalDurationSecs}
                    className={`px-3 py-1.5 rounded-2xl border transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer flex items-center gap-0.5 font-bold text-xs sm:text-sm font-mono tabular-nums active:scale-95 disabled:opacity-30 ${
                      theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300 hover:text-white'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                    title="Adelantar 10 segundos"
                  >
                    <span>+10s</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={handleSkipForward}
                    disabled={currentLineIndex >= podcast.dialogue.length - 1}
                    className={`p-2.5 rounded-2xl border transition-colors cursor-pointer active:scale-95 disabled:opacity-30 ${
                      theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                    title="Adelantar al siguiente segmento"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>

                {/* 3. Controles Secundarios: Silenciar y Velocidad */}
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-thea-border/40">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border transition-[transform,background-color,border-color,color] duration-150 cursor-pointer text-xs sm:text-sm active:scale-95 ${
                      isMuted
                        ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                        : theme === 'dark'
                        ? 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
                        : theme === 'kitty'
                        ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                        : 'thea-glass-pill thea-glass-pill-hover text-slate-700'
                    }`}
                    title={isMuted ? 'Activar sonido' : 'Silenciar sonido'}
                  >
                    {isMuted ? (
                      <VolumeX className="w-4 h-4 text-rose-400" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                    <span className="font-semibold">{isMuted ? 'Mudo' : 'Sonido'}</span>
                  </button>

                  <div className={`flex items-center gap-1 rounded-xl p-1 text-xs border ${
                    theme === 'dark' ? 'bg-white/[0.025] border-white/[0.08]' : 'thea-glass-pill'
                  }`}>
                    {speeds.map(s => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => handleSpeedChange(s)}
                        className={`px-2.5 py-1 rounded-lg font-bold transition-[transform,background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer text-xs tabular-nums ${
                          playbackSpeed === s
                            ? theme === 'kitty'
                              ? 'bg-pink-500 text-white shadow-sm font-black'
                              : theme === 'light'
                              ? 'bg-slate-900 text-white shadow-sm font-black'
                              : 'bg-white text-zinc-950 shadow-sm font-black'
                            : theme === 'dark'
                            ? 'text-zinc-400 hover:text-white'
                            : 'text-slate-600 hover:text-zinc-950'
                        }`}
                      >
                        {s}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto modal-smooth-scroll">
          <PodcastTranscriptView
            dialogue={podcast.dialogue}
            currentLineIndex={currentLineIndex}
            segmentTimes={segmentTimelines.map(t => t.timeLabel)}
            onSelectLine={(idx) => {
              handleSeek(idx, true);
              setActiveTab('player');
            }}
          />
        </div>
      )}

      {renderVoiceModal()}
      {renderConfirmReplaceModal()}
    </div>
  );
};
