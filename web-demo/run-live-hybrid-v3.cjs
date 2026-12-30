const fs = require('fs');
const path = require('path');
const os = require('os');
const { JSDOM } = require('jsdom');
const vm = require('vm');
const assert = require('node:assert/strict');

const DIST_DIR = path.resolve(__dirname, 'dist');
const OUT_DIR = __dirname;
const OLLAMA_PORT = process.env.OLLAMA_PORT || '11435';
const OLLAMA_BASE = `http://127.0.0.1:${OLLAMA_PORT}`;

async function runMode(mode, py) {
  const dom = new JSDOM(fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8'), {
    url: `http://localhost:8505/#bench`,
    runScripts: 'outside-only',
  });
  Object.assign(dom.window, {
    AbortController,
    AbortSignal,
    Response,
    TextEncoder,
    TextDecoder,
    scrollTo() {},
    matchMedia() { return { matches: false }; },
    structuredClone,
  });

  const ctx = dom.getInternalVMContext();
  for (const script of dom.window.document.scripts) {
    const code = script.src
      ? fs.readFileSync(path.join(DIST_DIR, new URL(script.src).pathname.slice(1)), 'utf8')
      : script.textContent;
    vm.runInContext(code, ctx);
  }

  function run(files, signal, opt = null) {
    signal?.throwIfAborted();
    py.runPython(
      "import sys,os,shutil;os.chdir('/tmp');shutil.rmtree('/tmp/workspace',ignore_errors=True);[sys.modules.pop(k,None) for k in ('subject','rates','shipping')]"
    );
    py.globals.set('payload', JSON.stringify(files));
    py.globals.set('options', JSON.stringify(opt));
    const r = JSON.parse(py.runPython(vm.runInContext('projectSuite', ctx)));
    if (r.problem) throw Error(r.problem);
    return r;
  }

  const el = id => dom.window.document.getElementById(id);
  dom.window.runProject = run;
  el('benchPort').value = OLLAMA_PORT;
  el('protocolPick').value = mode;
  el('protocolPick').onchange();
  el('suitePick').value = 'all';
  el('allowCompare').checked = true;

  const callLog = [];
  let tagsChecks = 0;

  dom.window.fetch = async (url, opt) => {
    if (url.endsWith('/tags')) {
      tagsChecks++;
      const res = await fetch(url, { signal: opt?.signal });
      return res;
    }
    const started = Date.now();
    const reqBody = opt?.body ? JSON.parse(opt.body) : null;
    try {
      const res = await fetch(url, {
        method: opt?.method || 'POST',
        headers: opt?.headers || { 'Content-Type': 'application/json' },
        body: opt?.body,
        signal: opt?.signal,
      });
      const text = await res.text();
      const elapsedMs = Date.now() - started;
      callLog.push({
        url,
        status: res.status,
        elapsedMs,
        model: reqBody?.model,
        seed: reqBody?.options?.seed,
        num_predict: reqBody?.options?.num_predict,
        responsePreview: text.slice(0, 500),
      });
      console.log(`[${mode}] Ollama call #${callLog.length} HTTP ${res.status} in ${(elapsedMs / 1000).toFixed(1)}s`);
      return new Response(text, { status: res.status, headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      const elapsedMs = Date.now() - started;
      callLog.push({
        url,
        error: e.name + ': ' + e.message,
        elapsedMs,
        model: reqBody?.model,
      });
      console.log(`[${mode}] Ollama call #${callLog.length} ERROR (${e.name}: ${e.message}) in ${(elapsedMs / 1000).toFixed(1)}s`);
      throw e;
    }
  };

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  await el('startCompare').onclick();
  const elapsedSeconds = +((Date.now() - t0) / 1000).toFixed(2);
  const finishedAt = new Date().toISOString();

  const key = mode === 'hybrid' ? 'rp.comparison.hybrid.v3' : 'rp.comparison.offline.v2';
  const records = JSON.parse(dom.window.localStorage.getItem(key) || '[]');
  const statusText = el('compareState').textContent;
  const countText = el('caseCount').textContent;

  dom.window.close();
  return {
    mode,
    key,
    startedAt,
    finishedAt,
    elapsedSeconds,
    statusText,
    countText,
    tagsChecks,
    totalModelCalls: callLog.length,
    callLog,
    results: records,
  };
}

(async () => {
  const tagsRes = await fetch(`${OLLAMA_BASE}/api/tags`);
  const tagsJson = await tagsRes.json();
  const qwen = tagsJson.models.find(m => m.name === 'qwen3.5:9b');
  assert(qwen, 'qwen3.5:9b not found on Ollama');
  const verRes = await fetch(`${OLLAMA_BASE}/api/version`);
  const verJson = await verRes.json();

  const py = await require('pyodide').loadPyodide();
  const pyVersion = py.runPython('import sys; sys.version');

  const meta = {
    deployment: 'dist snapshot (byte-for-byte match to https://repopilot-aii.vercel.app/)',
    runtime: 'jsdom 26.1.0 + Pyodide 0.27.7 (live local Ollama)',
    nodeVersion: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model || 'unknown',
    pythonVersion: pyVersion,
    ollamaBase: OLLAMA_BASE,
    ollamaVersion: verJson.version,
    modelTag: qwen.name,
    modelDigest: qwen.digest,
    modelSize: qwen.size,
    modelDetails: qwen.details,
  };

  console.log('=== META ===');
  console.log(JSON.stringify(meta, null, 2));

  console.log('\n=== RUNNING OFFLINE RULES v2 ===');
  const offline = await runMode('offline', py);
  fs.writeFileSync(
    path.join(OUT_DIR, 'live-offline-v2-results.json'),
    JSON.stringify({ meta, ...offline }, null, 2)
  );
  console.log(`Offline done in ${offline.elapsedSeconds}s: ${offline.countText}`);

  console.log('\n=== RUNNING HYBRID v3 WITH REAL QWEN 3.5 9B ===');
  const hybrid = await runMode('hybrid', py);
  fs.writeFileSync(
    path.join(OUT_DIR, 'live-hybrid-v3-results.json'),
    JSON.stringify({ meta, ...hybrid }, null, 2)
  );
  console.log(`Hybrid done in ${hybrid.elapsedSeconds}s: ${hybrid.countText}`);

  console.log('\n=== SUMMARY ===');
  const byId = new Map(hybrid.results.map(r => [r.id, r]));
  for (const r of hybrid.results) {
    const modelTrials = r.trials.filter(t => t.origin === 'Model fallback');
    const ruleWins = r.status === 'passed' && r.origin === 'Rule search';
    const modelWins = r.status === 'passed' && r.origin === 'Model fallback';
    console.log(
      `#${String(r.id).padEnd(6)} status=${r.status.padEnd(16)} origin=${String(r.origin || '-').padEnd(15)} modelCalls=${r.modelCalls || 0} sec=${r.seconds}s ruleWins=${ruleWins} modelWins=${modelWins} modelTrials=${modelTrials.length}`
    );
  }
})().catch(e => {
  console.error(e.stack || e);
  process.exitCode = 1;
});
