/** Preserve signs, exponents and unit prefixes before any lexical similarity. */
export function normalizeSymbols(text: string): string {
  return text.normalize('NFC').replace(/[−﹣－]/g, '-').replace(/μ/g, 'µ')
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, digits => '^' + Array.from(digits as string, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(d)).join(''))
    .replace(/(\d),(?=\d)/g, '$1.').replace(/\s+/g, ' ').trim();
}

const factors: Record<string, [string, number]> = {
  m: ['length',1], cm:['length',0.01], mm:['length',0.001], km:['length',1000], 'µm':['length',1e-6],
  g:['mass',1], kg:['mass',1000], mg:['mass',1e-3], 'µg':['mass',1e-6], mcg:['mass',1e-6], ng:['mass',1e-9],
  L:['volume',1], l:['volume',1], mL:['volume',1e-3], ml:['volume',1e-3], 'µL':['volume',1e-6],
  s:['time',1], ms:['time',0.001], min:['time',60], h:['time',3600],
};

function quantities(input:string) {
  return Array.from(normalizeSymbols(input).matchAll(/([<>≤≥=]?)\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%|(?:mcg|min|[µmknc]?[mgLs]|ml|l|h)(?:\^[23])?(?![\p{L}\d]))?/gu), m=>{
    const [unit,power='1']=(m[3]||'').split('^');
    const [dim,scale]=factors[unit]||[unit,1];
    return {kind:m[1]+dim+'^'+power, value:Number(m[2])*scale**Number(power), raw:m[0]};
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

/** Only compare facts from the answer. Numbers in hypothetical question stems are not evidence. */
export function hasDirectAnswerEvidence(answer:string, source:string): boolean {
  const fold=(s:string)=>normalizeSymbols(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu,'');
  const evidence=fold(source);
  const text=fold(answer);
  if (!text || !evidence) return false;
  const numeric = (s:string)=>Array.from(s.matchAll(/(?<![\p{L}\d.])[+-]?\d+(?:\.\d+)?/gu),m=>m[0]);
  const available = new Set(numeric(evidence));
  if(numeric(text).some(n=>!available.has(n))) return false;
  if (evidence.includes(text)) return true;
  const terms=(s:string)=>s.match(/[\p{L}]{4,}/gu)?.filter(t=>!['para','sobre','este','esta','como','solo','cada','donde','tiene','entre','cuando','porque','correcta','opcion','debe'].includes(t))||[];
  const words = [...new Set(terms(text))];
  if (!words.length) return numeric(text).length>0;
  const index = new Set(terms(evidence).map(w=>w.slice(0,6)));
  const hits=words.filter(w=>index.has(w.slice(0,6))).length;
  return words.length<=2 ? hits===words.length : hits>=Math.max(2,Math.ceil(words.length*0.45));
}
