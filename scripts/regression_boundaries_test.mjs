import assert from 'node:assert/strict';
import {createServer} from 'vite';

const memory = new Map();
let full = false;
globalThis.localStorage = {
  get length() { return memory.size; },
  getItem: k => memory.get(k) ?? null,
  key: i => [...memory.keys()][i] ?? null,
  setItem(k,v) {
    if (full) throw new DOMException('quota','QuotaExceededError');
    memory.set(k,String(v));
  },
  removeItem: k => memory.delete(k),
};
globalThis.fetch = async () => { throw Error('Sin red'); };
const server=await createServer({configFile:false,envFile:false,appType:'custom',logLevel:'silent',
  server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true}});
const load=path=>server.ssrLoadModule('/src/'+path+'.ts');
const failures=[];
const test=async (name,fn)=>{
  try { await fn(); console.log('PASS',name); }
  catch(e) { failures.push(name); console.error(name, e.message.slice(0,200)); }
};
try {
  const progress=await load('engine/studyProgress');
  const {sanitizeSmartStudySession,authService:auth,flashcardProgressService}=await load('services/authService');
  const {safeLocalStorageSetItem,saveSessionItem,saveKitsToIndexedDB}=await load('services/storageService');
  const {calculateRealStreak}=await load('services/statsService');
  const ai=await load('services/aiService');
  const {groundStudyGuide}=await load('utils/studyGuideIntegrity');
  const {compareQuantities,hasDirectAnswerEvidence}=await load('utils/answerEvidence');
  const hit={id:'e1',questionId:'q1',isCorrect:true,actionType:'answer',userAnswer:'OK',timestampEpoch:100};
  const skip={id:'e2',questionId:'q2',isCorrect:false,userAnswer:'Pregunta saltada (sin penalización)',timestampEpoch:Date.now()};
  await test('E01 • salto antiguo y recarga de la copia compacta',()=>{
    const session=sanitizeSmartStudySession({history:[skip,hit],level:1,levelCorrectCount:1,questionsAnsweredTotal:2});
    assert.equal(session.history[0].actionType,'skip');
    assert.equal(session.studyTotals.answered,1);
    assert.equal(session.studyTotals.correct,1);
    assert.equal(calculateRealStreak([{history:[skip]}]),0);
    auth.saveSmartStudySession('u','kit-bruma',session);
    const saved=JSON.parse(memory.get('thea_ss_mem_u_kit-bruma'));
    assert.equal(saved.history[0].actionType,'skip');
    assert.equal(saved.studyTotals.correct,1);
  });
  await test('E02 • 60 intentos con historial de 15 y dos dispositivos',()=>{
    let totals=progress.readStudyTotals();
    for (let i=0;i<60;i++) totals=progress.recordStudyAttempt(totals,{...hit,questionId:'q'+(i%10),isCorrect:i%2===0},'device_a');
    const copy=progress.readStudyTotals({history:Array(15).fill(hit),studyTotals:totals});
    assert.equal(copy.answered,60);assert.equal(copy.correct,30);
    assert.equal(progress.coveredBankIds(copy.questionIds,Array.from({length:20},(_,i)=>({id:'q'+i}))).size,10);
    const second=progress.recordStudyAttempt(copy,hit,'device_b');
    const merged=progress.mergeStudyTotals(progress.recordStudyAttempt(copy,hit,'device_a'),second);
    assert.equal(merged.answered,62);assert.equal(merged.correct,32);
    assert.deepEqual(progress.mergeStudyTotals(merged,second),merged);
  });
  await test('E02 • una copia antigua o dañada no duplica puntos ni detiene la sincronización',()=>{
    const invalid={answered:8,correct:5,questionIds:['q1'],sources:{a:null}};
    const repaired=progress.readStudyTotals({studyTotals:invalid});
    assert.equal(progress.mergeStudyTotals(repaired,repaired).answered,8);
    assert.equal(progress.readStudyTotals({history:[hit],resetAt:200}).answered,0);
    const a={answered:2,correct:1,questionIds:['q2']}, b={answered:2,correct:2,questionIds:['q1']};
    assert.deepEqual(progress.mergeStudyTotals(a,b),progress.mergeStudyTotals(b,a));
  });
  await test('E08 • solo se puede anotar un intento respondido',()=>{
    const trial={...hit,id:'try',isCorrect:false};
    const attempts=[{...trial,id:'reveal',actionType:'give-up'},skip,trial,{...trial,id:'older'}];
    assert.equal(progress.selfAssessAttempt(attempts,'reveal'),attempts);
    assert.equal(progress.selfAssessAttempt(attempts,'e2'),attempts);
    const next=progress.selfAssessAttempt(attempts,'try');
    assert.deepEqual(next.map(x=>!!x.selfAssessed),[false,false,true,false]);
    assert.equal(progress.summarizeHistory(next).correct,0);
  });
  await test('E02 • un dispositivo antiguo no puede recuperar historial tras reinicio',()=>{
    const local={history:[],level:1,levelCorrectCount:0,resetAt:200,lastUpdated:200,questionsAnsweredTotal:0};
    const stale={history:[hit],level:1,levelCorrectCount:1,lastUpdated:300,questionsAnsweredTotal:1};
    const get=auth.getSmartStudySession, save=auth.saveSmartStudySession;
    try {
      let result=local;
      auth.getSmartStudySession=()=>local;
      auth.saveSmartStudySession=(_,__,session)=>{result=session};
      auth.mergeSmartStudySession('u','kit-x',stale);
      assert.equal(result.history.length,0);assert.equal(result.levelCorrectCount,0);
      assert.equal(progress.readStudyTotals(result).answered,0);
    } finally { auth.getSmartStudySession=get; auth.saveSmartStudySession=save; }
  });
  await test('E02 • otra pestaña no recupera puntuación anterior y los intentos nuevos se cuentan una vez',()=>{
    const kit='kit-reset';
    const reset={history:[hit],level:1,levelCorrectCount:0,resetAt:200,lastUpdated:200,questionsAnsweredTotal:0,
      answeredQuestionIds:[],studyTotals:{answered:0,correct:0,questionIds:[]}};
    const old={history:[hit],level:1,levelCorrectCount:1,lastUpdated:350,questionsAnsweredTotal:1};
    auth.saveSmartStudySession('u',kit,reset);
    memory.set('thea_ss_mem_u_'+kit,JSON.stringify(old));
    assert.equal(auth.getSmartStudySession('u',kit).resetAt,200);
    auth.saveSmartStudySession('u',kit,old);
    assert.equal(auth.getSmartStudySession('u',kit).studyTotals.answered,0);
    const next={...old,history:[{...hit,id:'e3',timestampEpoch:310,questionId:'q3'},hit]};
    auth.mergeSmartStudySession('u',kit,next);
    auth.mergeSmartStudySession('u',kit,next);
    const saved=auth.getSmartStudySession('u',kit);
    assert.equal(saved.studyTotals.answered,1);
    assert.deepEqual(saved.studyTotals.questionIds,['q3']);
    assert.equal(saved.history.length,2);
  });
  await test('D04 • una bajada de dominio en menos de un segundo y un reinicio se conservan',()=>{
    const kit='kit-fast';
    const initial={kitId:kit,currentIdx:0,masteryMap:{a:'mastered'},updatedAt:1};
    auth.saveFlashcardProgress('u',kit,initial);
    auth.saveAllFlashcardProgress('u',{[kit]:{...initial,updatedAt:2,masteryMap:{a:'to-learn'}}});
    assert.equal(auth.getFlashcardProgress('u',kit).masteryMap.a,'to-learn');
    auth.saveFlashcardProgress('u',kit,{...initial,updatedAt:5,resetAt:5,masteryMap:{}});
    auth.saveAllFlashcardProgress('u',{[kit]:{...initial,updatedAt:1500}});
    assert.deepEqual(auth.getFlashcardProgress('u',kit).masteryMap,{});
  });
  await test('D02 • una base de datos inaccesible no confirma escrituras',async()=>{
    flashcardProgressService.flushPendingSaves();
    await new Promise(resolve=>setImmediate(resolve));
    const events=new EventTarget();
    let warnings=0;
    events.addEventListener('thea_storage_warning',()=>warnings++);
    globalThis.window=events;
    try {
      await assert.rejects(saveSessionItem('demo',1),/IndexedDB/);
      await assert.rejects(saveKitsToIndexedDB('demo',[{id:'kit-a'}]),/IndexedDB/);
      auth.saveFlashcardProgress('u','a',{kitId:'a',masteryMap:{},currentIdx:0,updatedAt:1});
      flashcardProgressService.flushPendingSaves();
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(warnings,1);
    } finally { delete globalThis.window; }
  });
  await test('D02 • una biblioteca grande conserva la última copia si IndexedDB falla',async()=>{
    const key='thea_user_kits_small';
    memory.set(key,'[{"id":"original"}]');
    const large={id:'kit-a',title:'Grande',questions:[],flashcards:[],studyGuideMarkdown:'z'.repeat(500000)};
    await assert.rejects(auth.saveUserKitsAsync('small',[large]),/IndexedDB/);
    assert.equal(JSON.parse(memory.get(key))[0].id,'original');
  });
  await test('D02 • no perder originales ni anunciar éxito con ambos almacenes llenos',()=>{
    const keys=['thea_ss_mem_guest_kit-legacy','thea_fc_mem_guest_kit-legacy','thea_guest_kits','thea_study_kits_v2','thea_user_kits_u','thea_ss_mem_guest_guest_kit-x','thea_other_record','unrelated'];
    const data='x'.repeat(16001);
    keys.forEach(k=>memory.set(k,data));
    memory.set('thea_cache_thumbnail',data);
    full=true;
    let result;
    try { result=safeLocalStorageSetItem('thea_theme_mode','dark'); } finally { full=false; }
    assert.deepEqual(keys.filter(k=>memory.get(k)!==data),[]);
    assert.equal(result,false);
    assert.equal(memory.has('thea_cache_thumbnail'),false);
  });
  await test('I01 • fragmento único y evidencia al final de una fuente larga',()=>{
    const text='En Nara se fundó una biblioteca de mapas de las mareas. '.repeat(170)+'El primer código de inventario era BRUMA-427 y el responsable era Teo Lumen.';
    const brief=ai.buildContextualDocumentBrief({title:'Archivo',sourceText:text,chunks:[{id:'c1',text,chunkIndex:0}]},'¿Cuál es el primer código de inventario y quién era el responsable?');
    assert.match(brief,/BRUMA-427/);assert.match(brief,/Teo Lumen/);
  });
  await test('E06 • signos, unidades y cantidades en prosa',async()=>{
    for(const [left,right] of [['−5','5'],['m²','m'],['2 µg','2 g'],['0','0.00001'],['3 segundos','9 segundos'],['2 mg','2 Mg']]){
      const grade=await ai.evaluateShortAnswer(left,right,'¿Qué cantidad?');
      assert.equal(grade.isCorrect,false,left+' / '+right);
    }
    assert.equal(compareQuantities('100 cm','1 m'),'equal');
    assert.equal((await ai.evaluateShortAnswer('1/2','0,5','¿Qué valor?')).isCorrect,true);
  });
  await test('I03 • no premiar una cantidad de otra oración',()=>{
    const text='La humedad objetivo de la sala Ámbar se mantiene en el 45 por ciento. Al superar el 50 por ciento se activa una señal violeta.';
    const q={question:'¿Cuál es la humedad objetivo de la sala Ámbar?',type:'multiple-choice',options:['45 por ciento','50 por ciento','55 por ciento','60 por ciento'],topic:'Humedad'};
    assert.equal(ai.isQuestionGroundedInSourceText({...q,correctIndex:0},text),true);
    assert.equal(ai.isQuestionGroundedInSourceText({...q,correctIndex:1},text),false);
  });
  await test('I02 • el filtro no debe invertir afirmaciones ni desplazar cifras',()=>{
    const material='La sala Ámbar guarda los mapas originales del archivo. El plazo previsto es de 15 días. La reserva caduca a los 5 días.';
    const guide=groundStudyGuide('# Tema\n\nLa sala Ámbar no guarda los mapas originales del archivo.\n\nEl plazo previsto es de 5 días.',material,'Archivo',false);
    assert.ok(!guide.includes('no guarda') && !guide.includes('plazo previsto es de 5 días.'));
  });
  await test('I02 e I03 • no confundir signo, unidad o un 5 incrustado en 15',()=>{
    assert.equal(hasDirectAnswerEvidence('2 mg','La muestra pesa 2 Mg.'),false);
    assert.equal(hasDirectAnswerEvidence('2 mg','La muestra pesa 2 mg.'),true);
    const source='El depósito Ámbar conserva la temperatura a −5 grados. La reserva del depósito Ámbar dura 15 días.';
    const incorrect='El depósito Ámbar conserva la temperatura a 5 grados.';
    const table='| Depósito | Reserva |\n| --- | --- |\n| Ámbar | 5 días |';
    for (const fragment of [incorrect,table]) assert.ok(!groundStudyGuide(fragment,source,'Ensayo',false).includes(fragment));
    assert.equal(groundStudyGuide(source,source,'Ensayo',false),source);
  });
  await test('D07 • añadir tarjetas generadas respeta los cambios manuales',async()=>{
    const {appendUniqueFlashcards}=await server.ssrLoadModule('/src/components/flashcards/flashcardSanitizer.ts');
    const manual={id:'manual',term:'Atlas',definition:'Texto corregido'};
    const added={id:'otra',term:'Latitud',definition:'Distancia al ecuador'};
    const generated=[{id:'duplicada',term:' ATLAS ',definition:'Texto viejo'},added,added];
    assert.deepEqual(appendUniqueFlashcards([manual],generated),[manual,added]);
  });
  await test('R03 • evaluar la sección una sola vez por candidato y mantener el orden de empate',async()=>{
    const {rankStudyQuestions}=await load('engine/topicInterleaving');
    const pool=Array.from({length:150},(_,i)=>({id:String(i),topic:'Geografía',question:'¿Dónde está el río número '+i+'?'}));
    let calls=0;
    const ranked=rankStudyQuestions(pool,'Mapa',[],()=>{calls++;return 0});
    assert.equal(calls,150);
    assert.deepEqual(ranked,pool);
  });
  await test('I10 • retirar el saludo sin perder la frase',async()=>{
    memory.set('thea_general_base_url','http://localhost:11434/v1');
    globalThis.fetch=async()=>Response.json({choices:[{message:{content:'¡Excelente pregunta! La respuesta es BRUMA-427.'}}]});
    const response=await ai.askTheaAI('¿Cuál es el código?',{title:'Manual',sourceText:'El código era BRUMA-427.',chunks:[],questions:[],flashcards:[]},[]);
    assert.equal(response,'La respuesta es BRUMA-427.');
  });
} finally {await server.close()}
assert.deepEqual(failures,[]);
