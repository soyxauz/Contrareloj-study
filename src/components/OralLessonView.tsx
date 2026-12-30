import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { StudyKit } from '../types';
import { useTheme } from '../services/themeService';
import {
  Settings,
  Loader2,
  Send,
  Bot,
  Mic,
  Volume2,
  VolumeX,
  Keyboard,
  Square,
  AlertTriangle,
  RotateCcw,
    History,
  X,
  ArrowLeft,
} from 'lucide-react';
import { askTheaAI, getGroqKeyPool, pickActiveGroqKey, GROQ_WHISPER_MODEL, partitionDocumentIntoSections } from '../services/aiService';
import { synthesizeAzureEdgeSpeech, prefetchAzureEdgeSpeech } from '../services/azureEdgeTtsService';
import { FormattedText } from './FormattedText';
import { startWhisperRecording, isWhisperMicSupported, isMeaningfulSpeech, type WhisperRecording } from '../services/whisperMic';
import { PersistentSpeechPlayer } from '../utils/mobileAudioPlayer';
import {
  extractSessionPreferences,
  resolveOralTargetSection,
  splitForSpeechAdaptive,
} from '../engine/oralSessionPlanner';

interface OralLessonViewProps {
  kit: StudyKit;
  onOpenAISettings?: () => void;
  onNavigateToChat?: () => void;
}

interface Message {
  id: string;
  sender: 'thea' | 'user';
  text: string;
  timestamp: string;
}

const VOICE = 'es-CO-SalomeNeural';

const getPreferredSpeechLang = (): string => {
  if (typeof navigator !== 'undefined' && navigator.language) {
    const nav = navigator.language.toLowerCase();
    if (nav === 'es-419' || nav === 'es-us' || nav.includes('co')) return 'es-419';
  }
  return 'es-419';
};

type OralMode = 'exam' | 'conversation';

const TTS_RATE = '+25%';

const ORAL_EXAM_DIRECTIVE = `[MODO LECCIÓN ORAL - EXAMEN ADAPTATIVO Y CLARIDAD PEDAGÓGICA: tu respuesta se leerá en voz alta de inmediato]
Reglas obligatorias:
1. Habla fluido, humano y cercano en lenguaje hablado natural. NUNCA uses listas, viñetas, tablas, títulos markdown, negritas ni símbolos raros.
2. EXTENSIÓN ADAPTATIVA: Para preguntar o dar una indicación rápida, usa 2 a 4 frases ágiles. Cuando debas EXPLICAR un concepto, aclarar una duda o corregir una respuesta errónea, tómate 4 a 8 frases claras (con analogías o ejemplos concretos si hace falta) hasta que el concepto quede completamente claro.
3. Evalúa con precisión si la respuesta del estudiante fue correcta, parcial o incorrecta. Si el estudiante falla o duda, explica directamente la respuesta correcta y su fundamento antes de continuar.
4. Tras evaluar y explicar, concluye formulando UNA sola nueva pregunta enfocada en la sección activa asignada o en ángulos distintos (definición, causa-efecto, caso aplicado, cifras o comparación).
5. Si el estudiante dice "empezar", haz la primera pregunta directamente sobre un concepto relevante.

El estudiante responde: `;

const CONVERSATION_DIRECTIVE = `[MODO CONVERSATORIO TUTOR LIBRE: tu respuesta se leerá en voz alta de inmediato]
Reglas obligatorias:
1. Habla de forma natural, cálida, clara y pedagógica en lenguaje hablado. NUNCA uses listas, viñetas, tablas, títulos markdown ni símbolos.
2. EXTENSIÓN ADAPTATIVA LIBRE PARA EXPLICAR: Si el estudiante pregunta un concepto, pide aclaración o plantea una duda compleja, desarrolla una explicación cristalina de 4 a 8 frases con ejemplos cotidianos, analogías o comparaciones hasta que quede perfectamente claro. Si es solo un intercambio ágil, mantén 2 a 4 frases.
3. Dialoga con el estudiante integrando las distintas secciones del documento, adapta el nivel, profundidad y estilo a cualquier preferencia que te haya pedido, y conecta ideas sin convertir la charla en un examen rígido.
4. Termina con un comentario reflexivo o una pregunta abierta ligera que invite a seguir explorando el tema.

El estudiante dice: `;

const SR: any =
  typeof window !== 'undefined'
    ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    : null;

// Cada kit tiene su propio historial, solicitudes y recursos de micrófono.
export const OralLessonView: React.FC<OralLessonViewProps> = (props) => (
  <OralLessonSession key={props.kit.id} {...props} />
);

const OralLessonSession: React.FC<OralLessonViewProps> = ({
  kit,
  onOpenAISettings,
  onNavigateToChat,
}) => {
  const { theme } = useTheme();
  const [mode, setMode] = useState<OralMode>('exam');
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'oral-init',
      sender: 'thea',
      text: `Bienvenido a tu lección oral sobre "${kit.title}". Te haré preguntas habladas como en un examen real y evaluaré tus respuestas en voz alta. ¿Listo para empezar? Pulsa el micrófono o la barra espaciadora.`,
      timestamp: 'Ahora',
    },
  ]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [handsFree, setHandsFree] = useState(true);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [showTextInput, setShowTextInput] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [speechLang, setSpeechLang] = useState<string>(getPreferredSpeechLang);

  const [aiSettingsVersion, setAiSettingsVersion] = useState(0);
  useEffect(() => {
    const refreshKeys = () => setAiSettingsVersion(v => v + 1);
    window.addEventListener('thea_ai_settings_changed', refreshKeys);
    return () => window.removeEventListener('thea_ai_settings_changed', refreshKeys);
  }, []);

  const whisperPool = useMemo(() => {
    void aiSettingsVersion;
    return getGroqKeyPool('oral');
  }, [aiSettingsVersion]);
  const useWhisper = whisperPool.length > 0 && isWhisperMicSupported();
  const useWhisperRef = useRef(useWhisper);
  const whisperRef = useRef<WhisperRecording | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);

  // Estados y refs para interrupción fluida
  const [isInterrupted, setIsInterrupted] = useState(false);
  const isPausedForInterruptionRef = useRef(false);
  const isInterruptionContextRef = useRef(false);
  const bargeInRef = useRef<WhisperRecording | null>(null);
  const handleInterruptionRef = useRef<(text: string) => Promise<void>>(async () => {});
  const lastTheaStatementRef = useRef<string>(messages[0]?.text || kit.title);

  // Refs de sincronización
  const modeRef = useRef<OralMode>(mode);
  const voiceOnRef = useRef(voiceOn);
  const handsFreeRef = useRef(handsFree);
  const listeningRef = useRef(listening);
  const speakingRef = useRef(speaking);
  const isTypingRef = useRef(isTyping);
  const transcribingRef = useRef(transcribing);
  const speechLangRef = useRef<string>(getPreferredSpeechLang());
  const fallbackAttemptsRef = useRef(0);
  const isBraveRef = useRef(false);
  const messagesRef = useRef(messages);
  const isMountedRef = useRef(true);
  const pendingTurnRef = useRef<AbortController | null>(null);
  const recordingGeneration = useRef(0);

  // Planificador de cobertura por secciones y preferencias persistentes de la sesión oral
  const documentSections = useMemo(
    () => partitionDocumentIntoSections(kit.chunks, kit.sourceText || kit.description || ''),
    [kit.chunks, kit.sourceText, kit.description]
  );
  const sessionPreferencesRef = useRef<string[]>([]);
  const currentSectionIdxRef = useRef(0);
  const coveredSectionIndicesRef = useRef<number[]>([0]);
  const turnsInSectionRef = useRef(0);

  const isListeningDesiredRef = useRef(false);
  const transcriptBufferRef = useRef('');
  const accumulatedFromPreviousSessionsRef = useRef('');
  const restartTimeoutRef = useRef<any>(null);
  const silenceTimeoutRef = useRef<any>(null);

  const stopListeningRef = useRef<(shouldSend?: boolean) => void>(() => {});
  const startListeningRef = useRef<(isFallback?: boolean) => Promise<void>>(async () => {});
  const startOralLessonRef = useRef<() => void>(() => {});

  // Actualizar las lecturas de eventos de voz únicamente cuando React confirma la vista.
  useLayoutEffect(() => {
    useWhisperRef.current = useWhisper;
    modeRef.current = mode;
    voiceOnRef.current = voiceOn;
    handsFreeRef.current = handsFree;
    listeningRef.current = listening;
    speakingRef.current = speaking;
    isTypingRef.current = isTyping;
    transcribingRef.current = transcribing;
    speechLangRef.current = speechLang;
    messagesRef.current = messages;
  }, [useWhisper, mode, voiceOn, handsFree, listening, speaking, isTyping, transcribing, speechLang, messages]);

  const recognitionRef = useRef<any>(null);
  const speechPlayerRef = useRef<PersistentSpeechPlayer | null>(null);
  const getSpeechPlayer = (): PersistentSpeechPlayer => {
    if (!speechPlayerRef.current) {
      speechPlayerRef.current = new PersistentSpeechPlayer();
    }
    return speechPlayerRef.current;
  };
  const blockedSpeechRef = useRef<string>('');
  const [hasBlockedVoice, setHasBlockedVoice] = useState(false);
  const speakToken = useRef(0);
  const handleSendRef = useRef<(display: string, prompt?: string) => Promise<void>>(async () => {});

  const canListen = Boolean(SR) || useWhisper;

  // Detección de Brave Browser
  useEffect(() => {
    const detectBrave = async () => {
      try {
        if (typeof navigator !== 'undefined' && (navigator as any).brave) {
          const isBrave =
            typeof (navigator as any).brave.isBrave === 'function'
              ? await (navigator as any).brave.isBrave()
              : true;
          isBraveRef.current = Boolean(isBrave);
        }
      } catch {}
    };
    detectBrave();
  }, []);

  const stopBargeInListener = useCallback(() => {
    isPausedForInterruptionRef.current = false;
    if (isMountedRef.current) setIsInterrupted(false);
    const rec = bargeInRef.current;
    bargeInRef.current = null;
    rec?.cancel();
  }, []);

  const stopSpeaking = useCallback(() => {
    speakToken.current++;
    stopBargeInListener();
    speechPlayerRef.current?.stop();
    if (isMountedRef.current) setSpeaking(false);
  }, [stopBargeInListener]);

  // Invalidar las respuestas de este kit antes de desmontar el reproductor.
  useLayoutEffect(() => {
    isMountedRef.current = true;
    const handleVisibilityChange = () => {
      if (document.hidden) stopSpeaking();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      pendingTurnRef.current?.abort();
      pendingTurnRef.current = null;
      stopSpeaking();
      stopListeningRef.current(false);
      speechPlayerRef.current?.dispose();
      speechPlayerRef.current = null;
    };
  }, [stopSpeaking]);

  // ───────────────────────── CONTROL DE ESPACIO (ACCION IDENTICA AL BOTON CENTRAL) ─────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        showHistoryModal ||
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            Boolean(target.closest('button, a, select, [role="button"]'))))
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        getSpeechPlayer().unlock();

        // 1. Si Thea está hablando: la tecla Espacio la pausa e inicia el micrófono de inmediato para hablar
        if (speakingRef.current) {
          isInterruptionContextRef.current = true;
          stopSpeaking();
          startListeningRef.current();
          return;
        }

        // 2. Si el micrófono está escuchando: detener y enviar a transcribir manualmente
        if (listeningRef.current) {
          stopListeningRef.current(true);
          return;
        }

        if (isTypingRef.current || transcribingRef.current) {
          return;
        }

        // 3. Si está inactivo: pulsar Espacio inicia la lección o la escucha
        if (messagesRef.current.length <= 1) {
          startOralLessonRef.current();
        } else {
          startListeningRef.current();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        showHistoryModal ||
        (target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            Boolean(target.closest('button, a, select, [role="button"]'))))
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    // Usar useCapture = true para interceptar antes del evento nativo del botón enfocado
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keyup', handleKeyUp, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keyup', handleKeyUp, true);
    };
  }, [showHistoryModal, stopSpeaking]);

  // ───────────────────────── VOZ: SALIDA (TTS) ─────────────────────────
  const playUrl = (url: string) => getSpeechPlayer().play(url);

  const speak = async (text: string): Promise<boolean> => {
    if (!isMountedRef.current) return false;
    stopSpeaking();
    blockedSpeechRef.current = '';
    setHasBlockedVoice(false);
    const token = ++speakToken.current;
    const chunks = splitForSpeechAdaptive(text);
    if (chunks.length === 0) return false;
    setVoiceError('');
    setSpeaking(true);

    try {
      for (let i = 0; i < chunks.length; i++) {
        if (!isMountedRef.current || token !== speakToken.current) {
          stopBargeInListener();
          return false;
        }
        // Ventana deslizante de pre-carga de los siguientes 2 bloques para no saturar red/memoria en explicaciones largas
        for (let lookahead = 1; lookahead <= 2; lookahead++) {
          if (i + lookahead < chunks.length) {
            prefetchAzureEdgeSpeech(chunks[i + lookahead], VOICE, TTS_RATE);
          }
        }
        let url: string | null = null;
        try {
          url = await synthesizeAzureEdgeSpeech(chunks[i], VOICE, TTS_RATE);
        } catch (err) {
          console.warn('[OralLesson] Error al sintetizar audio con Azure Neural:', err);
          url = null;
        }
        if (!isMountedRef.current || token !== speakToken.current) {
          stopBargeInListener();
          return false;
        }
        if (!url) {
          setVoiceError('No se pudo conectar con la voz Azure Neural. Verifica tu conexión e inténtalo de nuevo.');
          return false;
        }
        const outcome = await playUrl(url);
        if (outcome === 'stopped' || !isMountedRef.current || token !== speakToken.current) {
          stopBargeInListener();
          return false;
        }
        if (outcome === 'blocked') {
          blockedSpeechRef.current = chunks.slice(i).join(' ');
          setHasBlockedVoice(true);
          setVoiceError('Toca "Escuchar respuesta" para continuar la narración en este navegador.');
          return false;
        }
      }
      return isMountedRef.current && token === speakToken.current;
    } finally {
      stopBargeInListener();
      if (isMountedRef.current && token === speakToken.current) setSpeaking(false);
    }
  };

  const replayBlockedSpeech = async () => {
    getSpeechPlayer().unlock();
    const pending = blockedSpeechRef.current || lastTheaStatementRef.current;
    if (!pending || !voiceOnRef.current) return;
    blockedSpeechRef.current = '';
    setHasBlockedVoice(false);
    setVoiceError('');
    const finished = await speak(pending);
    if (finished && handsFreeRef.current && (SR || useWhisperRef.current)) {
      startListening();
    }
  };

  // ───────────────────────── VOZ: ENTRADA (MICROFONO) ─────────────────────────
  const startListeningWhisper = async () => {
    stopSpeaking();
    setVoiceError('');
    setInput('');
    whisperRef.current?.cancel();
    whisperRef.current = null;
    isListeningDesiredRef.current = true;
    listeningRef.current = true;
    setListening(true);
    const generation = ++recordingGeneration.current;
    const isActiveRecording = () => isMountedRef.current && generation === recordingGeneration.current;
    try {
      const rec = await startWhisperRecording({
        apiKey: pickActiveGroqKey('oral', undefined, GROQ_WHISPER_MODEL).apiKey,
        language: 'es',
        prompt: kit.title,                        // mejora términos técnicos
        autoStopOnSilence: true,                  // Auto-detección activa para responder solo
        silenceMs: 1500,                          // 1.5s de silencio tras hablar para permitir pausas naturales
        onVolume: level => { if (isActiveRecording()) setMicLevel(level); },
        onTranscribing: () => {
          if (!isActiveRecording()) return;
          listeningRef.current = false;
          transcribingRef.current = true;
          setListening(false);
          setTranscribing(true);
        },
      });
      if (!isActiveRecording()) {
        rec.cancel();
        return;
      }
      whisperRef.current = rec;
      rec.result
        .then((text) => {
          if (whisperRef.current !== rec) return;
          whisperRef.current = null;
          isListeningDesiredRef.current = false;
          listeningRef.current = false;
          transcribingRef.current = false;
          setListening(false);
          setTranscribing(false);
          if (text && isMeaningfulSpeech(text)) {
            if (isInterruptionContextRef.current) {
              isInterruptionContextRef.current = false;
              handleInterruptionRef.current(text);
            } else {
              handleSendRef.current(text);
            }
          } else if (text) {
            isInterruptionContextRef.current = false;
            console.log('[OralLesson] Ruido ambiental o sonido no verbal descartado:', text);
          } else {
            isInterruptionContextRef.current = false;
          }
        })
        .catch((err: Error) => {
          if (whisperRef.current !== rec) return;
          isInterruptionContextRef.current = false;
          whisperRef.current = null;
          isListeningDesiredRef.current = false;
          listeningRef.current = false;
          transcribingRef.current = false;
          setListening(false);
          setTranscribing(false);
          setVoiceError(err.message);
        });
    } catch (err: any) {
      if (!isActiveRecording()) return;
      isListeningDesiredRef.current = false;
      listeningRef.current = false;
      transcribingRef.current = false;
      setListening(false);
      setVoiceError(err?.message || 'No se pudo iniciar el micrófono.');
    }
  };

  const stopListening = (shouldSend = false) => {
    if (!shouldSend || !whisperRef.current) recordingGeneration.current++;
    listeningRef.current = false;
    if (whisperRef.current) {
      const rec = whisperRef.current;
      if (shouldSend) {
        rec.stop();               // el .then() de startListeningWhisper envía el texto
        transcribingRef.current = true;
        setListening(false);
        setTranscribing(true);
      } else {
        whisperRef.current = null;
        rec.cancel();
        isListeningDesiredRef.current = false;
        transcribingRef.current = false;
        if (isMountedRef.current) {
          setListening(false);
          setTranscribing(false);
        }
      }
      return;
    }

    isListeningDesiredRef.current = false;
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }
    if (silenceTimeoutRef.current) {
      clearTimeout(silenceTimeoutRef.current);
      silenceTimeoutRef.current = null;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }

    if (!isMountedRef.current) return;
    setListening(false);

    const textToSend = (transcriptBufferRef.current || input).trim();
    transcriptBufferRef.current = '';
    accumulatedFromPreviousSessionsRef.current = '';
    setInput('');

    if (shouldSend && textToSend) {
      if (isInterruptionContextRef.current) {
        isInterruptionContextRef.current = false;
        handleInterruptionRef.current(textToSend);
      } else {
        handleSendRef.current(textToSend);
      }
    } else {
      isInterruptionContextRef.current = false;
    }
  };

  const startListening = async (isFallback = false) => {
    if (useWhisperRef.current) { await startListeningWhisper(); return; }
    if (!SR) return;
    if (!isFallback) {
      fallbackAttemptsRef.current = 0;
      accumulatedFromPreviousSessionsRef.current = '';
      transcriptBufferRef.current = '';
    }
    stopSpeaking();
    setVoiceError('');

    if (silenceTimeoutRef.current) {
      clearTimeout(silenceTimeoutRef.current);
      silenceTimeoutRef.current = null;
    }
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current);
      restartTimeoutRef.current = null;
    }

    isListeningDesiredRef.current = true;
    setListening(true);

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {}
      recognitionRef.current = null;
    }

    try {
      const rec = new SR();
      rec.lang = speechLangRef.current;
      rec.interimResults = true;
      rec.continuous = true;

      rec.onresult = (e: any) => {
        let sessionTranscript = '';
        for (let i = 0; i < e.results.length; i++) {
          const r = e.results[i];
          if (r && r[0]) {
            sessionTranscript += r[0].transcript + ' ';
          }
        }
        const fullText = (accumulatedFromPreviousSessionsRef.current + ' ' + sessionTranscript)
          .replace(/\s+/g, ' ')
          .trim();

        if (fullText) {
          transcriptBufferRef.current = fullText;
          setInput(fullText);

          // Si el modo manos libres está activo, enviar tras pausa de 2.5s de silencio
          if (handsFreeRef.current) {
            if (silenceTimeoutRef.current) clearTimeout(silenceTimeoutRef.current);
            silenceTimeoutRef.current = setTimeout(() => {
              if (isListeningDesiredRef.current && transcriptBufferRef.current.trim()) {
                stopListening(true);
              }
            }, 2500);
          }
        }
      };

      rec.onerror = (e: any) => {
        console.warn('[Oral mic] error:', e.error);
        // Pausas de habla, silencios normales o abort intencional: NO apagar el micrófono
        if (e.error === 'no-speech' || e.error === 'aborted') {
          return;
        }

        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          isListeningDesiredRef.current = false;
          setListening(false);
          setVoiceError(
            'Permiso de micrófono denegado. Haz clic en el candado de la barra de direcciones y autoriza el micrófono.'
          );
          return;
        }

        if (e.error === 'audio-capture') {
          isListeningDesiredRef.current = false;
          setListening(false);
          setVoiceError('No se detectó ningún micrófono disponible en tu dispositivo.');
          return;
        }

        if (e.error === 'network') {
          const isBrave = Boolean(
            isBraveRef.current || (navigator as any).brave || (window as any).brave
          );
          if (isBrave) {
            isListeningDesiredRef.current = false;
            setListening(false);
            setShowTextInput(true);
            setVoiceError('brave-blocked');
            return;
          }

          if (fallbackAttemptsRef.current === 0) {
            fallbackAttemptsRef.current = 1;
            const nextLang = speechLangRef.current === 'es-ES' ? 'es-419' : 'es-ES';
            speechLangRef.current = nextLang;
            setSpeechLang(nextLang);
            setTimeout(() => {
              if (isListeningDesiredRef.current) {
                startListening(true);
              }
            }, 300);
            return;
          }

          isListeningDesiredRef.current = false;
          setListening(false);
          setShowTextInput(true);
          setVoiceError(
            'El servicio de transcripción de voz del navegador no pudo contactar con los servidores de Google (error de red). Puedes usar el teclado para responder o pulsar el micrófono para reintentar.'
          );
          setTimeout(() => setVoiceError(''), 7000);
          return;
        }

        console.warn('SpeechRecognition warning:', e.error);
      };

      rec.onend = () => {
        console.warn('[Oral mic] onend, deseado =', isListeningDesiredRef.current);
        accumulatedFromPreviousSessionsRef.current = transcriptBufferRef.current;
        // Si el usuario aún mantiene activo el micrófono, reiniciar la sesión de forma continua
        if (isListeningDesiredRef.current) {
          if (restartTimeoutRef.current) clearTimeout(restartTimeoutRef.current);
          restartTimeoutRef.current = setTimeout(() => {
            if (isListeningDesiredRef.current) {
              startListening(true);
            }
          }, 80);
        } else {
          setListening(false);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err: any) {
      console.warn('Error starting speech recognition:', err);
      isListeningDesiredRef.current = false;
      setListening(false);
      if (err.name === 'NotAllowedError') {
        setVoiceError('Permiso de micrófono no otorgado por el navegador.');
      } else {
        setVoiceError('No se pudo iniciar el servicio de voz del navegador.');
      }
    }
  };

  const toggleMic = () => {
    getSpeechPlayer().unlock();
    if (listening) {
      stopListening(true);
    } else {
      // Si la lección aún no ha comenzado y se pulsa el micro, disparar la primera pregunta si procede
      if (messages.length <= 1) {
        startOralLesson();
      } else {
        startListening();
      }
    }
  };

  // ───────────────────────── ENVÍO DE MENSAJES ─────────────────────────
  const nowLabel = () =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const isTopicChangeRequested = (text: string): boolean => {
    const t = text.toLowerCase();
    return (
      t.includes('cambiar de tema') ||
      t.includes('cambia de tema') ||
      t.includes('cambiemos de tema') ||
      t.includes('cambiemos de sección') ||
      t.includes('cambiemos de seccion') ||
      t.includes('otro tema') ||
      t.includes('otra parte') ||
      t.includes('hablemos de otra cosa') ||
      t.includes('pasemos a otra cosa') ||
      t.includes('pasemos a otro tema') ||
      t.includes('siguiente tema') ||
      t.includes('siguiente sección') ||
      t.includes('siguiente seccion') ||
      t.includes('cambiar el tema') ||
      t.includes('tema nuevo')
    );
  };

  const handleSend = async (displayText: string, promptText?: string) => {
    if (!displayText.trim() || isTyping || !isMountedRef.current) return;
    pendingTurnRef.current?.abort();
    const turn = new AbortController();
    pendingTurnRef.current = turn;

    const newMsg: Message = {
      id: Date.now().toString(),
      sender: 'user',
      text: displayText,
      timestamp: nowLabel(),
    };

    const previousHistory = messagesRef.current;
    setMessages((prev) => [...prev, newMsg]);
    setInput('');
    setIsTyping(true);
    stopSpeaking();

    // 1. Actualizar memoria persistente de preferencias del estudiante para toda la sesión
    const updatedPreferences = extractSessionPreferences(displayText, sessionPreferencesRef.current);
    sessionPreferencesRef.current = updatedPreferences;

    // 2. Planificar sección activa del documento para rotación integral sin repeticiones
    const explicitTopicChange = isTopicChangeRequested(displayText);
    const sectionDecision = resolveOralTargetSection(
      documentSections,
      displayText,
      currentSectionIdxRef.current,
      coveredSectionIndicesRef.current,
      turnsInSectionRef.current,
      explicitTopicChange
    );

    if (sectionDecision.sectionIdx !== currentSectionIdxRef.current || sectionDecision.jumpedByUser) {
      currentSectionIdxRef.current = sectionDecision.sectionIdx;
      turnsInSectionRef.current = 1;
    } else {
      turnsInSectionRef.current += 1;
    }
    if (!coveredSectionIndicesRef.current.includes(sectionDecision.sectionIdx)) {
      coveredSectionIndicesRef.current = [...coveredSectionIndicesRef.current, sectionDecision.sectionIdx];
    }

    const coveredSections = documentSections
      .filter((_, idx) => coveredSectionIndicesRef.current.includes(idx))
      .map(s => `Parte ${s.index}: ${s.title}`);
    const uncoveredSections = documentSections
      .filter((_, idx) => !coveredSectionIndicesRef.current.includes(idx))
      .map(s => `Parte ${s.index}: ${s.title}`);

    const activeDirective = modeRef.current === 'exam' ? ORAL_EXAM_DIRECTIVE : CONVERSATION_DIRECTIVE;
    const queryForAI = promptText ?? displayText;

    let replyText: string;
    try {
      replyText = await askTheaAI(queryForAI, kit, previousHistory, 'groq', {
        signal: turn.signal,
        mode: modeRef.current === 'exam' ? 'oral-exam' : 'oral-conversation',
        activeSection: sectionDecision.section,
        coveredSections,
        uncoveredSections,
        sessionPreferences: updatedPreferences,
        oralSystemDirective: activeDirective,
        allowExtendedExplanation:
          modeRef.current === 'conversation' ||
          updatedPreferences.some(p => p.includes('amplias') || p.includes('ejemplos')),
        historyWindow: 12,
      });
    } catch {
      replyText =
        modeRef.current === 'exam'
          ? `He analizado tu respuesta sobre "${kit.title}". ¿Podrías resumir la idea central o reformularla brevemente?`
          : `Es un punto interesante sobre "${kit.title}". ¿Cómo lo relacionarías con el concepto principal?`;
    }

    if (!isMountedRef.current || turn.signal.aborted || pendingTurnRef.current !== turn) return;

    setMessages((prev) => [
      ...prev,
      { id: (Date.now() + 1).toString(), sender: 'thea', text: replyText, timestamp: nowLabel() },
    ]);
    lastTheaStatementRef.current = replyText;
    setIsTyping(false);

    if (voiceOnRef.current && isMountedRef.current) {
      const finished = await speak(replyText);
      if (!turn.signal.aborted && isMountedRef.current && finished && handsFreeRef.current && (SR || useWhisperRef.current)) {
        startListening();
      }
    }
  };

  const handleInterruption = async (userSpeech: string) => {
    stopSpeaking();
    stopListening(false);

    const isTopicChange = isTopicChangeRequested(userSpeech);
    const lastStatement = lastTheaStatementRef.current || kit.title;

    let directive: string;

    if (isTopicChange) {
      directive =
        modeRef.current === 'exam'
          ? `[CAMBIO DE TEMA SOLICITADO POR EL ESTUDIANTE EN EXAMEN ORAL - tu respuesta se leerá en voz alta de inmediato]
Reglas obligatorias:
1. Acepta con amabilidad y claridad el cambio de tema o sección solicitado por el estudiante ("${userSpeech}"), en 2 a 4 frases naturales.
2. Introduce brevemente si ayuda y plantea de inmediato la primera pregunta de examen sobre la nueva sección o ángulo de "${kit.title}".
3. NUNCA uses listas, viñetas, negritas ni símbolos raros.

El estudiante solicitó cambiar de tema diciendo: "${userSpeech}"`
          : `[CAMBIO DE TEMA SOLICITADO EN CONVERSATORIO - tu respuesta se leerá en voz alta de inmediato]
Reglas obligatorias:
1. Acepta de forma natural y cercana el nuevo rumbo propuesto por el estudiante ("${userSpeech}").
2. Explica o contextualiza el nuevo aspecto con claridad (3 a 6 frases si aporta fundamento o ejemplos) y abre el diálogo con un comentario reflexivo o pregunta abierta.
3. NUNCA uses listas, viñetas, negritas ni símbolos raros.

El estudiante solicitó cambiar de tema diciendo: "${userSpeech}"`;
    } else {
      directive =
        modeRef.current === 'exam'
          ? `[INTERRUPCIÓN CON EXPLICACIÓN CLARA Y CONTINUIDAD - tu respuesta se leerá en voz alta de inmediato]
Contexto: Antes de que el estudiante te interrumpiera, tú le estabas diciendo o preguntando: "${lastStatement}".
El estudiante te interrumpió diciendo: "${userSpeech}".

Reglas obligatorias estrictas:
1. Habla fluido en lenguaje hablado, sin listas ni símbolos.
2. PASO 1 (Aclaración clara): Si el estudiante pidió una explicación, duda o cambio de estilo ("${userSpeech}"), explícalo con total claridad (3 a 7 frases bien estructuradas y ejemplos si hace falta) hasta que quede entendido.
3. PASO 2 (Continuidad): Conecta de vuelta con la pregunta o punto que tenías pendiente ("${lastStatement}") para retomar el hilo sin perderlo.`
          : `[INTERRUPCIÓN CON DIALOGO PROFUNDO Y CONTINUIDAD - tu respuesta se leerá en voz alta de inmediato]
Contexto: Antes de que el estudiante te interrumpiera, tú le estabas diciendo o preguntando: "${lastStatement}".
El estudiante te interrumpió diciendo: "${userSpeech}".

Reglas obligatorias estrictas:
1. Habla de forma natural, cercana y didáctica, sin listas ni símbolos.
2. PASO 1 (Respuesta / Explicación): Responde a fondo la duda, ejemplo o acotación del estudiante (4 a 8 frases si requiere claridad o analogía para entender el concepto).
3. PASO 2 (Continuidad): Enlaza con el hilo que venían tratando ("${lastStatement}") o pregunta cómo prefiere continuar si cambió el enfoque.`;
    }

    await handleSend(userSpeech, directive);
  };

  const startOralLesson = () => {
    if (modeRef.current === 'exam') {
      handleSend('Empezar lección oral', ORAL_EXAM_DIRECTIVE + 'empezar');
    } else {
      handleSend('Iniciar conversación', CONVERSATION_DIRECTIVE + 'Hola Contrareloj, conversemos sobre el tema.');
    }
  };

  // Los eventos del navegador y las transcripciones pueden llegar después de otro render.
  useLayoutEffect(() => {
    stopListeningRef.current = stopListening;
    startListeningRef.current = startListening;
    handleSendRef.current = handleSend;
    handleInterruptionRef.current = handleInterruption;
    startOralLessonRef.current = startOralLesson;
  });

  const handleModeChange = (newMode: OralMode) => {
    if (newMode === mode) return;
    pendingTurnRef.current?.abort();
    pendingTurnRef.current = null;
    setIsTyping(false);
    setInput('');
    currentSectionIdxRef.current = 0;
    coveredSectionIndicesRef.current = [0];
    turnsInSectionRef.current = 0;
    sessionPreferencesRef.current = [];
    stopSpeaking();
    stopListening(false);
    setMode(newMode);
    modeRef.current = newMode;
    const initialText =
      newMode === 'exam'
        ? `Bienvenido a tu lección oral sobre "${kit.title}". Te haré preguntas habladas como en un examen real y evaluaré tus respuestas en voz alta. ¿Listo para empezar? Pulsa el micrófono o la barra espaciadora.`
        : `Hola, conversemos libremente sobre "${kit.title}". Puedes hacerme cualquier pregunta, reflexionar en voz alta o debatir conceptos conmigo. ¿De qué te gustaría hablar primero?`;
    lastTheaStatementRef.current = initialText;
    setMessages([
      {
        id: `${newMode}-init-${Date.now()}`,
        sender: 'thea',
        text: initialText,
        timestamp: 'Ahora',
      },
    ]);
  };

  const clearConversation = () => {
    pendingTurnRef.current?.abort();
    pendingTurnRef.current = null;
    setIsTyping(false);
    setInput('');
    stopSpeaking();
    stopListening(false);
    sessionPreferencesRef.current = [];
    currentSectionIdxRef.current = 0;
    coveredSectionIndicesRef.current = [0];
    turnsInSectionRef.current = 0;
    const initialText =
      mode === 'exam'
        ? `Bienvenido a tu lección oral sobre "${kit.title}". Te haré preguntas habladas como en un examen real y evaluaré tus respuestas en voz alta. ¿Listo para empezar? Pulsa el micrófono o la barra espaciadora.`
        : `Hola, conversemos libremente sobre "${kit.title}". Puedes hacerme cualquier pregunta, reflexionar en voz alta o debatir conceptos conmigo. ¿De qué te gustaría hablar primero?`;
    lastTheaStatementRef.current = initialText;
    setMessages([
      {
        id: `${mode}-init-${Date.now()}`,
        sender: 'thea',
        text: initialText,
        timestamp: 'Ahora',
      },
    ]);
  };

  // Último mensaje de Thea para desplegar como subtítulo central en vivo
  const latestTheaMsg = [...messages].reverse().find((m) => m.sender === 'thea');
  const isInitialState = messages.length <= 1;

  return (
    <div
      onPointerDownCapture={() => getSpeechPlayer().unlock()}
      className="relative max-w-4xl w-full mx-auto px-3 sm:px-6 py-2 sm:py-3 h-full flex flex-col justify-between min-h-0 overflow-hidden select-none"
    >
      {/* Fondo ambiental dinámico con aura pulsante en el centro */}
      <div
        className={`absolute inset-0 -z-10 blur-3xl transition-all duration-1000 pointer-events-none ${
          listening
            ? 'bg-[radial-gradient(circle_at_center,_rgba(244,63,94,0.22)_0%,_rgba(15,8,30,0)_70%)]'
            : speaking
            ? 'bg-[radial-gradient(circle_at_center,_rgba(139,92,246,0.25)_0%,_rgba(15,8,30,0)_70%)]'
            : isTyping
            ? 'bg-[radial-gradient(circle_at_center,_rgba(6,182,212,0.2)_0%,_rgba(15,8,30,0)_70%)]'
            : 'bg-[radial-gradient(circle_at_center,_rgba(124,58,237,0.15)_0%,_rgba(15,8,30,0)_70%)]'
        }`}
      />

      {/* ── BARRA SUPERIOR MINIMALISTA ── */}
      <header className="flex flex-wrap items-center justify-between gap-3 px-2 py-2 shrink-0">
        <div className="flex items-center gap-2">
          {onNavigateToChat && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                stopListening(false);
                onNavigateToChat();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-thea-border/80 bg-thea-surface/80 hover:bg-thea-surface text-slate-300 hover:text-white text-xs font-semibold transition-all cursor-pointer shadow-sm active:scale-95"
              title="Volver al Chat Tutor escrito"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-cyan-400" />
              <span>Chat Tutor</span>
            </button>
          )}

          {/* Interruptor de Modo: Examen Oral vs Conversación */}
          <div className="flex items-center p-0.5 rounded-xl bg-white/[0.025] border border-white/[0.08] shadow-inner">
            <button
              type="button"
              onClick={() => handleModeChange('exam')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'exam'
                  ? 'bg-white/10 text-white font-bold border border-white/10 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Examen Oral
            </button>
            <button
              type="button"
              onClick={() => handleModeChange('conversation')}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                mode === 'conversation'
                  ? 'bg-white/10 text-white font-bold border border-white/10 shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Conversación
            </button>
          </div>

          <div className="hidden lg:block">
            <span className="text-xs text-zinc-400 truncate max-w-[180px] inline-block align-middle font-medium">
              {kit.title}
            </span>
          </div>
        </div>

        {/* Acciones mínimas superiores */}
        <div className="flex items-center gap-2">
          {/* Alternar Voz */}
          <button
            type="button"
            onClick={() => {
              if (voiceOn) stopSpeaking();
              setVoiceOn((v) => !v);
            }}
            className={`p-1.5 rounded-xl border transition-all cursor-pointer active:scale-95 ${
              voiceOn
                ? 'border-white/20 text-white bg-white/10 shadow-sm'
                : 'border-white/[0.08] text-zinc-400 hover:text-white bg-white/[0.025]'
            }`}
            title={voiceOn ? 'Respuesta hablada activa' : 'Activar respuesta hablada'}
          >
            {voiceOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {/* Reiniciar lección */}
          <button
            type="button"
            onClick={clearConversation}
            className="p-1.5 rounded-xl border border-white/[0.08] bg-white/[0.025] text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer active:scale-95"
            title={mode === 'exam' ? 'Reiniciar examen oral' : 'Reiniciar conversación'}
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Banner especial para Brave Browser si no se usa Whisper */}
      {!useWhisper && voiceError === 'brave-blocked' && (
        <div className="my-2 px-4 py-3 bg-amber-950/85 border border-amber-500/50 rounded-2xl text-amber-200 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fadeIn shrink-0 shadow-lg">
          <div className="flex-1">
            <p className="font-bold text-amber-100 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>El reconocimiento de voz del navegador no funciona en Brave</span>
            </p>
            <p className="mt-1 text-[11px] text-amber-300/90 leading-relaxed">
              Configura tu API key de Groq en Motor IA y el micrófono funcionará en cualquier navegador.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenAISettings && (
              <button
                type="button"
                onClick={onOpenAISettings}
                className="px-3 py-1.5 rounded-lg bg-amber-600/30 hover:bg-amber-600/50 border border-amber-500/50 text-amber-100 font-medium text-[11px] transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Settings className="w-3.5 h-3.5 text-slate-300" />
                <span>Abrir Motor IA</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setVoiceError('')}
              className="px-2 py-1.5 text-xs text-amber-300 hover:text-white underline cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {/* ── CUERPO PRINCIPAL: INTERFAZ CENTRADA Y MINIMALISTA CON SCROLL ADAPTATIVO ── */}
      <div role="region" aria-label="Área de lección oral" className="flex-1 min-h-0 flex flex-col items-center justify-center text-center px-3 sm:px-4 relative py-1 overflow-y-auto">
        {/* Subtítulo dinámico / Pregunta actual de Thea */}
        <div className="w-full max-w-xl mx-auto mb-2 sm:mb-3 transition-[opacity,transform] duration-200 shrink-0">
          <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold uppercase tracking-widest mb-1.5 ${
            theme === 'dark'
              ? 'bg-white/[0.04] border-white/10 text-zinc-400'
              : theme === 'kitty'
              ? 'bg-pink-100 border-pink-200 text-pink-700'
              : 'bg-slate-100 border-slate-200 text-slate-700'
          }`}>
            <Bot className="w-3.5 h-3.5" />
            <span>
              {isInterrupted
                ? 'Pausado: escuchando...'
                : speaking
                ? 'Contrareloj está hablando...'
                : isTyping
                ? mode === 'exam'
                  ? 'Evaluando respuesta...'
                  : 'Pensando respuesta...'
                : isInitialState
                ? mode === 'exam'
                  ? 'Lección Oral Preparada'
                  : 'Conversación Lista'
                : mode === 'exam'
                ? 'Pregunta de Examen'
                : 'Conversación con Contrareloj'}
            </span>
          </div>

          <div className={`text-sm sm:text-base md:text-lg font-medium leading-relaxed drop-shadow-sm min-h-[2.5rem] flex items-center justify-center ${
            theme === 'dark' ? 'text-zinc-100' : 'text-zinc-950 font-semibold'
          }`}>
            {isTyping ? (
              <div className="flex items-center gap-2 text-zinc-400 text-sm animate-pulse">
                <Loader2 className="w-4 h-4 animate-spin text-zinc-300" />
                <span>
                  {mode === 'exam'
                    ? 'Contrareloj está formulando tu siguiente pregunta...'
                    : 'Contrareloj está preparando su respuesta...'}
                </span>
              </div>
            ) : latestTheaMsg ? (
              <FormattedText text={latestTheaMsg.text} />
            ) : (
              <span className={theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'}>
                {mode === 'exam'
                  ? 'Pulsa el micrófono para iniciar tu lección oral.'
                  : 'Pulsa el micrófono para comenzar la conversación.'}
              </span>
            )}
          </div>
        </div>

        {/* ── HERO CONTROLLER: MICRÓFONO CENTRAL MINIMALISTA Y ATRACTIVO ── */}
        <div className="relative flex items-center justify-center my-1.5 sm:my-2 shrink-0">
          {/* Anillos sutiles cuando está escuchando o hablando */}
          {isInterrupted && (
            <span className="absolute w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-amber-500/10 animate-ping pointer-events-none duration-1000" />
          )}

          {listening && (
            <>
              <span className="absolute w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-rose-500/10 animate-ping pointer-events-none duration-1000" />
              <span className="absolute w-44 h-44 sm:w-52 sm:h-52 rounded-full border border-rose-500/20 animate-pulse pointer-events-none" />
            </>
          )}

          {speaking && !isInterrupted && (
            <span className="absolute w-36 h-36 sm:w-48 sm:h-48 rounded-full border border-violet-500/25 animate-pulse pointer-events-none duration-700" />
          )}

          {isTyping && (
            <span className="absolute w-32 h-32 sm:w-36 sm:h-36 rounded-full border-2 border-white/20 border-t-white animate-spin pointer-events-none" />
          )}

          {/* Botón Central Heroico Adaptado a Modo Claro / Kitty / Oscuro */}
          <button
            type="button"
            onClick={() => {
              if (speaking || isInterrupted) {
                isInterruptionContextRef.current = true;
                stopSpeaking();
                startListening();
              } else if (!isTyping && !transcribing) {
                toggleMic();
              }
            }}
            disabled={!canListen || isTyping || transcribing}
            style={(listening || isInterrupted) && useWhisper ? { transform: `scale(${1 + micLevel * 0.12})` } : undefined}
            className={`w-24 h-24 sm:w-32 sm:h-32 rounded-full flex flex-col items-center justify-center transition-all duration-300 cursor-pointer relative select-none shadow-xl ${
              theme === 'kitty'
                ? isInterrupted
                  ? 'bg-gradient-to-b from-amber-400 to-amber-500 text-white ring-4 ring-amber-300/50 scale-105 shadow-[0_0_35px_rgba(245,158,11,0.35)]'
                  : listening
                  ? 'bg-gradient-to-b from-rose-500 to-pink-600 text-white ring-4 ring-rose-400/50 scale-105 shadow-[0_0_35px_rgba(244,63,94,0.35)]'
                  : speaking
                  ? 'bg-gradient-to-b from-pink-400 to-rose-400 text-white ring-4 ring-pink-300/50 shadow-[0_0_35px_rgba(244,114,182,0.35)] active:scale-95'
                  : transcribing || isTyping
                  ? 'bg-gradient-to-b from-pink-300 to-rose-300 text-white ring-4 ring-pink-200'
                  : 'bg-gradient-to-b from-pink-500 to-rose-500 hover:from-pink-600 hover:to-rose-600 text-white ring-4 ring-pink-300/40 shadow-pink-500/25 active:scale-95'
                : theme === 'light'
                ? isInterrupted
                  ? 'bg-gradient-to-b from-amber-500 to-amber-600 text-white ring-4 ring-amber-300/50 scale-105 shadow-[0_0_35px_rgba(245,158,11,0.35)]'
                  : listening
                  ? 'bg-gradient-to-b from-rose-600 to-rose-700 text-white ring-4 ring-rose-400/50 scale-105 shadow-[0_0_35px_rgba(225,29,72,0.35)]'
                  : speaking
                  ? 'bg-gradient-to-b from-rose-500 to-rose-600 text-white ring-4 ring-rose-300/50 shadow-[0_0_35px_rgba(225,29,72,0.35)] active:scale-95'
                  : transcribing || isTyping
                  ? 'bg-gradient-to-b from-slate-400 to-slate-500 text-white ring-4 ring-slate-200'
                  : 'bg-gradient-to-b from-rose-600 to-rose-700 hover:from-rose-700 hover:to-rose-800 text-white ring-4 ring-rose-300/40 shadow-rose-600/25 active:scale-95'
                : isInterrupted
                ? 'bg-gradient-to-b from-[#241315] via-[#1a0c0e] to-[#0f0607] text-amber-200 ring-4 ring-amber-500/30 scale-105 shadow-[0_0_40px_rgba(245,158,11,0.3)]'
                : listening
                ? 'bg-gradient-to-b from-[#260e15] via-[#1c080e] to-[#120408] text-white ring-4 ring-rose-500/30 scale-105 shadow-[0_0_40px_rgba(244,63,94,0.3)]'
                : speaking
                ? 'bg-gradient-to-b from-[#1b142e] via-[#110c22] to-[#0b0718] text-zinc-100 ring-4 ring-violet-500/30 shadow-[0_0_40px_rgba(139,92,246,0.3)] active:scale-95'
                : transcribing || isTyping
                ? 'bg-gradient-to-b from-[#141b2c] via-[#0d1220] to-[#070b15] text-white ring-4 ring-white/10'
                : 'bg-gradient-to-b from-[#181129] via-[#0f0a1d] to-[#0a0515] hover:from-[#201736] border border-white/20 text-white ring-4 ring-white/[0.05] hover:ring-white/[0.12] active:scale-95'
            } disabled:opacity-40 disabled:cursor-not-allowed`}
            title={
              transcribing
                ? 'Transcribiendo audio con Groq Whisper...'
                : isInterrupted
                ? 'Escuchando tu comentario...'
                : listening
                ? 'Escuchando tu respuesta... se transcribirá automáticamente al terminar de hablar'
                : speaking
                ? 'Pulsar o presionar Espacio para pausar a Contrareloj y hablar'
                : isInitialState
                ? mode === 'exam'
                  ? 'Pulsar o presionar Espacio para empezar la lección oral'
                  : 'Pulsar o presionar Espacio para iniciar la conversación'
                : 'Pulsar o presionar Espacio para hablar'
            }
          >
            {isInterrupted ? (
              <>
                <Mic className="w-7 h-7 sm:w-9 sm:h-9 text-amber-300 animate-bounce" />
                <span className="text-[10px] font-bold mt-1.5 uppercase tracking-widest text-amber-300">
                  Oyéndote
                </span>
              </>
            ) : listening ? (
              <>
                <Square className="w-7 h-7 sm:w-9 sm:h-9 fill-white text-white" />
                <span className="text-[10px] font-bold mt-1.5 uppercase tracking-widest text-white">
                  Detener
                </span>
              </>
            ) : speaking ? (
              <>
                <VolumeX className="w-7 h-7 sm:w-9 sm:h-9 text-white" />
                <span className="text-[10px] font-bold mt-1.5 uppercase tracking-widest text-white">
                  Callar
                </span>
              </>
            ) : transcribing ? (
              <>
                <Loader2 className="w-7 h-7 sm:w-9 sm:h-9 animate-spin text-zinc-300" />
                <span className="text-[10px] font-bold mt-1.5 uppercase tracking-widest text-zinc-300">
                  Transcribiendo
                </span>
              </>
            ) : isTyping ? (
              <>
                <Loader2 className="w-7 h-7 sm:w-9 sm:h-9 animate-spin text-zinc-300" />
                <span className="text-[10px] font-bold mt-1.5 uppercase tracking-widest text-zinc-300">
                  Pensando
                </span>
              </>
            ) : (
              <>
                <Mic className="w-8 h-8 sm:w-10 sm:h-10" />
                <span className="text-[10px] font-black mt-1 uppercase tracking-widest">
                  {isInitialState ? 'Empezar' : 'Hablar'}
                </span>
              </>
            )}
          </button>
        </div>

        {/* Transcripción en tiempo real o instrucción interactiva */}
        <div className="w-full max-w-md mx-auto mt-2 sm:mt-3 min-h-[2.25rem] flex flex-col items-center justify-center">
          {isInterrupted ? (
            <p className="text-xs sm:text-sm text-amber-400 font-semibold animate-pulse">
              Contrareloj pausó su voz: di tu duda o acotación en voz alta...
            </p>
          ) : input ? (
            <p className="text-xs sm:text-sm text-rose-400 font-semibold animate-pulse px-3 py-1.5 rounded-xl bg-rose-950/40 border border-rose-500/30">
              “{input}”
            </p>
          ) : listening ? (
            <p className="text-xs sm:text-sm text-rose-400 font-semibold animate-pulse">
              Escuchando tu voz... habla y pulsa el botón (o suelta Espacio) para enviar
            </p>
          ) : speaking ? (
            <p className="text-xs sm:text-sm text-amber-400 font-medium">
              Contrareloj está hablando...
            </p>
          ) : transcribing ? (
            <p className="text-xs sm:text-sm text-cyan-400 font-medium animate-pulse">
              Transcribiendo tu respuesta...
            </p>
          ) : isTyping ? (
            <p className="text-xs sm:text-sm text-cyan-400 font-medium animate-pulse">
              Evaluando tu respuesta con IA...
            </p>
          ) : (
            <p className={`text-xs sm:text-sm font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-slate-600'}`}>
              {handsFree ? (
                <span className={`font-bold ${theme === 'dark' ? 'text-emerald-400' : 'text-emerald-800'}`}>
                  Manos libres activo: Contrareloj escuchará automáticamente cuando termine
                </span>
              ) : (
                <span>
                  Presiona o mantén pulsada la tecla <strong className={theme === 'dark' ? 'text-white underline decoration-violet-500 decoration-2' : 'text-zinc-950 underline decoration-rose-500 decoration-2'}>Espacio</strong> para responder
                </span>
              )}
            </p>
          )}

          {/* Botón de desbloqueo/reproducción manual si el navegador bloqueó el audio automático */}
          {hasBlockedVoice && (
            <button
              type="button"
              onClick={replayBlockedSpeech}
              className={`mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] ${
                theme === 'dark'
                  ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-400/50 text-amber-200'
                  : 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Escuchar respuesta</span>
            </button>
          )}

          {/* Aviso normal de voz si existiera */}
          {voiceError && voiceError !== 'brave-blocked' && (
            <p className="text-xs text-rose-400 mt-1 bg-rose-950/60 px-3 py-0.5 rounded-lg border border-rose-500/30">
              {voiceError}
            </p>
          )}
        </div>
      </div>

      {/* ── BARRA INFERIOR DISCRETA CON OPCIONES SECUNDARIAS ── */}
      <footer className={`flex flex-wrap items-center justify-between gap-3 px-3 py-1.5 border-t text-xs shrink-0 rounded-b-2xl ${
        theme === 'dark'
          ? 'border-thea-border/40 text-slate-400'
          : theme === 'kitty'
          ? 'border-pink-200 text-pink-700 bg-pink-50/50'
          : 'border-slate-200 text-slate-600 bg-slate-50/50'
      }`}>
        <div className="flex items-center gap-2">
          {/* Conmutador Modo Manos Libres */}
          {canListen && (
            <button
              type="button"
              onClick={() => setHandsFree((h) => !h)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                handsFree
                  ? theme === 'dark'
                    ? 'bg-emerald-950/70 border-emerald-500/50 text-emerald-300 shadow-sm'
                    : 'bg-emerald-100 border-emerald-400 text-emerald-800 shadow-xs'
                  : theme === 'dark'
                  ? 'bg-thea-surface/80 border-thea-border/70 text-slate-400 hover:text-white'
                  : theme === 'kitty'
                  ? 'bg-white border-pink-200 text-pink-800 shadow-xs hover:bg-pink-50'
                  : 'bg-white border-slate-200 text-slate-700 shadow-xs hover:bg-slate-100'
              }`}
            >
              <span>Manos Libres: {handsFree ? 'ON' : 'OFF'}</span>
            </button>
          )}

          {/* Botón para ver historial de preguntas */}
          {messages.length > 1 && (
            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                theme === 'dark'
                  ? 'border-thea-border/70 bg-thea-surface/80 hover:bg-thea-surface text-slate-300 hover:text-white'
                  : theme === 'kitty'
                  ? 'border-pink-200 bg-white hover:bg-pink-50 text-pink-800 shadow-xs'
                  : 'border-slate-200 bg-white hover:bg-slate-100 text-slate-700 shadow-xs'
              }`}
            >
              <History className="w-3.5 h-3.5 text-violet-400" />
              <span>Historial ({messages.length - 1})</span>
            </button>
          )}
        </div>

        {/* Botón para desplegar teclado discreto */}
        <button
          type="button"
          onClick={() => setShowTextInput((v) => !v)}
          className={`flex items-center gap-1.5 text-xs transition-colors cursor-pointer ${
            theme === 'dark'
              ? 'text-slate-400 hover:text-slate-200'
              : theme === 'kitty'
              ? 'text-pink-700 hover:text-pink-950 font-medium'
              : 'text-slate-600 hover:text-zinc-950 font-medium'
          }`}
        >
          <Keyboard className="w-3.5 h-3.5" />
          <span>{showTextInput ? 'Ocultar teclado' : 'Responder por escrito'}</span>
        </button>
      </footer>

      {/* ── BARRA DE TEXTO DESPLEGABLE (OPCIONAL) ── */}
      {showTextInput && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend(input);
          }}
          className="mt-2 flex items-center gap-2 p-2.5 bg-thea-surfaceLight/60 border border-thea-border rounded-2xl animate-fadeIn shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Escribe tu respuesta aquí si prefieres no usar el micrófono..."
            className="flex-1 bg-thea-bg/90 border border-thea-border rounded-xl px-3.5 py-2 text-base md:text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
          <button
            type="submit"
            disabled={!input.trim() || isTyping}
            className="p-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold transition-all disabled:opacity-40 cursor-pointer shadow-md shadow-violet-900/20 active:scale-95"
            title="Enviar respuesta"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* ── MODAL LATERAL DE HISTORIAL DE PREGUNTAS (ON-DEMAND) ── */}
      {showHistoryModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 bg-black/85 flex justify-end animate-fadeIn">
          <div className="w-full max-w-md bg-thea-surface border-l border-thea-border h-full flex flex-col shadow-2xl p-4 sm:p-6 overflow-hidden">
            <div className="flex items-center justify-between pb-4 border-b border-thea-border/60">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-violet-400" />
                <h3 className="font-bold text-sm text-white">Historial de la Lección Oral</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-thea-surfaceLight transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-xl text-xs leading-relaxed ${
                    m.sender === 'thea'
                      ? theme === 'dark'
                        ? 'bg-thea-surfaceLight/70 border border-thea-border/60 text-slate-200'
                        : 'bg-slate-50 border border-slate-200 text-slate-800'
                      : theme === 'dark'
                      ? 'bg-violet-600/25 border border-violet-500/30 text-violet-100 ml-4'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border border-pink-300 text-pink-950 ml-4'
                      : 'bg-violet-50 border border-violet-300 text-violet-950 ml-4'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 mb-1">
                    <span>{m.sender === 'thea' ? 'Tutora Oral' : 'Tú'}</span>
                    <span>{m.timestamp}</span>
                  </div>
                  <FormattedText text={m.text} />
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-thea-border/60 flex justify-end">
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-all cursor-pointer"
              >
                Cerrar historial
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
