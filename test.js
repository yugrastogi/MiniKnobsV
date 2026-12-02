// Smoke test: starts the server (in test mode, no real MIDI needed) and checks the things that
// used to break it. Run with:  npm test
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const WebSocket = require('ws');

const PORT = 3900 + Math.floor(Math.random() * 90);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-test-'));
const layoutFile = path.join(dir, 'layouts.v2.json');
const child = spawn(process.execPath, [path.join(__dirname, 'server.js'), '--test-mode'], {
  env: { ...process.env, PORT: String(PORT), PK_DATA_DIR: dir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => { log += d; });
child.stderr.on('data', (d) => { log += d; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p }, (res) => {
    res.resume();
    res.on('end', () => resolve(res.statusCode));
  }).on('error', reject);
});

function openWs(origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, origin ? { origin } : {});
    ws.once('message', (m) => { try { resolve({ ws, hello: JSON.parse(m.toString()) }); } catch (e) { reject(e); } });
    ws.once('unexpected-response', (_req, res) => reject(new Error('HTTP ' + res.statusCode)));
    ws.once('error', reject);
  });
}

const goodLayout = {
  v: 3, active: 'a',
  pages: [{ id: 'a', name: 'Synth 1', ch: 1, mod: 0,
    controls: [{ id: 'k1', type: 'knob', label: 'CUTOFF', cc: 74, n: 0.5 }] }],
};

async function run() {
  for (let i = 0; ; i++) {
    try { if (await get('/') === 200) break; } catch (_) {}
    if (i > 50) throw new Error('server did not start:\n' + log);
    await sleep(100);
  }

  assert.strictEqual(await get('/'), 200, 'index page loads');
  assert.strictEqual(await get('/app.js'), 200, 'app.js loads');
  assert.strictEqual(await get('/style.css'), 200, 'controller stylesheet loads');
  assert.strictEqual(await get('/controller.js'), 200, 'shared controller model loads');
  assert.strictEqual(await get('/%'), 400, 'malformed URL is rejected, not fatal');
  assert.strictEqual(await get('/%00'), 400, 'null byte is rejected');
  assert.strictEqual(await get('/../server.js'), 403, 'path traversal is blocked');
  assert.strictEqual(await get('/__miniknobsv'), 200, 'phone app can identify the server');
  assert.strictEqual(await get('/nope'), 404, 'unknown file is 404');
  assert.strictEqual(await get('/'), 200, 'server is still alive after bad requests');

  const plain = await openWs();
  assert.strictEqual(plain.hello.t, 'hello', 'client without Origin is accepted');
  plain.ws.close();

  await assert.rejects(openWs('http://evil.example'), /403/, 'foreign Origin is refused');

  const ok = await openWs(`http://127.0.0.1:${PORT}`);
  ok.ws.send(JSON.stringify({ t: 'save', layouts: { v: 3, pages: [] } }));
  ok.ws.send(JSON.stringify({ t: 'save', layouts: { v: 3, active: 'a', pages: [{ id: 'a', name: 'x', controls: [{ id: 'k', type: 'knob', label: '', cc: 999, n: 0.5 }] }] } }));
  await sleep(700);
  assert.ok(!fs.existsSync(layoutFile), 'invalid layouts are not written');

  ok.ws.send(JSON.stringify({ t: 'save', layouts: goodLayout }));
  await sleep(700);
  assert.ok(fs.existsSync(layoutFile), 'valid layout is written');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(layoutFile, 'utf8')), goodLayout);
  ok.ws.close();
}

run().then(
  () => { console.log('All checks passed.'); finish(0); },
  (err) => { console.error('FAILED:', err.message); finish(1); },
);

function finish(code) {
  child.kill();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  process.exit(code);
}
