import { useRef, useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { DocumentChunk, Question, SmartStudyTypeFilters, StudyKit } from '../types';
import {
  readingChars,
  coverageCount,
  indexDocument,
  coverageBatch,
  readingWindow,
  pendingCoverage,
  remainingFailures,
} from '../engine/documentCoverage';
import { getGroqQuotaGateStatus } from '../services/aiSettings';
import {
  getReadingResumeTime,
  generateCoverageQuestions,
  isNonAcademicBoilerplateChunk,
} from '../services/aiService';

interface Props {
  kit: StudyKit;
  questions: Question[];
  busy: boolean;
  answered?: number;
  hasReserve?: () => boolean;
  flight?: { current: Promise<void> | null };
  difficulty: Question['difficulty'];
  filters: SmartStudyTypeFilters;
  directions: string;
  selected: number[];
  sections: { index: number; chunks: DocumentChunk[] }[];
  onChange: (
    update: Pick<StudyKit, 'coverageFailures' | 'coverageContextIds'>,
    fresh?: Question[],
  ) => void;
}

export function DocumentCoverage({
  kit,
  questions,
  busy,
  answered = 0,
  hasReserve,
  flight,
  difficulty,
  filters,
  directions,
  selected,
  sections,
  onChange,
}: Props) {
  const { units, all } = useMemo(
    () => indexDocument(kit.chunks || [], isNonAcademicBoilerplateChunk),
    [kit.chunks],
  );
  const pending = useMemo(() => pendingCoverage(units, questions), [units, questions]);
  const scope = useMemo(() => {
    if (!selected.length) return all;
    const ids = new Set(
      sections.filter((s) => selected.includes(s.index)).flatMap((s) => s.chunks.map((c) => c.id)),
    );
    return all.filter((u) => ids.has(u.source.id));
  }, [all, selected, sections]);
  const eligible = useMemo(() => {
    if (!selected.length) return pending;
    const ids = new Set(scope.map((u) => u.id));
    return pending.filter((u) => ids.has(u.id));
  }, [pending, selected, scope]);
  const failures = kit.coverageFailures;
  const enabled = kit.documentCoverageEnabled === true;
  const [blockedBatch, setBlockedBatch] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
  const [wait, setWait] = useState(0);
  const [limit, setLimit] = useState(coverageCount);
  const controller = useRef<AbortController | null>(null);
  const consecutiveErrors = useRef(0);
  const [budget, setBudget] = useState(readingChars);
  const [lastFill, setLastFill] = useState(answered);
  const maxCount = Math.min(limit, difficulty === 'hard' ? 6 : coverageCount);
  const window = useMemo(
    () => readingWindow(scope, eligible, kit.coverageContextIds || [], maxCount, budget),
    [scope, eligible, kit.coverageContextIds, maxCount, budget],
  );
  const reading = window.targets.length > 0;
  const batch = useMemo(
    () => (reading ? window.targets : coverageBatch(eligible, failures, maxCount)),
    [reading, window, eligible, failures, maxCount],
  );
  // Después del primer recorrido, ampliar el banco al ritmo del estudio.
  const onDemand = !reading && Math.abs(answered - lastFill) < 4;
  const batchKey = batch.map((u) => u.id + ':' + (failures?.[u.id] || 0)).join('|');
  const blocked = blockedBatch === batchKey;

  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  // Solo una pausa explícita o abandonar el kit cancela una solicitud enviada.
  // Las respuestas, el cambio de nivel y la precarga no descartan trabajo pagado.
  useEffect(() => {
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [enabled, kit.id]);

  const append = useEffectEvent((requested: typeof batch, fresh: Question[], context?: string[]) => {
    const outstanding = new Set(pending.map((u) => u.id));
    const existing = new Set(questions.map((q) => q.question.trim().toLowerCase()));
    const keep = fresh.filter(
      (q) => outstanding.has(q.coverageUnitId || '') && !existing.has(q.question.trim().toLowerCase()),
    );
    const attempted = requested.filter((u) => outstanding.has(u.id));
    // Un JSON válido confirma que se envió el contexto, aunque se hayan
    // descartado preguntas. Conservar esas omisiones para el siguiente repaso.
    if (!context) setLastFill(answered);
    if (context) {
      setBudget(readingChars);
      setLimit(coverageCount);
    }
    const sent = context || requested.map((u) => u.id);
    onChange(
      {
        coverageContextIds: [...new Set([...(kit.coverageContextIds || []), ...sent])],
        coverageFailures: remainingFailures(failures, attempted, keep, pending),
      },
      keep,
    );
  });

  const run = useEffectEvent(async () => {
    if (controller.current || !enabled || busy || !visible || blocked || !batch.length) return;
    // Revisar la reserva solo al solicitar un lote, fuera del render.
    // La reserva no debe retrasar la lectura inicial.
    if (!reading && hasReserve?.()) {
      setLastFill(answered);
      return;
    }
    const quota = getGroqQuotaGateStatus(false);
    const resumeAt = getReadingResumeTime();
    if (quota.allInCooldown || resumeAt > Date.now()) {
      setWait(Math.max(resumeAt, Date.now() + Math.max(1000, quota.shortestWaitMs)));
      return;
    }
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    setRunning(true);
    try {
      const fresh = await generateCoverageQuestions(
        batch,
        questions,
        { title: kit.title, category: kit.category },
        difficulty,
        filters,
        signal,
        directions,
        reading ? window.context : undefined,
      );
      if (signal.aborted) return;
      consecutiveErrors.current = 0;
      setBlockedBatch(null);
      append(batch, fresh, reading ? window.context.map((u) => u.id) : undefined);
      setWait(getReadingResumeTime() > Date.now() ? getReadingResumeTime() : 0);
      if (!reading && fresh.length < batch.length / 2 && batch.length > 4) setLimit(4);
    } catch (err) {
      if (signal.aborted) return;
      const gate = getGroqQuotaGateStatus(false);
      const message = err instanceof Error ? err.message : String(err);
      if (gate.allInCooldown) {
        setWait(Date.now() + Math.max(1000, gate.shortestWaitMs));
      } else if (
        (batch.length > 1 || (reading && budget > 1300)) &&
        /reduce el grupo|JSON|413|context.length|truncad/i.test(message)
      ) {
        setBudget((n) => Math.max(1300, Math.floor(n / 2)));
        setLimit(Math.ceil(batch.length / 2));
        setWait(0);
      } else if (
        /429|timeout|fetch|network|temporal|50[0234]/i.test(message) &&
        consecutiveErrors.current < 2
      ) {
        consecutiveErrors.current++;
        setWait(Math.max(getReadingResumeTime(), Date.now() + 3000 * consecutiveErrors.current));
      } else {
        setBlockedBatch(batchKey);
      }
    } finally {
      if (!controller.current || controller.current === request) {
        controller.current = null;
        setRunning(false);
      }
    }
  });

  const ready = enabled && !onDemand && !busy && visible && !running && !blocked && batch.length > 0;
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(
      () => {
        const task = run();
        if (!flight) return;
        flight.current = task;
        void task.finally(() => {
          if (flight.current === task) flight.current = null;
        });
      },
      Math.max(750, wait - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [ready, wait, flight, limit, budget, batchKey]);

  // El planificador trabaja en segundo plano y no ocupa espacio en la vista.
  return null;
}
