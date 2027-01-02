import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { DocumentChunk, Question, SmartStudyTypeFilters, StudyKit } from '../types';
import { coverageUnits, coverageBatch, pendingCoverage, remainingFailures } from '../engine/documentCoverage';
import { getGroqQuotaGateStatus } from '../services/aiSettings';
import { generateCoverageQuestions, isNonAcademicBoilerplateChunk } from '../services/aiService';

interface Props {
  kit: StudyKit;
  questions: Question[];
  busy: boolean;
  difficulty: Question['difficulty'];
  filters: SmartStudyTypeFilters;
  directions: string;
  selected: number[];
  sections: { index: number; chunks: DocumentChunk[] }[];
  onChange: (
    update: Pick<StudyKit, 'documentCoverageEnabled' | 'coverageFailures'>,
    fresh?: Question[],
  ) => void;
}

export function DocumentCoverage({
  kit,
  questions,
  busy,
  difficulty,
  filters,
  directions,
  selected,
  sections,
  onChange,
}: Props) {
  const units = useMemo(() => coverageUnits(kit.chunks || [], isNonAcademicBoilerplateChunk), [kit.chunks]);
  const pending = useMemo(() => pendingCoverage(units, questions), [units, questions]);
  const eligible = useMemo(() => {
    if (!selected.length) return pending;
    const ids = new Set(
      sections.filter((s) => selected.includes(s.index)).flatMap((s) => s.chunks.map((c) => c.id)),
    );
    return pending.filter((u) => ids.has(u.source.id));
  }, [pending, selected, sections]);
  const failures = kit.coverageFailures;
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [visible, setVisible] = useState(() => typeof document !== 'undefined' && !document.hidden);
  const batch = useMemo(() => coverageBatch(eligible, failures), [eligible, failures]);
  const enabled = kit.documentCoverageEnabled === true;
  const append = useEffectEvent((fresh: Question[]) => {
    const coverageFailures = remainingFailures(failures, batch, fresh, pending);
    onChange({ coverageFailures }, fresh);
  });

  useEffect(() => {
    const sync = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);

  useEffect(() => {
    if (!enabled || busy || !visible || error || !batch.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function run() {
      if (signal.aborted) return;
      const quota = getGroqQuotaGateStatus(false);
      if (quota.allInCooldown) {
        timer = setTimeout(run, Math.max(15000, quota.shortestWaitMs));
        return;
      }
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
        );
        if (signal.aborted) return;
        append(fresh);
      } catch {
        if (!signal.aborted) setError('Generación interrumpida');
      } finally {
        if (!signal.aborted) setRunning(false);
      }
    }
    // Una petición a la vez y prioridad para la práctica interactiva.
    timer = setTimeout(run, failures ? 15000 : 6000);
    return () => {
      clearTimeout(timer);
      controller.abort();
      setRunning(false);
    };
  }, [
    enabled,
    busy,
    visible,
    error,
    batch,
    questions,
    kit.title,
    kit.category,
    difficulty,
    filters,
    directions,
    failures,
  ]);

  if (!units.length) return null;
  const retry = !!error || (eligible.length > 0 && !batch.length);
  const status =
    error ||
    (!pending.length
      ? 'Todos con preguntas'
      : !enabled
        ? 'En pausa'
        : !eligible.length
          ? 'Pendientes fuera de tu selección'
          : retry
            ? 'Quedan pasajes sin pregunta válida'
            : busy
              ? 'En espera'
              : running
                ? 'Generando con IA…'
                : 'Por grupos con IA');
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
      <details className="min-w-0 flex-1">
        <summary className="cursor-pointer">
          {kit.extractionWarning && 'Lectura parcial · '}Pasajes con preguntas ·{' '}
          {units.length - pending.length}/{units.length} · {status}
        </summary>
        {kit.extractionWarning && <p className="mt-2 text-amber-500">{kit.extractionWarning}</p>}
        <p className="mt-2">
          Se cuentan pasajes del texto académico legible. Los grupos se guardan mientras estudias. Salir de
          esta vista detiene la generación.
        </p>
        {pending.length > 0 && (
          <ul className="mt-1 max-h-32 overflow-auto">
            {pending.slice(0, 12).map(({ id, source, text }) => (
              <li key={id} className="truncate">
                {source.materialIndex ? 'Archivo ' + source.materialIndex + ' · ' : ''}Pág.{' '}
                {source.pageOrSlide || 1} · {text.slice(0, 110)}
              </li>
            ))}
            {pending.length > 12 && <li>Y {pending.length - 12} pasajes más</li>}
          </ul>
        )}
      </details>
      {pending.length > 0 && (
        <button
          type="button"
          className="font-semibold text-rose-400 hover:underline"
          onClick={() => {
            const resume = !enabled || retry;
            if (resume) setError('');
            if (retry && enabled) {
              const ids = new Set(eligible.map((unit) => unit.id));
              onChange({
                coverageFailures: Object.fromEntries(
                  Object.entries(failures || {}).filter(([id]) => !ids.has(id)),
                ),
              });
            } else onChange({ documentCoverageEnabled: resume });
          }}
        >
          {!enabled ? 'Completar con IA' : retry ? 'Reintentar' : 'Pausar'}
        </button>
      )}
    </div>
  );
}
