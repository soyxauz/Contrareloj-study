import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const scripts = readdirSync('scripts').filter(file=>/_test\.(ts|mjs)$/.test(file)).map(file=>'scripts/'+file);
const suites = [...scripts,'test_topic_interleaving.mjs','simulate_multi_question_session.mjs','verify_socratic_and_topic_variety.mjs'];
const selected = process.argv[2];

if (selected) {
  if (!suites.includes(selected)) throw Error('Prueba desconocida');
  // Aislar localStorage, los dobles de red y el caché de cada prueba.
  globalThis.fetch = async () => { throw new Error('Red externa desactivada en las pruebas'); };
  if (selected.endsWith('.mjs') && selected.startsWith('scripts/')) {
    await import('../'+selected);
  } else {
    const server = await createServer({
      configFile:false, envFile:false, logLevel:'silent', appType:'custom',
      server:{middlewareMode:true, watch:null, hmr:false}, optimizeDeps:{noDiscovery:true}
    });
    try { await server.ssrLoadModule('/'+selected); }
    finally { await server.close(); }
  }
} else {
  const failures=[];
  for (const suite of suites) {
    const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),suite],{
      encoding:'utf8', timeout:120000, maxBuffer:8*1024*1024,
    });
    if(result.status!==0) {
      console.error('FALLÓ', suite, result.error||'', result.stdout.slice(-900), result.stderr.slice(-2100));
      failures.push(suite);
    } else {
      console.log('OK',suite);
    }
  }
  console.log(suites.length-failures.length, 'de',suites.length,'grupos correctos');
  if(failures.length) process.exitCode=1;
}
