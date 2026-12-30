import React, { useState, useEffect, useRef } from 'react';
import type { StudyKit, Question, ShortAnswerEvaluation } from '../types';
import { QuestionPrompt } from './QuestionPrompt';
import { FormattedText } from './FormattedText';
import { autoWrapBareLatexIfNeeded } from '../utils/mathDomainDetector';
import {
  FileCheck2,
  Clock,
  FileText,
  Play,
  CheckCircle2,
  XCircle,
  Flag,
  ArrowLeft,
  ArrowRight,
  RotateCcw,
  Award,
  Loader2,
  CheckCheck,
} from 'lucide-react';
import { generateSpecializedExamQuestions, evaluateShortAnswer } from '../services/aiService';
import { deduplicateAndDiversifyQuestions } from '../engine/topicInterleaving';
import { triggerThemeAwareConfetti as confetti } from '../utils/kittyConfetti';
import { useTheme } from '../services/themeService';
import { filterCompliantQuestions } from '../utils/questionValidator';

interface PracticeTestViewProps {
  kit: StudyKit;
}

export const PracticeTestView: React.FC<PracticeTestViewProps> = ({ kit }) => {
  const { theme } = useTheme();
  const [testState, setTestState] = useState<'config' | 'taking' | 'results'>('config');
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [customInstructions, setCustomInstructions] = useState<string>(
    'Enfócate en preguntas de razonamiento crítico, trampas conceptuales y aplicaciones especializadas de examen'
  );
  const [timeLimitMinutes, setTimeLimitMinutes] = useState<number>(15);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(15 * 60);
  const [formatPreference, setFormatPreference] = useState<'all' | 'multiple-choice' | 'short-answer'>('all');

  const [activeTestQuestions, setActiveTestQuestions] = useState<Question[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [userAnswers, setUserAnswers] = useState<Record<number, number | string>>({});
  const [flagged, setFlagged] = useState<Record<number, boolean>>({});

  // Estados de generación y evaluación especializada
  const [isGeneratingTest, setIsGeneratingTest] = useState(false);
  const [isHydratingMoreExamQuestions, setIsHydratingMoreExamQuestions] = useState(false);
  const [targetExamTotal, setTargetExamTotal] = useState<number>(10);
  const [examBatchError, setExamBatchError] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [isEvaluatingAnswers, setIsEvaluatingAnswers] = useState(false);
  const [shortAnswerEvals, setShortAnswerEvals] = useState<Record<number, ShortAnswerEvaluation>>({});
  const [manualOverrides, setManualOverrides] = useState<Record<number, boolean>>({});
  const examAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);
  const isFinishingRef = useRef(false);

  const isWaitingForInFlightBatch =
    testState === 'taking' &&
    isHydratingMoreExamQuestions &&
    currentIdx >= activeTestQuestions.length;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      examAbortRef.current?.abort();
      examAbortRef.current = null;
    };
  }, [kit.id]);

  const handleFinishTestRef = useRef<() => void | Promise<void>>(() => {});
  useEffect(() => {
    handleFinishTestRef.current = handleFinishTest;
  });

  // Temporizador de cuenta regresiva (pausa automáticamente si el usuario alcanza un bloque en vuelo o está calificando)
  useEffect(() => {
    if (testState !== 'taking' || isWaitingForInFlightBatch || isEvaluatingAnswers) return;
    const timer = setInterval(() => {
      setSecondsRemaining(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          setTimeout(() => {
            if (isMountedRef.current) {
              handleFinishTestRef.current();
            }
          }, 0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [testState, isWaitingForInFlightBatch, isEvaluatingAnswers]);

  const handleStartTest = async () => {
    examAbortRef.current?.abort();
    const controller = new AbortController();
    examAbortRef.current = controller;

    setIsGeneratingTest(true);
    setIsHydratingMoreExamQuestions(false);
    setExamBatchError(null);
    setTestError(null);
    setTargetExamTotal(questionCount);

    const totalBatches = Math.ceil(questionCount / 10);
    const firstBatchSize = Math.min(10, questionCount);

    try {
      const firstBatch = await generateSpecializedExamQuestions(
        kit.sourceText || kit.description,
        firstBatchSize,
        kit.category || 'General',
        customInstructions,
        formatPreference,
        kit.chunks,
        {
          batchIndex: 0,
          totalBatches,
          signal: controller.signal,
        }
      );

      if (controller.signal.aborted) return;
      if (!Array.isArray(firstBatch) || firstBatch.length === 0) {
        throw new Error('La IA no devolvió preguntas válidas para este examen.');
      }

      setActiveTestQuestions(firstBatch);
      setUserAnswers({});
      setFlagged({});
      setShortAnswerEvals({});
      setManualOverrides({});
      setCurrentIdx(0);
      setSecondsRemaining(timeLimitMinutes * 60);
      setTestState('taking');
      setIsGeneratingTest(false);

      // Para exámenes de 20/30/50 preguntas: hidratar bloques restantes de 10 en segundo plano (espaciado 10s)
      if (totalBatches > 1) {
        setIsHydratingMoreExamQuestions(true);
        void (async () => {
          let accumulated = [...firstBatch];
          const excludedTopics = accumulated.map(q => q.topic).filter(Boolean);
          const excludedStems = accumulated.map(q => q.question.slice(0, 90)).filter(Boolean);
          const coveredChunkIds = accumulated
            .map(q => q.sourceChunkId)
            .filter((id): id is string => Boolean(id));

          try {
            for (let b = 1; b < totalBatches; b++) {
              await new Promise<void>((resolve, reject) => {
                const t = setTimeout(() => {
                  controller.signal.removeEventListener('abort', onAbort);
                  resolve();
                }, 10000);
                const onAbort = () => {
                  clearTimeout(t);
                  reject(new DOMException('Cancelado', 'AbortError'));
                };
                controller.signal.addEventListener('abort', onAbort, { once: true });
              });
              if (controller.signal.aborted) return;
              const remaining = questionCount - accumulated.length;
              if (remaining <= 0) break;
              const batchSize = Math.min(10, remaining);
              const nextBatch = await generateSpecializedExamQuestions(
                kit.sourceText || kit.description,
                batchSize,
                kit.category || 'General',
                customInstructions,
                formatPreference,
                kit.chunks,
                {
                  excludedTopics,
                  excludedStems,
                  coveredChunkIds,
                  batchIndex: b,
                  totalBatches,
                  signal: controller.signal,
                }
              );
              if (controller.signal.aborted) return;
              const uniqueFresh = deduplicateAndDiversifyQuestions(nextBatch, accumulated, {
                kitTitle: kit.title,
              });
              if (uniqueFresh.length > 0) {
                accumulated = [...accumulated, ...uniqueFresh];
                uniqueFresh.forEach(q => {
                  if (q.topic) excludedTopics.push(q.topic);
                  if (q.question) excludedStems.push(q.question.slice(0, 90));
                  if (q.sourceChunkId) coveredChunkIds.push(q.sourceChunkId);
                });
                setActiveTestQuestions(prev => [...prev, ...uniqueFresh]);
              }
            }
          } catch (bgErr: any) {
            if (bgErr?.name !== 'AbortError' && !controller.signal.aborted) {
              console.warn('[PracticeTestView] Error cargando bloque adicional:', bgErr);
              setExamBatchError('Se cargaron las preguntas disponibles; no se pudieron obtener bloques adicionales por cuota temporal.');
            }
          } finally {
            if (!controller.signal.aborted && isMountedRef.current) {
              setIsHydratingMoreExamQuestions(false);
              setCurrentIdx(prev => Math.min(prev, Math.max(0, accumulated.length - 1)));
            }
          }
        })();
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      console.warn('[PracticeTestView] Error al generar examen especializado:', err);
      // Fallback limpio: reutilizar exclusivamente preguntas de IA ya validadas del kit (sin inventar duplicados ni plantillas)
      const pool = filterCompliantQuestions(kit.questions).filter(
        q =>
          (q.type === 'multiple-choice' && Array.isArray(q.options) && q.options.length >= 2) ||
          (q.type === 'true-false' && Array.isArray(q.options) && q.options.length >= 2) ||
          (q.type === 'short-answer' && Boolean(q.idealAnswer || q.explanation))
      );
      if (pool.length === 0) {
        setTestError(
          err?.message ||
          'No hay preguntas válidas generadas con IA disponibles para iniciar el examen en este momento. Reintenta en unos segundos.'
        );
        return;
      }
      const usableCount = Math.min(questionCount, pool.length);
      const mcDependentStemRegex = /\b(?:cu[aá]l(?:es)?\s+de\s+las\s+siguientes|cu[aá]l\s+de\s+los\s+siguientes|seleccione\s+la\s+opci[oó]n|qu[eé]\s+alternativa|cu[aá]l\s+opci[oó]n|todas\s+las\s+anteriores|ninguna\s+de\s+las\s+anteriores)\b/i;
      const fallbackList: Question[] = [];
      for (let i = 0; i < usableCount; i++) {
        const base = pool[i];
        const canBeMc = Array.isArray(base.options) && base.options.length >= 2;
        const requiresMcStem = mcDependentStemRegex.test(base.question || '');
        const isShort =
          !requiresMcStem && (
            formatPreference === 'short-answer' ||
            !canBeMc ||
            (formatPreference === 'all' && i % 2 === 1)
          );
        const safeAnswerText = canBeMc
          ? base.options![Math.min(Math.max(0, base.correctIndex ?? 0), base.options!.length - 1)]
          : (base.idealAnswer || base.explanation || '');
        fallbackList.push({
          ...base,
          id: `test-q-${i + 1}`,
          type: isShort ? 'short-answer' : (base.type === 'true-false' ? 'true-false' : 'multiple-choice'),
          question: base.question,
          options: isShort ? undefined : base.options,
          correctIndex: isShort ? undefined : Math.min(Math.max(0, base.correctIndex ?? 0), (base.options?.length || 1) - 1),
          idealAnswer: isShort ? safeAnswerText : undefined,
          rubric: isShort ? 'Evaluar precisión del concepto nuclear.' : undefined,
          acceptableAnswers: isShort && safeAnswerText ? [safeAnswerText] : undefined,
        });
      }
      setActiveTestQuestions(fallbackList);
      setUserAnswers({});
      setFlagged({});
      setShortAnswerEvals({});
      setManualOverrides({});
      setCurrentIdx(0);
      setSecondsRemaining(timeLimitMinutes * 60);
      setTestState('taking');
    } finally {
      setIsGeneratingTest(false);
    }
  };

  const handleFinishTest = async () => {
    if (isFinishingRef.current) return;
    isFinishingRef.current = true;
    examAbortRef.current?.abort();
    setIsHydratingMoreExamQuestions(false);
    setIsEvaluatingAnswers(true);
    const evals: Record<number, ShortAnswerEvaluation> = {};

    try {
      // Evaluar respuestas abiertas con concurrencia limitada (=2) para evitar errores HTTP 429 en Groq
      const shortTasks = activeTestQuestions
        .map((q, idx) => ({ q, idx }))
        .filter(item => item.q.type === 'short-answer');
      for (let i = 0; i < shortTasks.length; i += 2) {
        if (!isMountedRef.current) return;
        const batch = shortTasks.slice(i, i + 2);
        await Promise.all(
          batch.map(async ({ q, idx }) => {
            const studentAns = String(userAnswers[idx] || '');
            const ideal = q.idealAnswer || q.explanation || '';
            const ev = await evaluateShortAnswer(
              studentAns,
              ideal,
              q.question,
              q.rubric,
              q.acceptableAnswers
            );
            evals[idx] = ev;
          })
        );
      }
      if (isMountedRef.current) {
        setShortAnswerEvals(evals);
      }
    } catch (err) {
      console.warn('[handleFinishTest] Error evaluando respuestas abiertas:', err);
    } finally {
      isFinishingRef.current = false;
      if (isMountedRef.current) {
        setIsEvaluatingAnswers(false);
        setTestState('results');
        confetti({
          particleCount: 100,
          spread: 70,
          origin: { y: 0.6 },
        });
      }
    }
  };

  const isQuestionCorrect = (q: Question, idx: number): boolean => {
    if (manualOverrides[idx] === true) return true;
    if (q.type === 'short-answer') {
      const ev = shortAnswerEvals[idx];
      return Boolean(ev && ev.isCorrect);
    }
    const userChoice = userAnswers[idx];
    const targetIdx = Number(q.correctIndex ?? 0);
    return userChoice !== undefined && Number(userChoice) === targetIdx;
  };

  // Cálculo de puntaje
  const correctCount = activeTestQuestions.filter((q, idx) => isQuestionCorrect(q, idx)).length;
  const scorePercent = Math.round((correctCount / (activeTestQuestions.length || 1)) * 100);

  const currentQ = activeTestQuestions[currentIdx];

  return (
    <div className="max-w-4xl mx-auto px-2.5 sm:px-6 py-4 sm:py-8">
      {/* Encabezado del Simulador */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 sm:mb-6 pb-5 sm:pb-6 border-b border-thea-border">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs uppercase font-extrabold px-2 py-0.5 rounded bg-violet-600 text-white">
              SIMULADOR ESPECIALIZADO
            </span>
            <span className="text-xs text-slate-400 font-medium">
              Rama académica: {kit.category || 'General'}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <FileCheck2 className="w-6 h-6 text-violet-400" />
            <span>Simulador de Pruebas & Exámenes</span>
          </h1>
        </div>
      </div>

      {/* ── 1. CONFIGURACIÓN DEL EXAMEN ────────────────────────────────────────── */}
      {testState === 'config' && (
        <div className="bg-thea-surface border border-thea-border rounded-3xl p-6 sm:p-10 shadow-xl space-y-6">
          <div>
            <h3 className="text-lg font-bold text-white mb-1">Configurar Nuevo Examen Académico</h3>
            <p className="text-xs sm:text-sm text-slate-400">
              La IA generará un examen riguroso adaptado a la disciplina y contenidos específicos de tu documento.
            </p>
          </div>

          {/* Formato de Preguntas */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
              Formato de Preguntas:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={() => setFormatPreference('all')}
                className={`active-press p-3.5 rounded-2xl border text-left transition-[transform,background-color,border-color,color] duration-150 ${
                  formatPreference === 'all'
                    ? theme === 'dark'
                      ? 'bg-white/[0.12] border-white/25 text-white shadow-sm ring-1 ring-white/15'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-400 text-pink-950 shadow-sm ring-1 ring-pink-300'
                      : 'bg-violet-50 border-violet-400 text-violet-950 shadow-sm ring-1 ring-violet-300'
                    : theme === 'dark'
                    ? 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20 hover:bg-white/[0.06]'
                    : 'bg-white/70 border-slate-200 text-slate-700 hover:text-zinc-950 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold mb-0.5">Formato Mixto</div>
                <div className="text-[11px] opacity-75">Opción Múltiple + Abiertas Cortas</div>
              </button>
              <button
                type="button"
                onClick={() => setFormatPreference('multiple-choice')}
                className={`active-press p-3.5 rounded-2xl border text-left transition-[transform,background-color,border-color,color] duration-150 ${
                  formatPreference === 'multiple-choice'
                    ? theme === 'dark'
                      ? 'bg-white/[0.12] border-white/25 text-white shadow-sm ring-1 ring-white/15'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-400 text-pink-950 shadow-sm ring-1 ring-pink-300'
                      : 'bg-violet-50 border-violet-400 text-violet-950 shadow-sm ring-1 ring-violet-300'
                    : theme === 'dark'
                    ? 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20 hover:bg-white/[0.06]'
                    : 'bg-white/70 border-slate-200 text-slate-700 hover:text-zinc-950 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold mb-0.5">Solo Opción Múltiple</div>
                <div className="text-[11px] opacity-75">4 alternativas con discriminación fina</div>
              </button>
              <button
                type="button"
                onClick={() => setFormatPreference('short-answer')}
                className={`active-press p-3.5 rounded-2xl border text-left transition-[transform,background-color,border-color,color] duration-150 ${
                  formatPreference === 'short-answer'
                    ? theme === 'dark'
                      ? 'bg-white/[0.12] border-white/25 text-white shadow-sm ring-1 ring-white/15'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-400 text-pink-950 shadow-sm ring-1 ring-pink-300'
                      : 'bg-violet-50 border-violet-400 text-violet-950 shadow-sm ring-1 ring-violet-300'
                    : theme === 'dark'
                    ? 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20 hover:bg-white/[0.06]'
                    : 'bg-white/70 border-slate-200 text-slate-700 hover:text-zinc-950 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold mb-0.5">Respuestas Abiertas Cortas</div>
                <div className="text-[11px] opacity-75">Evaluación conceptual con IA</div>
              </button>
            </div>
          </div>

          {/* Número de Preguntas */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Número de Preguntas:
              </label>
            </div>
            <div className="grid grid-cols-5 gap-2.5">
              {[5, 10, 20, 30, 50].map(count => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setQuestionCount(count)}
                  className={`active-press py-3 rounded-2xl border text-sm font-semibold transition-[transform,background-color,border-color,color] duration-150 tabular-nums ${
                    questionCount === count
                      ? theme === 'dark'
                        ? 'bg-white text-zinc-950 font-bold border-white shadow-md'
                        : theme === 'kitty'
                        ? 'bg-pink-500 text-white font-bold border-pink-500 shadow-md'
                        : 'bg-zinc-900 text-white font-bold border-zinc-900 shadow-md'
                      : theme === 'dark'
                      ? 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20 hover:bg-white/[0.06]'
                      : 'bg-white/70 border-slate-200 text-slate-700 hover:text-zinc-950 hover:border-slate-300'
                  }`}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>

          {/* Instrucciones Personalizadas */}
          <div className="p-5 rounded-2xl bg-white/[0.025] border border-white/[0.08]">
            <div className="flex items-center gap-2 mb-2">
              <FileText className="w-4 h-4 text-slate-400" />
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Instrucciones Pedagógicas de Examen:
              </label>
            </div>
            <p className="text-xs text-slate-400 mb-3">
              Guía a la IA sobre el enfoque específico de tu examen (ej. "enfócate en diagnóstico diferencial", "simula preguntas de oposición o certificación", "incluye supuestos prácticos").
            </p>
            <input
              type="text"
              value={customInstructions}
              onChange={e => setCustomInstructions(e.target.value)}
              className="w-full bg-white/[0.02] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-white/25"
            />
          </div>

          {/* Límite de Tiempo */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
              Límite de Tiempo:
            </label>
            <div className="grid grid-cols-4 gap-2.5">
              {[5, 10, 15, 30].map(min => (
                <button
                  key={min}
                  type="button"
                  onClick={() => setTimeLimitMinutes(min)}
                  className={`active-press py-2.5 rounded-xl border text-xs font-semibold transition-all tabular-nums ${
                    timeLimitMinutes === min
                      ? 'bg-white/[0.12] border-white/25 text-white shadow-sm ring-1 ring-white/15'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white hover:border-white/20 hover:bg-white/[0.06]'
                  }`}
                >
                  {min} minutos
                </button>
              ))}
            </div>
          </div>

          {testError && (
            <div className="p-3.5 rounded-2xl bg-rose-950/40 border border-rose-500/35 text-rose-200 text-xs leading-relaxed flex items-start gap-2.5">
              <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" strokeWidth={1.5} />
              <span>{testError}</span>
            </div>
          )}

          {/* Botón de Inicio */}
          <div className="pt-4">
            <button
              onClick={handleStartTest}
              disabled={isGeneratingTest}
              className="active-press w-full py-4 rounded-2xl bg-white hover:bg-zinc-200 transition-all text-zinc-950 font-bold text-base shadow-xl shadow-black/40 flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {isGeneratingTest ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin text-zinc-950" />
                  <span>Diseñando Examen Académico con IA...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current text-zinc-950" />
                  <span>Comenzar Examen ({questionCount} preguntas)</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── 2. REALIZACIÓN DEL EXAMEN ─────────────────────────────────────────── */}
      {testState === 'taking' && isWaitingForInFlightBatch && (
        <div className="bg-white/[0.025] border border-white/[0.08] rounded-3xl p-8 text-center space-y-4">
          <Loader2 className="w-7 h-7 animate-spin mx-auto text-violet-400" />
          <h3 className="text-base font-bold text-white">Preparando el siguiente bloque de preguntas...</h3>
          <p className="text-xs text-slate-400">
            El cronómetro está pausado mientras se cargan las preguntas restantes ({activeTestQuestions.length}/{targetExamTotal}).
          </p>
          <button
            type="button"
            onClick={() => setCurrentIdx(Math.max(0, activeTestQuestions.length - 1))}
            className="active-press inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-semibold text-white cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver a la pregunta anterior</span>
          </button>
        </div>
      )}
      {testState === 'taking' && !currentQ && !isWaitingForInFlightBatch && activeTestQuestions.length > 0 && (
        <div className={`border rounded-3xl p-8 text-center space-y-4 ${
          theme === 'dark'
            ? 'bg-white/[0.025] border-white/[0.08]'
            : theme === 'kitty'
            ? 'bg-[#FFF5F9] border-pink-200'
            : 'bg-white border-slate-200'
        }`}>
          <h3 className={`text-base font-bold ${theme === 'dark' ? 'text-white' : 'text-zinc-900'}`}>
            Has llegado al final de las preguntas disponibles
          </h3>
          <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-slate-600'}`}>
            {examBatchError || `Respondiste o revisaste las ${activeTestQuestions.length} preguntas cargadas.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setCurrentIdx(Math.max(0, activeTestQuestions.length - 1))}
              className={`active-press inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                theme === 'dark'
                  ? 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.12] text-white'
                  : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-900'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Ver última pregunta</span>
            </button>
            <button
              type="button"
              onClick={handleFinishTest}
              disabled={isEvaluatingAnswers}
              className={`active-press inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-50 ${
                theme === 'kitty' ? 'bg-pink-500 hover:bg-pink-600' : 'bg-rose-600 hover:bg-rose-700'
              }`}
            >
              <span>Finalizar y Calificar Examen</span>
            </button>
          </div>
        </div>
      )}
      {testState === 'taking' && currentQ && (
        <div className="space-y-6">
          {(isHydratingMoreExamQuestions || examBatchError) && (
            <div className="px-4 py-2 rounded-2xl border border-white/[0.08] bg-white/[0.03] text-xs flex items-center justify-between gap-2 tabular-nums">
              {isHydratingMoreExamQuestions ? (
                <span className="flex items-center gap-2 text-slate-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-400" />
                  Cargando preguntas restantes en segundo plano ({activeTestQuestions.length}/{targetExamTotal})...
                </span>
              ) : (
                <span className="text-amber-300">{examBatchError}</span>
              )}
            </div>
          )}
          {/* Barra superior con cronómetro y progreso */}
          <div className="bg-white/[0.025] border border-white/[0.08] rounded-2xl p-4 flex items-center justify-between shadow-lg tabular-nums">
            <div className="flex items-center gap-4">
              <span className="text-sm font-semibold text-white">
                Pregunta {currentIdx + 1} de {isHydratingMoreExamQuestions ? Math.max(targetExamTotal, activeTestQuestions.length) : activeTestQuestions.length}
              </span>
              <button
                onClick={() => setFlagged(prev => ({ ...prev, [currentIdx]: !prev[currentIdx] }))}
                className={`active-press flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  flagged[currentIdx]
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
                <span>{flagged[currentIdx] ? 'Marcada para revisar' : 'Marcar'}</span>
              </button>
            </div>

            <div className="flex items-center gap-2 text-sm font-semibold tabular-nums text-white bg-white/[0.04] border border-white/[0.08] px-3.5 py-1.5 rounded-xl shadow-sm">
              <Clock className="w-4 h-4 text-amber-400" />
              <span>
                {Math.floor(secondsRemaining / 60)}:
                {(secondsRemaining % 60).toString().padStart(2, '0')}
              </span>
            </div>
          </div>

          {/* Tarjeta de la Pregunta */}
          <div className="bg-white/[0.025] border border-white/[0.08] rounded-3xl p-6 sm:p-8 shadow-2xl glass-specular">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-[11px] font-semibold tracking-wider uppercase text-slate-400">
                {currentQ.type === 'short-answer' ? 'Pregunta Abierta Corta' : 'Opción Múltiple'}
              </span>
              {currentQ.topic && (
                <>
                  <span className="w-px h-2.5 bg-white/10 shrink-0" />
                  <span className="text-[11px] text-slate-400">
                    {currentQ.topic}
                  </span>
                </>
              )}
            </div>

            <QuestionPrompt
              as="h3"
              text={currentQ.question || ''}
              topic={currentQ.topic}
              className="text-lg sm:text-xl mb-6 leading-relaxed font-medium"
            />

            {/* Renderizado condicional según el tipo de pregunta */}
            {currentQ.type === 'short-answer' ? (
              <div className="space-y-4 mb-8">
                <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/[0.08]">
                  <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                    Tu Respuesta Técnica / Explicación:
                  </label>
                  <textarea
                    rows={4}
                    value={String(userAnswers[currentIdx] || '')}
                    onChange={e => setUserAnswers(prev => ({ ...prev, [currentIdx]: e.target.value }))}
                    placeholder="Escribe tu respuesta de forma precisa (2 a 4 oraciones o fórmula en LaTeX). La IA evaluará la similitud conceptual y equivalencia matemática..."
                    className="w-full bg-white/[0.02] border border-white/[0.08] rounded-xl p-3.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-white/25 transition-colors resize-y"
                  />
                  {(() => {
                    const rawVal = String(userAnswers[currentIdx] || '').trim();
                    if (!rawVal || !/\$|\\\(|\\\[|\\[a-zA-Z]+|\^|_|\d+\s*\/\s*\d+|[√π±≤≥≠∞=]/.test(rawVal)) {
                      return null;
                    }
                    const preview = /(?:\$\$|\$|\\\(|\\\[)/.test(rawVal)
                      ? rawVal
                      : autoWrapBareLatexIfNeeded(
                          rawVal
                            .replace(/(\d+)\s*\/\s*(\d+)/g, '\\frac{$1}{$2}')
                            .replace(/√\s*\(([^)]+)\)/g, '\\sqrt{$1}')
                            .replace(/√\s*(\d+|[a-zA-Z])/g, '\\sqrt{$1}')
                            .replace(/([a-zA-Z0-9)])\^([a-zA-Z0-9+-]+)/g, '$1^{$2}')
                        );
                    return (
                      <div className={`mt-2 px-3 py-2 rounded-xl border text-xs sm:text-sm flex flex-wrap items-center gap-2 ${
                        theme === 'kitty'
                          ? 'bg-pink-50/70 border-pink-200 text-pink-950'
                          : theme === 'light'
                          ? 'bg-[#fbf8f6] border-[#eae3df] text-[#181215]'
                          : 'bg-white/[0.03] border-white/[0.08] text-[#f6f2f4]'
                      }`}>
                        <span className="text-[10px] font-semibold uppercase tracking-wider opacity-70 shrink-0">
                          Vista previa:
                        </span>
                        <FormattedText text={preview} inlineOnly={true} />
                      </div>
                    );
                  })()}
                  <div className="flex items-center justify-between mt-2 text-[11px] text-slate-400 tabular-nums">
                    <span>Sé conciso e incluye términos clave relevantes.</span>
                    <span>{String(userAnswers[currentIdx] || '').trim().split(/\s+/).filter(Boolean).length} palabras</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3 mb-8">
                {(currentQ.options || []).map((option, optIdx) => {
                  const isSelected = userAnswers[currentIdx] === optIdx;

                  let btnClasses = theme === 'dark'
                    ? (isSelected ? 'border-[#be123c]/70 bg-[#3d0e23]/90 text-white ring-1 ring-[#be123c]/50 shadow-md' : 'border-[#881337]/40 bg-[#1e0711]/75 text-slate-200 hover:border-[#be123c]/60 hover:bg-[#2c0b19]/90 shadow-sm')
                    : theme === 'kitty'
                    ? (isSelected ? 'border-pink-500 bg-pink-50/90 text-pink-950 ring-2 ring-pink-500/40 font-bold shadow-md' : 'thea-glass-pill thea-glass-pill-hover text-zinc-950')
                    : (isSelected ? 'border-rose-600 bg-rose-50/90 text-rose-950 ring-2 ring-rose-500/40 font-bold shadow-md' : 'thea-glass-pill thea-glass-pill-hover text-zinc-950');

                  let letterClasses = theme === 'dark'
                    ? (isSelected ? 'bg-[#be123c] text-white border border-[#e11d48]' : 'bg-[#881337]/30 border border-[#9f1239]/45 text-rose-200')
                    : theme === 'kitty'
                    ? (isSelected ? 'bg-pink-500 text-white border border-pink-400 font-bold' : 'bg-pink-100 text-pink-800 border border-pink-200 font-semibold')
                    : (isSelected ? 'bg-rose-600 text-white border border-rose-500 font-bold' : 'bg-slate-100 text-slate-700 border border-slate-200 font-semibold');

                  return (
                    <button
                      key={optIdx}
                      onClick={() => setUserAnswers(prev => ({ ...prev, [currentIdx]: optIdx }))}
                      className={`active-press w-full text-left p-4 rounded-2xl border transition-all flex items-center gap-4 cursor-pointer ${btnClasses}`}
                    >
                      <div
                        className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 tabular-nums transition-colors shadow-sm ${letterClasses}`}
                      >
                        {String.fromCharCode(65 + optIdx)}
                      </div>
                      <span className="font-medium text-sm sm:text-base leading-snug">
                        <FormattedText text={option} inlineOnly={true} />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Controles de Navegación */}
            <div className={`flex items-center justify-between pt-4 border-t ${
              theme === 'dark' ? 'border-white/[0.08]' : theme === 'kitty' ? 'border-pink-200' : 'border-slate-200'
            }`}>
              <button
                disabled={currentIdx === 0}
                onClick={() => setCurrentIdx(prev => prev - 1)}
                className={`active-press flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-30 cursor-pointer ${
                  theme === 'dark' ? 'text-slate-400 hover:text-white' : 'text-slate-600 hover:text-zinc-950'
                }`}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Anterior</span>
              </button>

              {currentIdx < activeTestQuestions.length - 1 || isHydratingMoreExamQuestions ? (
                <button
                  onClick={() => setCurrentIdx(prev => prev + 1)}
                  className={`active-press flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-md cursor-pointer ${
                    theme === 'kitty'
                      ? 'bg-pink-500 hover:bg-pink-600 shadow-pink-500/25'
                      : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/25'
                  }`}
                >
                  <span>Siguiente</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  onClick={handleFinishTest}
                  disabled={isEvaluatingAnswers}
                  className={`active-press px-6 py-2.5 rounded-xl text-white font-bold text-xs shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50 ${
                    theme === 'kitty'
                      ? 'bg-pink-500 hover:bg-pink-600 shadow-pink-500/25'
                      : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/25'
                  }`}
                >
                  {isEvaluatingAnswers ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Evaluando con IA...</span>
                    </>
                  ) : (
                    <span>Finalizar y Calificar</span>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Navegador rápido de preguntas */}
          <div className="flex flex-wrap gap-2 justify-center p-4 bg-white/[0.025] rounded-2xl border border-white/[0.08] tabular-nums">
            {activeTestQuestions.map((_, idx) => {
              const isAnswered = userAnswers[idx] !== undefined && String(userAnswers[idx]).trim() !== '';
              return (
                <button
                  key={idx}
                  onClick={() => setCurrentIdx(idx)}
                  className={`active-press w-8 h-8 rounded-xl font-bold text-xs transition-all relative cursor-pointer ${
                    currentIdx === idx
                      ? 'ring-2 ring-white/60 bg-white text-zinc-950 scale-105 shadow-md'
                      : isAnswered
                      ? 'bg-white/[0.12] text-white border border-white/20'
                      : 'bg-white/[0.03] border border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.06]'
                  }`}
                >
                  {idx + 1}
                  {flagged[idx] && (
                    <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-400 rounded-full ring-1 ring-black" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── 3. PANTALLA DE RESULTADOS Y EVALUACIÓN DE LA IA ────────────────────── */}
      {testState === 'results' && (
        <div className="bg-thea-surface border border-thea-border rounded-3xl p-6 sm:p-10 shadow-2xl space-y-8 animate-fadeIn">
          {/* Resumen del Examen */}
          <div className="text-center py-4">
            <div className="w-20 h-20 rounded-3xl bg-gradient-to-tr from-amber-400 to-rose-500 p-0.5 mx-auto mb-4 shadow-xl shadow-amber-500/20">
              <div className="w-full h-full bg-thea-bg rounded-[22px] flex items-center justify-center">
                <Award className="w-10 h-10 text-amber-400" />
              </div>
            </div>

            <h2 className="text-3xl font-extrabold text-white mb-1">¡Examen Académico Completado!</h2>
            <p className="text-sm text-slate-400 mb-6">
              Has respondido correctamente <span className="text-emerald-400 font-bold">{correctCount}</span> de{' '}
              <span className="text-white font-bold">{activeTestQuestions.length}</span> preguntas.
            </p>

            <div className="inline-flex items-center gap-3 px-6 py-3 rounded-2xl bg-thea-surfaceLight border border-thea-border text-2xl font-black text-amber-300">
              <span>Puntaje: {scorePercent}%</span>
              <span className={`text-xs px-2.5 py-1 rounded-lg border font-bold ${
                theme === 'dark'
                  ? 'bg-emerald-950 text-emerald-400 border-emerald-500/30'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-300'
              }`}>
                {scorePercent >= 80 ? 'EXCELENTE (A+)' : scorePercent >= 60 ? 'APROBADO (B)' : 'NECESITA REPASO'}
              </span>
            </div>
          </div>

          {/* Botón para nuevo test */}
          <div className="flex items-center justify-center gap-4">
            <button
              onClick={() => {
                examAbortRef.current?.abort();
                setIsHydratingMoreExamQuestions(false);
                setTestState('config');
              }}
              className="flex items-center gap-2 px-6 py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm shadow-lg shadow-violet-900/40 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Configurar Nuevo Test</span>
            </button>
          </div>

          {/* Revisión Detallada con Retroalimentación de IA */}
          <div className="space-y-4 pt-6 border-t border-thea-border">
            <h3 className="font-bold text-lg text-white">Revisión de Preguntas y Evaluación de IA:</h3>
            {activeTestQuestions.map((q, idx) => {
              const correct = isQuestionCorrect(q, idx);
              const userChoice = userAnswers[idx];
              const isOverridden = manualOverrides[idx] === true;
              const shortEval = shortAnswerEvals[idx];

              return (
                <div
                  key={idx}
                  className={`p-5 rounded-2xl border transition-colors ${
                    correct
                      ? theme === 'dark'
                        ? 'bg-emerald-950/20 border-emerald-500/30'
                        : 'bg-emerald-50/70 border-emerald-200'
                      : theme === 'dark'
                      ? 'bg-rose-950/20 border-rose-500/30'
                      : 'bg-rose-50/70 border-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-xs text-slate-400">Pregunta {idx + 1}</span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-thea-surface border border-thea-border text-slate-300">
                        {q.type === 'short-answer' ? 'Abierta Corta' : 'Opción Múltiple'}
                      </span>
                      {isOverridden && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 flex items-center gap-1">
                          <CheckCheck className="w-3 h-3" />
                          ¡Tenía razón! (Aprobada por el estudiante)
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-xs font-bold flex items-center gap-1 ${
                        correct ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {correct ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                      {correct ? 'Correcta' : 'Incorrecta'}
                    </span>
                  </div>

                  <QuestionPrompt as="h4" text={q.question || ''} topic={q.topic} className="text-sm sm:text-base mb-3" />

                  {/* Detalle para Preguntas Abiertas Cortas */}
                  {q.type === 'short-answer' ? (
                    <div className="space-y-3 mb-3">
                      {/* Similitud conceptual badge */}
                      {shortEval && (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-300">Similitud Conceptual:</span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold border tabular-nums ${
                              shortEval.similarity >= 65
                                ? theme === 'dark'
                                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                  : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                : theme === 'dark'
                                ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                : 'bg-rose-100 text-rose-900 border-rose-300'
                            }`}
                          >
                            {shortEval.similarity}%
                          </span>
                        </div>
                      )}

                      <div className="text-xs space-y-1.5 p-3 rounded-xl bg-thea-surface border border-thea-border">
                        <div>
                          <span className="font-semibold text-slate-400 block mb-0.5">Tu respuesta escrita:</span>
                          <span className="text-white font-medium">
                            {userChoice ? (
                              <FormattedText text={String(userChoice)} inlineOnly={true} />
                            ) : (
                              'Sin responder'
                            )}
                          </span>
                        </div>
                        <div className="pt-2 border-t border-thea-border/60">
                          <span className={`font-semibold block mb-0.5 ${theme === 'dark' ? 'text-emerald-400' : 'text-emerald-800'}`}>
                            Respuesta modelo esperada:
                          </span>
                          <span className={theme === 'dark' ? 'text-emerald-200' : 'text-emerald-950'}>
                            <FormattedText
                              text={q.idealAnswer || q.explanation || ''}
                              inlineOnly={!(q.idealAnswer || q.explanation || '').includes('$$') && !(q.idealAnswer || q.explanation || '').includes('\n')}
                            />
                          </span>
                        </div>
                      </div>

                      {/* Retroalimentación de la IA y puntos clave */}
                      {shortEval && (
                        <div className="text-xs p-3 rounded-xl bg-violet-950/25 border border-violet-500/30 space-y-2">
                          {shortEval.feedback && (
                            <p className="text-violet-200 leading-relaxed">
                              <strong>Evaluación de la IA:</strong>{' '}
                              <FormattedText text={shortEval.feedback} inlineOnly={true} />
                            </p>
                          )}
                          {shortEval.keyPointsCovered.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-slate-400 text-[11px]">Puntos cubiertos:</span>
                              {shortEval.keyPointsCovered.map((kp, kIdx) => (
                                <span
                                  key={kIdx}
                                  className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px]"
                                >
                                  <FormattedText text={kp} inlineOnly={true} />
                                </span>
                              ))}
                            </div>
                          )}
                          {shortEval.keyPointsMissed.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-slate-400 text-[11px]">Puntos que faltaron:</span>
                              {shortEval.keyPointsMissed.map((kp, kIdx) => (
                                <span
                                  key={kIdx}
                                  className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px]"
                                >
                                  <FormattedText text={kp} inlineOnly={true} />
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Botón "¡Tenía razón!" estilo Thea para reclasificación manual */}
                      {!correct && (
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => setManualOverrides(prev => ({ ...prev, [idx]: true }))}
                            className="px-3.5 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            <span>¡Tenía razón! (Marcar como correcta)</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Detalle para Opción Múltiple */
                    <div className="text-xs text-slate-300 space-y-1 mb-3">
                      <div>
                        Tu respuesta:{' '}
                        <span className="font-semibold text-white">
                          {userChoice !== undefined && q.options ? (
                            <FormattedText text={q.options[Number(userChoice)] || ''} inlineOnly={true} />
                          ) : (
                            'Sin responder'
                          )}
                        </span>
                      </div>
                      {!correct && (
                        <div className="text-emerald-400">
                          Respuesta correcta:{' '}
                          <span className="font-semibold">
                            {q.options && q.options[Number(q.correctIndex ?? 0)] ? (
                              <FormattedText text={q.options[Number(q.correctIndex ?? 0)]} inlineOnly={true} />
                            ) : (
                              'Ver explicación'
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="text-xs text-slate-400 bg-thea-surface p-3 rounded-xl border border-thea-border">
                    <span className="font-semibold text-slate-300 block mb-1">Explicación Académica:</span>
                    <FormattedText text={q.explanation || ''} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
