// Real-render screenshots + smoke test for Tidepool Turbo.
// Serves game/ locally, drives headless Chromium over CDP, captures the four
// ?shot= scenes at 1280x720 as JPEG into screenshots/, then plays for real
// from the menu (Enter, hold W, steer) and fails on any console error.
// Usage: node shots-capture.mjs
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 8124;
const DBG = 9357;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// This machine's Chromium build requires a WebGL domain policy file to start.
const policy = '/tmp/hatch-webgl-policy.txt';
writeFileSync(policy, 'hatch-webgl-all-origins-v1\n');
const policySha = createHash('sha256').update('hatch-webgl-all-origins-v1\n').digest('hex');

// Note: this Chromium blocks http://127.0.0.1 navigations (local-network
// checks), so the game is loaded from file:// — it needs no server anyway,
// being plain static files with no network requests. serve.ts on PORT is
// still exercised separately by curl in the entry's test notes.
const server = spawn('node', ['serve.ts', '--port', String(PORT)], { cwd: here, stdio: 'ignore' });
const chrome = spawn('/opt/meta-chromium/chrome', [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
  '--allow-file-access-from-files',
  '--mute-audio', '--window-size=1280,720',
  '--hatch-webgl-allowed-domains-file=' + policy,
  '--hatch-webgl-allowed-domains-sha256=' + policySha,
  '--remote-debugging-port=' + DBG, 'about:blank',
], { stdio: 'ignore' });

async function pageWsUrl() {
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch('http://127.0.0.1:' + DBG + '/json/list');
      const page = (await res.json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* chrome not up yet */ }
    await sleep(200);
  }
  throw new Error('chromium did not start');
}

const errors = [];
let seq = 0;
const pending = new Map();
const ws = new WebSocket(await pageWsUrl());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  }
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    errors.push(msg.params.entry.text);
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (r?.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r?.result?.value;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
  });
  mkdirSync(join(here, 'screenshots'), { recursive: true });
  const shots = JSON.parse(readFileSync(join(here, 'shots.json'), 'utf8'));
  for (const shot of shots) {
    await send('Page.navigate', { url: 'file://' + join(here, 'game', 'index.html') + shot.query });
    await sleep(1600);
    const state = await evaluate('window.TidepoolTurbo && window.TidepoolTurbo.state');
    const capture = await send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
    const file = join(here, 'screenshots', shot.name);
    writeFileSync(file, Buffer.from(capture.data, 'base64'));
    console.log(shot.name, 'state=' + state, statSync(file).size + ' bytes');
  }
  // Play for real: menu -> Enter -> countdown -> hold W and steer a little.
  await send('Page.navigate', { url: 'file://' + join(here, 'game', 'index.html') });
  await sleep(900);
  const key = (type, k, code, vk) => send('Input.dispatchKeyEvent', {
    type, key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
  });
  await key('keyDown', 'Enter', 'Enter', 13);
  await key('keyUp', 'Enter', 'Enter', 13);
  await sleep(4200); // countdown
  await key('keyDown', 'w', 'KeyW', 87);
  await sleep(3500);
  await key('keyDown', 'd', 'KeyD', 68);
  await sleep(700);
  await key('keyUp', 'd', 'KeyD', 68);
  await sleep(2500);
  await key('keyUp', 'w', 'KeyW', 87);
  const report = await evaluate(`(() => {
    const g = window.TidepoolTurbo;
    return {
      state: g.state,
      playerDist: Math.round(g.player.dist),
      playerSpeed: Math.round(g.player.speed),
      position: g.standings.indexOf(g.player) + 1,
      racers: g.standings.length,
    };
  })()`);
  console.log('playtest', JSON.stringify(report));
  if (report.state !== 'racing' || report.playerDist < 400 || report.racers !== 8) {
    throw new Error('playtest did not race as expected');
  }
  if (errors.length) throw new Error('console errors: ' + errors.join(' | '));
  console.log('OK: 4 screenshots, playtest racing, no console errors');
} finally {
  ws.close();
  chrome.kill();
  server.kill();
}
