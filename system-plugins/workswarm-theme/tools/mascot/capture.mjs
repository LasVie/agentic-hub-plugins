// Render a mascot frame by frame in headless Chromium, each frame on a black and on a white background.
// Usage: node capture.mjs <chrome> <out-dir> [frames=50] [distance=2.1] [page=hive.html] [query]
// sdf.html takes the mascot as a query, e.g. `8.2 sdf.html m=aurora`.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [chrome, outDir, framesArg = '50', distance = '2.1', pageName = 'hive.html', query = ''] = process.argv.slice(2);
const frames = Number(framesArg);
mkdirSync(outDir, { recursive: true });
const page = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), pageName));
page.search = `?distance=${distance}${query ? `&${query}` : ''}`;
const profile = mkdtempSync(join(tmpdir(), 'mascot-'));
const proc = spawn(chrome, ['--headless', '--remote-debugging-port=9341', `--user-data-dir=${profile}`,
  '--allow-file-access-from-files', '--window-size=480,480', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch('http://127.0.0.1:9341/json')).json()).find((t) => t.type === 'page'); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }));
let id = 0; const pending = new Map(); const errors = [];
ws.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result ?? msg); pending.delete(msg.id); return; }
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;

await send('Runtime.enable'); await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 480, height: 480, deviceScaleFactor: 2, mobile: false });
await send('Page.navigate', { url: page.href });
for (let i = 0; i < 50 && (await evaluate('document.title')) !== 'ready'; i++) await sleep(100);
const loop = await evaluate('window.LOOP');
if (!loop) { console.error('render page did not start', errors); process.exit(1); }
for (let i = 0; i < frames; i++) {
  const t = (loop * i) / frames;
  for (const background of ['black', 'white']) {
    const size = await evaluate(`renderFrame(${t}, '${background}')`);
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 480, height: 480, scale: 1 } });
    writeFileSync(join(outDir, `frame-${String(i).padStart(3, '0')}-${background}.png`), Buffer.from(shot.data, 'base64'));
    if (i === 0 && background === 'black') console.log('drawing buffer', size);
  }
}
console.log(JSON.stringify({ frames, loop, errors }));
ws.close(); proc.kill();
