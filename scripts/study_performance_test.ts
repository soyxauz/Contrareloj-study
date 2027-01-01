import assert from 'node:assert/strict';
import { createMasteryPenalty } from '../src/engine/smartStudyPlanner';
import { searchIllustrationForQuestion } from '../src/services/imageSearchService';

import { createQuestionFeatureReader, rankStudyQuestions } from '../src/engine/topicInterleaving';
import type { Question } from '../src/types';

const planets: Question[] = ['Marte', 'Júpiter', 'Venus'].map((topic, i) => ({
  id: String(i), topic, question: '¿Qué características tiene la atmósfera de ' + topic + '?',
  difficulty: 'easy', explanation: topic,
}));
const readFeatures = createQuestionFeatureReader('Astronomía');
for (const recent of planets) {
  const history = [{ id: recent.id, topic: recent.topic, ...readFeatures(recent) }];
  const options = { adjustment: (q: Question) => q.id === recent.id ? 1 : 0 };
  assert.deepEqual(
    rankStudyQuestions(planets, 'Astronomía', history, () => 0, {...options, readFeatures}),
    rankStudyQuestions(planets, 'Astronomía', history, () => 0, options),
  );
}
const revised = { ...planets[0], question: '¿Qué fuerza produce las mareas oceánicas?' };
assert.notDeepEqual(readFeatures(revised).stemTokens, readFeatures(planets[0]).stemTokens);
assert.equal(readFeatures(revised), readFeatures(revised));

const profile = {
  Marte: { mastery: 0.74 },
  Venus: { mastery: 0.75 },
  Tierra: { mastery: 0.4, status: 'mastered' },
};
let comparisons = 0;
const matches = (a: string, b: string) => {
  comparisons++;
  return a.toLowerCase() === b.toLowerCase();
};
const penalty = createMasteryPenalty(profile, matches);
assert.equal(penalty('marte'), 0);
assert.equal(penalty('marte'), 0);
assert.equal(comparisons, 2);
assert.equal(penalty('venus'), 18);
assert.equal(penalty('tierra'), 18);
profile.Marte.mastery = 0.9;
assert.equal(createMasteryPenalty(profile, matches)('marte'), 18);

const originalFetch = globalThis.fetch;
const requests: AbortSignal[] = [];
try {
  const controller = new AbortController();
  globalThis.fetch = async (_, init) => {
    const signal = init!.signal!;
    requests.push(signal);
    return new Promise<Response>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelada')), { once: true });
    });
  };
  const term = 'Mitocondria celular';
  const pending = searchIllustrationForQuestion(term, undefined, [], controller.signal);
  const firstBatch = requests.length;
  assert.ok(firstBatch > 0);
  controller.abort();
  assert.equal(await pending, null);
  assert.equal(requests.length, firstBatch);
  assert.ok(requests.every(signal => signal.aborted));
  assert.equal(await searchIllustrationForQuestion(term, undefined, [], controller.signal), null);
  assert.equal(requests.length, firstBatch);

  // Una cancelación no debe dejar un resultado vacío en caché para el próximo intento.
  let retries = 0;
  globalThis.fetch = async () => {
    retries++;
    return new Response(null, { status: 404 });
  };
  await searchIllustrationForQuestion(term);
  assert.ok(retries > firstBatch);
} finally {
  globalThis.fetch = originalFetch;
}
