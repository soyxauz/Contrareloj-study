import assert from 'node:assert/strict';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
  clear: () => { mem.clear(); },
};

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const { SmartStudyView } = await vite.ssrLoadModule('/src/components/SmartStudyView.tsx');

  const chunks = Array.from({ length: 6 }, (_, i) => ({
    id: `chk-${i + 1}`,
    chunkIndex: i,
    pageOrSlide: i + 1,
    heading: `Fisiopatología Renal ${i + 1}`,
    text: 'El cálculo de la brecha aniónica plasmática permite clasificar las acidosis metabólicas normoclorémicas e hiperclorémicas en pacientes críticos.',
    tokenCount: 120,
  }));

  const freshKit = {
    id: `kit-brand-new-${Date.now()}`,
    title: 'Fisiopatología Renal y Equilibrio Ácido-Base',
    category: 'Medicina Interna',
    description: 'Kit recién creado sin sesión previa guardada',
    icon: 'BookOpen',
    color: 'from-rose-500 to-pink-600',
    questions: [
      {
        id: 'q-init-1',
        type: 'multiple-choice',
        difficulty: 'easy',
        topic: 'Brecha aniónica',
        question: '¿Qué parámetro calcula la brecha aniónica plasmática estándar?',
        options: [
          'Aniones no medidos en plasma',
          'Osmolaridad urinaria efectiva',
          'Capacidad residual funcional pulmonar',
          'Presión oncótica capilar glomerular',
        ],
        correctIndex: 0,
        explanation: 'La brecha aniónica estima los aniones plasmáticos no medidos.',
        sourceChunkId: 'chk-1',
        sourcePageOrSlide: 1,
      },
    ],
    flashcards: [],
    studyGuideMarkdown: '',
    podcast: null,
    sourceText: chunks.map((c) => c.text).join('\n\n'),
    chunks,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const html = renderToStaticMarkup(
    React.createElement(SmartStudyView, { kit: freshKit, userId: 'u-brand-new' })
  );

  const plainText = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.ok(
    plainText.includes('brecha aniónica plasmática estándar'),
    `Rendered SmartStudyView text must contain the initial question for a brand-new kit, got: ${plainText.slice(0, 300)}`
  );
  assert.ok(
    plainText.includes('Aniones no medidos en plasma'),
    'Rendered SmartStudyView text must contain the correct option'
  );
  assert.ok(
    !plainText.includes('Cargando preguntas'),
    'Brand-new kit with a valid easy question must NOT show loading placeholder'
  );
  console.log('PASS: SmartStudyView renders a brand-new kit (savedSession=null) with zero TDZ crash');

  // Verify ShareKitModal SSR safety (no document ReferenceError)
  const { ShareKitModal } = await vite.ssrLoadModule('/src/components/ShareKitModal.tsx');
  const shareHtml = renderToStaticMarkup(
    React.createElement(ShareKitModal, { isOpen: true, onClose: () => {}, kit: freshKit })
  );
  assert.equal(shareHtml, '', 'ShareKitModal must safely render empty string in SSR when document is undefined');
  console.log('PASS: ShareKitModal renders safely in SSR without document ReferenceError');

  // Verify stripEmbeddedOptionsFromStem preserves numbered premise lists and strips A-D options
  const { stripEmbeddedOptionsFromStem } = await vite.ssrLoadModule('/src/components/QuestionPrompt.tsx');
  const withPremises = 'Analiza las siguientes ecuaciones:\n1. x + y = 5\n2. x - y = 1\n¿Cuál es el valor de x?';
  assert.equal(stripEmbeddedOptionsFromStem(withPremises), withPremises);
  const withEmbedded = '¿Cuál es el órgano principal del sistema nervioso?\nA) Cerebro\nB) Hígado\nC) Riñón\nD) Bazo';
  assert.equal(stripEmbeddedOptionsFromStem(withEmbedded), '¿Cuál es el órgano principal del sistema nervioso?');
  console.log('PASS: stripEmbeddedOptionsFromStem preserves numbered premises and strips embedded A-D options');
} finally {
  await vite.close();
}
