// Frame-pacing test for director mode on the real GPU. Reports dropped frames and hitches per shot.
//   node tools/perf.mjs [--seconds 180] [--headed] [--size 1920x1080] [--start 0.04] [--daylen 1]
import fs from 'node:fs';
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
const SECONDS = Number(opt('seconds', 180));
const HEADED = opt('headed', false) === true;
const [W, H] = String(opt('size', '1920x1080')).split('x').map(Number);
const OUT = path.resolve(String(opt('out', '.world-check')));
const query = new URLSearchParams({ hud: '0', perf: '1' });
if (opt('start', null) !== null) query.set('time', String(opt('start')));
if (opt('daylen', null) !== null) query.set('dayspeed', String(opt('daylen')));

let browser;
const bye = async (code, why) => {
  if (why) console.error('[teardown]', why);
  try { await browser?.close(); } catch {}
  process.exit(code);
};
process.on('SIGINT', () => bye(130, 'interrupted'));
process.on('SIGTERM', () => bye(143, 'terminated'));
process.on('uncaughtException', (e) => bye(1, e));
process.on('unhandledRejection', (e) => bye(1, e));

browser = await launchGPU({ headless: !HEADED, extraArgs: HEADED ? [`--window-size=${W},${H}`, '--window-position=0,0'] : [] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' || /WGSL|GPUValidationError|Invalid .*Pipeline/i.test(t)) problems.push(t);
  if (/^\[(gpu|ride|perf)\]/.test(t)) console.log(t);
});
page.on('pageerror', (e) => problems.push(String(e.message || e)));

await page.goto(`${pathToFileURL(path.resolve('index.html')).href}?${query}`, { waitUntil: 'load', timeout: 60000 });
await assertGPU(page);
const loadStart = Date.now();
await page.evaluate(() => window.__ride.ready);
console.log(`[perf] ready after ${Date.now() - loadStart} ms`);
await page.waitForTimeout(1500);
await page.evaluate(() => window.__ride.perfStart({ director: true }));
for (let elapsed = 0; elapsed < SECONDS; elapsed += 15) {
  await page.waitForTimeout(Math.min(15, SECONDS - elapsed) * 1000);
  const live = await page.evaluate(() => window.__ride.perfPeek());
  console.log(`[perf] ${Math.min(SECONDS, elapsed + 15)}s  fps ${live.fps}  cpu ${live.cpu} ms  gpu ${live.gpu} ms  shot ${live.shot}  tod ${live.tod}`);
}
const report = await page.evaluate(() => window.__ride.perfStop());
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'perf.json'), JSON.stringify({ ...report, problems: problems.slice(0, 20), size: `${W}x${H}`, headed: HEADED }, null, 2));

const line = (name, s) => `${name.padEnd(10)} frames ${String(s.frames).padStart(6)}  p50 ${s.p50}  p95 ${s.p95}  p99 ${s.p99}  max ${s.max}  >20ms ${s.over20}  >34ms ${s.over34}  cpu p95 ${s.cpu95}  gpu p50/p95 ${s.gpu50}/${s.gpu95}`;
console.log(line('ALL', report.all));
for (const [shot, stats] of Object.entries(report.shots)) console.log(line(shot, stats));
console.log(`[perf] cuts ${report.cuts}, jumps ${report.jumps}, draw calls max ${report.drawCalls}, triangles max ${report.triangles}`);
console.log('[perf] worst frames:', JSON.stringify(report.worst));
if (problems.length) console.log(`[perf] ${problems.length} console problems; first: ${problems[0].slice(0, 500)}`);
await bye(problems.length ? 1 : 0);
