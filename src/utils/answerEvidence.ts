/** Preserve signs, exponents and unit prefixes before any lexical similarity. */
export function normalizeSymbols(text: string): string {
  return text.normalize('NFC').replace(/[−﹣－]/g, '-').replace(/μ/g, 'µ')
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, digits => '^' + Array.from(digits as string, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(d)).join(''))
    .replace(/(\d),(?=\d)/g, '$1.').replace(/\s+/g, ' ').trim();
}

const factors: Record<string, [string, number]> = {
  m: ['length',1], cm:['length',0.01], mm:['length',0.001], km:['length',1000], 'µm':['length',1e-6],
  g:['mass',1], Mg:['mass',1e6], kg:['mass',1000], mg:['mass',1e-3], 'µg':['mass',1e-6], mcg:['mass',1e-6], ng:['mass',1e-9],
  L:['volume',1], l:['volume',1], mL:['volume',1e-3], ml:['volume',1e-3], 'µL':['volume',1e-6],
  s:['time',1], ms:['time',0.001], min:['time',60], h:['time',3600],
};

function quantities(input:string) {
  return Array.from(normalizeSymbols(input).matchAll(/([<>≤≥=]?)\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%|(?:mcg|min|[µmkncM]?[mgLs]|ml|l|h)(?:\^[23])?(?![\p{L}\d]))?/gu), m=>{
    const [unit,power='1']=(m[3]||'').split('^');
    const [dim,scale]=factors[unit]||[unit,1];
    return {offset:m.index, unit, kind:m[1]+dim+'^'+power, value:Number(m[2])*scale**Number(power), raw:m[0]};
  });
}

export function compareQuantities(left:string, right:string): 'equal'|'conflict'|'unknown' {
  const a=quantities(left), b=quantities(right);
  if (!a.length && !b.length) return 'unknown';
  if (a.length !== b.length || a.some((q,i)=>q.kind!==b[i].kind || !Number.isFinite(q.value) ||
      !Number.isFinite(b[i].value) || Math.abs(q.value-b[i].value)>Math.abs(b[i].value)*1e-9)) return 'conflict';
  if (a.length === 1 && a[0].raw===normalizeSymbols(left) && b[0].raw===normalizeSymbols(right)) return 'equal';
  return 'unknown';
}

// Comparar en la misma dimensión tanto en la fuente completa como en cada frase.
// Una cantidad con unidad ya validada no necesita repetir sus dígitos originales.
function supportsNumbers(answer: string, source: string): boolean {
  const numeric = (s:string) => normalizeSymbols(s).match(/(?<![\p{L}\d.])[+-]?\d+(?:\.\d+)?/gu) ?? [];
  const available = new Set(numeric(source));
  const measured = quantities(answer).filter(q => q.unit && q.unit !== '%');
  let rest = normalizeSymbols(answer);
  if (measured.length) {
    const facts = quantities(source);
    for (const q of measured.reverse()) {
      if (!Number.isFinite(q.value) || !facts.some(f => f.kind === q.kind &&
          Math.abs(q.value - f.value) <= Math.abs(q.value) * 1e-9)) return false;
      rest = rest.slice(0, q.offset) + ' ' + rest.slice(q.offset + q.raw.length);
    }
  }
  return numeric(rest).every(n => available.has(n));
}

/** Only compare facts from the answer. Numbers in hypothetical question stems are not evidence. */
export function hasDirectAnswerEvidence(answer:string, source:string): boolean {
  const fold=(s:string)=>normalizeSymbols(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  if (/\d/.test(answer) && !supportsNumbers(answer, source)) return false;
  const evidence=fold(source);
  const text=fold(answer);
  if (!text || !evidence) return false;
  if (evidence.includes(text)) return true;
  const terms=(s:string)=>s.match(/[\p{L}]{4,}/gu)?.filter(t=>!['para','sobre','este','esta','como','solo','cada','donde','tiene','entre','cuando','porque','correcta','opcion','debe'].includes(t))||[];
  const words = [...new Set(terms(text))];
  if (!words.length) return /\d/.test(text);
  const index = new Set(terms(evidence).map(w=>w.slice(0,6)));
  const hits=words.filter(w=>index.has(w.slice(0,6))).length;
  return words.length<=2 ? hits===words.length : hits>=Math.max(2,Math.ceil(words.length*0.45));
}

/** Evitar que una cifra citada para otro atributo sirva como prueba de la respuesta. */
export function quantityFitsQuestion(question: string, answer: string, source: string): boolean {
  const numbers = (s:string): string[] => normalizeSymbols(s).match(/(?<![\p{L}\d.])[+-]?\d+(?:\.\d+)?/gu) ?? [];
  if (!/\d/.test(answer) || answer.length > 100) return true;
  const values = numbers(answer);
  if (!values.length) return true;
  const fold = (s:string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const ignored = new Set(['cual','cuales','donde','como','cuando','cuanto','cuantos','valor','siguiente',
    'segun','correcta','correcto','indica','texto','documento','para','tiene','cada','esta','estas','entre']);
  const terms = (s:string) => new Set((fold(s).match(/\p{L}{4,}/gu) ?? [])
    .filter(w=>!ignored.has(w)).map(w=>w.slice(0,6)));
  const need = terms(question);
  if (need.size < 2) return true;
  let best = 0;
  let supported = 0;
  for (const passage of source.split(/(?<=[.!?;])\s+|\n+/)) {
    const digits = numbers(passage);
    if (!digits.length) continue;
    const tokens = terms(passage);
    let score = 0;
    for (const key of need) if (tokens.has(key)) score++;
    best = Math.max(score,best);
    if (supportsNumbers(answer, passage)) supported = Math.max(score,supported);
  }
  return best < 2 || supported >= best - 1;
}

/** La equivalencia algebraica no debe borrar mayúsculas significativas de las unidades SI. */
export function unitConflict(left:string,right:string):boolean {
  const a=quantities(left), b=quantities(right);
  if (a.length!==b.length || !a.length) return false;
  return a.some((q,i) => {
    if (!q.unit || !b[i].unit || q.unit==='%' || b[i].unit==='%') return false;
    return q.kind !== b[i].kind || Math.abs(q.value-b[i].value) > Math.abs(b[i].value)*1e-9;
  });
}
