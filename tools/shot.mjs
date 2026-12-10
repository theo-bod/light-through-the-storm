// Fast iteration screenshots on the real GPU.
//   node tools/shot.mjs --out .shots [--html index.html] [--cams hero,drone] [--size 1280x720]
//        [--compose '{"shot":"inspect","eye":[8,-9,3],"target":[7,0,2],"fov":40}' --name side]
//        [--composefile shots.json]   (array of {name, ...compose options})
// Prints every console error / WebGPU warning; exits 1 if there were any.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchGPU, assertGPU } from './gpu.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const html = path.resolve(String(opt('html', 'index.html')));
const out = path.resolve(String(opt('out', '.shots')));
const [W, H] = String(opt('size', '1280x720')).split('x').map(Number);
const timeout = Number(opt('timeout', 90000));

// Only one test browser renders at a time, even when several agents are testing, so the machine stays usable.
const LOCK = path.join(os.tmpdir(), 'golden-line-gpu.lock');
let holdsLock = false;
async function acquireLock() {
  const deadline = Date.now() + 15 * 60 * 1000;
  for (;;) {
    try { fs.mkdirSync(LOCK); holdsLock = true; return; } catch {}
    try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 4 * 60 * 1000) fs.rmdirSync(LOCK); } catch {}
    if (Date.now() > deadline) throw new Error('could not get the GPU test lock');
    await new Promise((r) => setTimeout(r, 700));
  }
}
const releaseLock = () => { if (holdsLock) { try { fs.rmdirSync(LOCK); } catch {} holdsLock = false; } };

let browser;
const bye = async (code, why) => {
  if (why) console.error('[teardown]', why);
  try { await browser?.close(); } catch {}
  releaseLock();
  process.exit(code);
};
process.on('exit', releaseLock);
process.on('SIGINT', () => bye(130, 'interrupted'));
process.on('SIGTERM', () => bye(143, 'terminated'));
process.on('uncaughtException', (e) => bye(1, e));
process.on('unhandledRejection', (e) => bye(1, e));
await acquireLock();
const watchdog = setTimeout(() => bye(1, `timed out after ${timeout} ms`), timeout);

browser = await launchGPU({ headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => {
  const text = m.text();
  if (text.includes('powerPreference option is currently ignored')) return;
  if (m.type() === 'error' || /WGSL|GPUValidationError|Invalid .*Pipeline|THREE\./i.test(text)) problems.push(text);
  if (/^\[(gpu|ride|perf|dbg)\]/.test(text)) console.log(text);
});
page.on('pageerror', (e) => problems.push(String(e.stack || e.message || e)));

const query = String(opt('query', 'hud=0'));
await page.goto(`${pathToFileURL(html).href}?${query}`, { waitUntil: 'load', timeout });
await assertGPU(page);
const t0 = Date.now();
try {
  await page.waitForFunction(() => window.__ride, null, { timeout: 15000 });
  await page.evaluate(() => window.__ride.ready);
} catch (e) {
  console.log('[shot] app never became ready:', e.message.split('\n')[0]);
  for (const p of problems.slice(0, 8)) console.log('  !', p.slice(0, 1500));
  await bye(1);
}
console.log(`[shot] ready in ${Date.now() - t0} ms`);
fs.mkdirSync(out, { recursive: true });

const jobs = [];
const cams = opt('cams', null);
if (cams) for (const name of String(cams).split(',')) jobs.push({ name, preset: name });
if (opt('compose', null)) jobs.push({ name: String(opt('name', 'custom')), options: JSON.parse(String(opt('compose'))) });
if (opt('composefile', null)) for (const j of JSON.parse(fs.readFileSync(String(opt('composefile')), 'utf8'))) { const { name, ...options } = j; jobs.push({ name, options }); }
if (!jobs.length) jobs.push({ name: 'default' });

for (const job of jobs) {
  const start = Date.now();
  let info = null;
  try {
    if (job.preset) info = await page.evaluate((n) => window.__worldTaste.setCamera(n), job.preset);
    else if (job.options) info = await page.evaluate((o) => window.__ride.compose(o), job.options);
    else await page.waitForTimeout(2500);
  } catch (e) {
    console.log(`[shot] ${job.name} failed: ${e.message.split('\n').slice(0, 6).join(' | ')}`);
  }
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(out, `${job.name}.png`) });
  const stats = await page.evaluate(() => window.__ride.stats());
  console.log(`[shot] ${job.name} (${Date.now() - start} ms) draws ${stats.drawCalls} tris ${(stats.triangles / 1e6).toFixed(2)}M fps~${stats.fps} ${info ? JSON.stringify(info.camera) : ''} -> ${path.join(out, job.name + '.png')}`);
}
if (problems.length) {
  console.log(`[shot] ${problems.length} problem(s):`);
  for (const p of [...new Set(problems)].slice(0, 6)) console.log('  !', p.slice(0, 1800));
}
clearTimeout(watchdog);
await bye(problems.length ? 1 : 0);
