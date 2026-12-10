// Renders the film frame by frame from the built ride: no screen recording.
//   node tools/render-video.mjs [--html index.html] [--plan tools/film.json] [--out .] [--work DIR]
//                               [--only name,name] [--seconds N] [--scale 1|2] [--name sonnet-next-train]
// Each take is encoded on its own with NVENC (so every cut starts on a keyframe), the soundtrack is rendered
// offline from the same frames, and the takes are joined without re-encoding the picture.
// Writes <out>/<name>.mp4, <out>/segments/*.mp4, <out>/stills/*.png and <out>/segments/cut-list.txt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { launchGPU, assertGPU } from './gpu.mjs';

const args = process.argv.slice(2);
const opt = (key, fallback) => {
  const i = args.indexOf(`--${key}`);
  return i === -1 ? fallback : args[i + 1];
};
const plan = JSON.parse(fs.readFileSync(path.resolve(opt('plan', 'tools/film.json')), 'utf8'));
const HTML = path.resolve(opt('html', 'index.html'));
const OUT = path.resolve(opt('out', '.'));
const WORK = path.resolve(opt('work', path.join(os.tmpdir(), 'golden-line-film')));
const NAME = opt('name', 'sonnet-next-train');
const ONLY = opt('only', null)?.split(',');
const SECONDS = opt('seconds', null);
const SCALE = Number(opt('scale', plan.scale));
const { fps: FPS, width: W, height: H } = plan;
const TARGET_LUFS = -14;
const segments = plan.segments.filter((s) => !ONLY || ONLY.includes(s.name)).map((s) => (SECONDS ? { ...s, seconds: Number(SECONDS) } : s));

// ---------------------------------------------------------------- teardown, installed before anything starts
const LOCK = path.join(os.tmpdir(), 'golden-line-gpu.lock');
const STALL_MS = 6 * 60 * 1000;
let held = false, browser = null, beat = null, progressAt = Date.now();
const alive = () => { progressAt = Date.now(); };
const children = new Set();
const release = () => { if (held) { try { fs.rmdirSync(LOCK); } catch {} held = false; } };
const bye = async (code, why) => {
  if (why) console.error('[teardown]', why);
  clearInterval(beat);
  for (const child of children) { try { child.kill('SIGKILL'); } catch {} }
  // a hung page must not stop the tool from leaving
  try { await Promise.race([browser?.close(), new Promise((r) => setTimeout(r, 8000))]); } catch {}
  release();
  process.exit(code);
};
// A hung page or a stuck encoder must not sit on the GPU lock for ever.
setInterval(() => { if (Date.now() - progressAt > STALL_MS) bye(1, 'stalled: nothing has moved for six minutes'); }, 10000).unref();
process.on('exit', () => { for (const child of children) { try { child.kill('SIGKILL'); } catch {} } release(); });
process.on('SIGINT', () => bye(130, 'interrupted'));
process.on('SIGTERM', () => bye(143, 'terminated'));
process.on('uncaughtException', (e) => bye(1, e));
process.on('unhandledRejection', (e) => bye(1, e));

async function acquireLock() {
  for (const until = Date.now() + 20 * 60 * 1000; ;) {
    try { fs.mkdirSync(LOCK); held = true; break; } catch {}
    alive();
    try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 4 * 60 * 1000) fs.rmdirSync(LOCK); } catch {}
    if (Date.now() > until) throw new Error('could not get the GPU lock');
    await new Promise((r) => setTimeout(r, 700));
  }
  beat = setInterval(() => { try { const now = new Date(); fs.utimesSync(LOCK, now, now); } catch {} }, 20000);
}

/** Runs ffmpeg or ffprobe to completion; resolves with everything it printed. */
function run(command, argv, { input = false } = {}) {
  const child = spawn(command, argv, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
  children.add(child);
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err = (err + d).slice(-200000); });
  const done = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => {
      children.delete(child);
      alive();
      if (code === 0) resolve({ out, err });
      else reject(new Error(`${command} exited with ${code}\n${err.slice(-3000)}`));
    });
  });
  done.catch(() => {});                 // reported where it is awaited
  return { child, done };
}
const ffmpeg = (argv) => run('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...argv]).done;

// No B-frames, so joining the takes without re-encoding keeps every frame time exact.
const NVENC = ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-profile:v', 'high', '-level:v', '4.2', '-rc', 'vbr',
  '-cq', '19', '-b:v', '0', '-maxrate', '40M', '-bufsize', '62M', '-spatial-aq', '1', '-temporal-aq', '1', '-rc-lookahead', '32',
  '-bf', '0', '-g', String(FPS * 2)];
// The frames are full-range sRGB: convert with the BT.709 matrix players assume for HD, and say so in the stream.
const TO_YUV = 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p,'
  + 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';

function startEncoder(file) {
  const { child, done } = run('ffmpeg', ['-hide_banner', '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', 'pipe:0',
    '-vf', TO_YUV, ...NVENC, '-video_track_timescale', '15360', file], { input: true });
  child.stdin.on('error', () => {});    // a dead encoder is reported by `done`
  // Waiting for the pipe to drain must also end if the encoder dies, or the tool would wait for ever.
  const write = (buffer) => new Promise((resolve, reject) => {
    const gone = () => done.then(() => reject(new Error('the encoder closed early')), reject);
    if (child.exitCode !== null || child.stdin.destroyed) { gone(); return; }
    if (child.stdin.write(buffer)) { resolve(); return; }
    const closed = () => { child.stdin.off('drain', drained); gone(); };
    const drained = () => { child.off('close', closed); resolve(); };
    child.stdin.once('drain', drained);
    child.once('close', closed);
  });
  return { write, finish: () => { child.stdin.end(); return done; } };
}

// ---------------------------------------------------------------- audio helpers
function writeWav(file, samples, rate) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 8, 28); head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, data]));
}

async function loudness(file, from = null, seconds = null) {
  const cut = from === null ? [] : ['-ss', from.toFixed(4), '-t', seconds.toFixed(4)];
  const { err } = await ffmpeg([...cut, '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const summary = err.slice(err.lastIndexOf('Summary:'));
  const pick = (re) => Number(summary.match(re)?.[1]);
  return { lufs: pick(/I:\s+(-?[\d.]+|-?inf|nan) LUFS/), peak: pick(/Peak:\s+(-?[\d.]+|-?inf) dBFS/), range: pick(/LRA:\s+([\d.]+) LU/) };
}

// ---------------------------------------------------------------- render
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(path.join(OUT, 'segments'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'stills'), { recursive: true });
await acquireLock();
browser = await launchGPU({ headless: true });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const problems = [];
page.on('console', (m) => {
  const t = m.text();
  if ((m.type() === 'error' || /WGSL|GPUValidationError|Invalid .*Pipeline|streaming timed out|\[streamer\]/i.test(t)) && !t.includes('powerPreference')) problems.push(t.slice(0, 600));
});
page.on('pageerror', (e) => problems.push(String(e.message || e)));
page.on('crash', () => bye(1, 'the page crashed'));
await page.goto(`${pathToFileURL(HTML).href}?hud=0${process.platform === 'win32' ? '' : '&readback=1'}`, { waitUntil: 'load', timeout: 90000 });
await assertGPU(page);
await page.evaluate(() => window.__ride.ready);
const presets = await page.evaluate(() => window.__ride.presets);
const surface = await page.evaluate((o) => window.__ride.film.begin(o), { width: W, height: H, scale: SCALE });
console.log(`[film] drawing at ${surface.drawing.join('x')}, delivering ${surface.picture.join('x')} at ${FPS} fps`);
if (surface.drawing[0] !== W * SCALE) throw new Error(`unexpected drawing size ${surface.drawing}`);

const takes = [], report = [];
const started = Date.now();
for (const segment of segments) {
  const preset = presets[segment.preset];
  if (!preset) throw new Error(`no preset called ${segment.preset}`);
  const timing = segment.passFrom !== undefined ? { at: 'pass', passOffset: segment.passFrom } : { at: segment.from };
  const options = { ...preset, ...(segment.options || {}), ...timing };
  const composed = await page.evaluate((o) => window.__ride.film.prepare(o), options);
  alive();
  if (segment.passFrom !== undefined) {
    // the engine must be exactly as far from the camera as the lead-in asks for
    const wanted = 13 - segment.passFrom * 18;
    if (!(Math.abs(composed.passGap - wanted) < 1.5)) throw new Error(`${segment.name}: the engine starts ${composed.passGap} m from the camera, wanted ${wanted} m`);
  }
  const count = Math.round(segment.seconds * FPS);
  const stillAt = Math.min(count - 1, Math.max(0, Math.round((segment.still ?? segment.seconds / 2) * FPS)));
  const video = path.join(WORK, `${segment.name}.video.mp4`);
  const encoder = startEncoder(video);
  const frames = [];
  let repeats = 0, previousHash = '', widest = 0;
  for (let i = 0; i < count; i++) {
    const shot = await page.evaluate((o) => window.__ride.film.next(o), { first: i === 0, still: i === stillAt });
    const png = Buffer.from(shot.png, 'base64');
    const hash = crypto.createHash('md5').update(png).digest('hex');
    if (hash === previousHash) repeats++;
    previousHash = hash;
    const r = shot.record;
    if (i) {
      const last = frames[i - 1];
      const moved = Math.hypot(r.camera[0] - last.camera[0], r.camera[1] - last.camera[1], r.camera[2] - last.camera[2]);
      widest = Math.max(widest, moved);
      // a take must be one continuous camera: no cut, no re-set, no jump down the line
      if (r.cuts !== last.cuts || r.shot !== last.shot || moved > 3) {
        throw new Error(`${segment.name}: the camera jumped inside the take at frame ${i} (moved ${moved.toFixed(1)} m, ${last.shot} -> ${r.shot})`);
      }
    }
    frames.push(r);
    await encoder.write(png);
    alive();
    if (shot.full) fs.writeFileSync(path.join(OUT, 'stills', `${segment.name}.png`), Buffer.from(shot.full, 'base64'));
    if (i % 90 === 89 || i === count - 1) {
      const rate = (takes.flat().length + i + 1) / ((Date.now() - started) / 1000);
      console.log(`[film] ${segment.name} ${i + 1}/${count}  (${rate.toFixed(1)} frames/s)`);
    }
  }
  await encoder.finish();
  takes.push(frames);
  report.push({ name: segment.name, frames: count, repeats, widestStepM: Math.round(widest * 100) / 100, shot: frames[0].shot, t: [frames[0].t, frames[count - 1].t], composed, video });
}
if (problems.length) throw new Error(`the page reported problems:\n${[...new Set(problems)].slice(0, 8).join('\n')}`);

console.log('[film] rendering the soundtrack');
const sound = await page.evaluate((o) => window.__ride.film.soundtrack(o.takes, { fps: o.fps, horns: o.horns }),
  { takes, fps: FPS, horns: segments.map((s) => s.horn ?? null) });
alive();
if (problems.length) throw new Error(`the page reported problems:\n${[...new Set(problems)].slice(0, 8).join('\n')}`);
const bytes = Buffer.concat(sound.chunks.map((c) => Buffer.from(c, 'base64')));
const samples = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
await page.evaluate(() => window.__ride.film.end());
await browser.close();
browser = null;
release();
clearInterval(beat);

// ---------------------------------------------------------------- level the sound: clearly audible, never clipped
const rate = sound.rate;
const rawWav = path.join(WORK, 'soundtrack.raw.wav');
writeWav(rawWav, samples, rate);
const whole = await loudness(rawWav);
if (!Number.isFinite(whole.lufs)) throw new Error('the soundtrack is silent');
const overall = TARGET_LUFS - whole.lufs;
const spans = [];
let cursor = 0;
for (const take of takes) {
  const length = Math.round((take.length / FPS) * rate);
  spans.push({ from: cursor, length });
  cursor += length;
}
// Quiet takes (a far-off viaduct) are lifted part of the way, so they stay audible but still sound distant.
for (const [i, span] of spans.entries()) {
  const own = await loudness(rawWav, span.from / rate, span.length / rate);
  const lift = Number.isFinite(own.lufs) ? Math.min(8, Math.max(-4, 0.55 * (TARGET_LUFS - (own.lufs + overall)))) : 0;
  span.rawLufs = own.lufs;
  span.gainDb = overall + lift;
}
const levelled = new Float32Array(samples.length);
const RAMP = Math.round(0.04 * rate);
for (const [i, span] of spans.entries()) {
  const gain = 10 ** (span.gainDb / 20);
  const before = i ? 10 ** (spans[i - 1].gainDb / 20) : gain;
  for (let k = 0; k < span.length && span.from + k < samples.length / 2; k++) {
    const g = k < RAMP ? before + (gain - before) * (k / RAMP) : gain;
    const at = (span.from + k) * 2;
    levelled[at] = samples[at] * g;
    levelled[at + 1] = samples[at + 1] * g;
  }
}
const levelledWav = path.join(WORK, 'soundtrack.levelled.wav');
writeWav(levelledWav, levelled, rate);
const finalWav = path.join(WORK, 'soundtrack.wav');
const total = spans.reduce((a, s) => a + s.length, 0) / rate;
// A look-ahead limiter at 4x the sample rate keeps true peaks under -1.5 dB; short fades open and close the film.
// If limiting leaves the mix short of the target, make the difference up ahead of the limiter and run it again.
let makeUp = 0;
for (let pass = 0; pass < 3; pass++) {
  await ffmpeg(['-i', levelledWav, '-af', `volume=${makeUp.toFixed(2)}dB,aresample=192000,alimiter=limit=0.82:attack=4:release=80:level=false:latency=true,aresample=${rate},afade=t=in:d=0.25,afade=t=out:st=${(total - 0.9).toFixed(3)}:d=0.9`,
    '-c:a', 'pcm_f32le', finalWav]);
  const reached = (await loudness(finalWav)).lufs;
  if (!(Math.abs(TARGET_LUFS - reached) > 0.5)) break;
  makeUp += TARGET_LUFS - reached;
}

// ---------------------------------------------------------------- the separate takes and the joined film
const cutList = [];
let frameAt = 0;
for (const [i, take] of report.entries()) {
  const start = spans[i].from / rate, length = take.frames / FPS;
  const clip = path.join(OUT, 'segments', `${take.name}.mp4`);
  await ffmpeg(['-i', take.video, '-ss', start.toFixed(6), '-t', length.toFixed(6), '-i', finalWav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
    '-af', `afade=t=in:d=0.015,afade=t=out:st=${(length - 0.015).toFixed(3)}:d=0.015`, '-c:a', 'aac', '-b:a', '256k', '-ar', String(rate), '-movflags', '+faststart', clip]);
  const stamp = (f) => { const s = f / FPS; return `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(3).padStart(6, '0')}`; };
  cutList.push(`${stamp(frameAt)} - ${stamp(frameAt + take.frames)}   frames ${frameAt}-${frameAt + take.frames - 1}   ${take.name}`);
  take.startFrame = frameAt;
  frameAt += take.frames;
}
// Dropping takes is cleanest from the separate clips: they join without re-encoding and keep their short audio fades.
const clipList = path.join(OUT, 'segments', 'clips.txt');
fs.writeFileSync(clipList, `${report.map((t) => `file '${t.name}.mp4'`).join('\n')}\n`);
fs.writeFileSync(path.join(OUT, 'segments', 'cut-list.txt'),
  `${NAME}.mp4: hard cuts between takes, and every take starts on a keyframe.\n\n${cutList.join('\n')}\n\n`
  + 'To leave takes out, delete their lines from clips.txt and run this inside this folder (nothing is re-encoded):\n'
  + '  ffmpeg -f concat -safe 0 -i clips.txt -c copy ../trimmed.mp4\n');
const concatList = path.join(WORK, 'takes.txt');
fs.writeFileSync(concatList, report.map((t) => `file '${t.video.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
const film = path.join(OUT, `${NAME}.mp4`);
await ffmpeg(['-f', 'concat', '-safe', '0', '-i', concatList, '-i', finalWav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
  '-c:a', 'aac', '-b:a', '256k', '-ar', String(rate), '-shortest', '-movflags', '+faststart', film]);

// ---------------------------------------------------------------- check what was written
const probe = JSON.parse((await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', film]).done).out);
const v = probe.streams.find((s) => s.codec_type === 'video'), a = probe.streams.find((s) => s.codec_type === 'audio');
const packets = (await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', film]).done).out
  .trim().split(/\r?\n/).map((l) => { const [t, f] = l.split(','); return { t: Number(t), key: f.startsWith('K') }; }).sort((x, y) => x.t - y.t);
const uneven = packets.filter((p, i) => i && Math.abs(p.t - packets[i - 1].t - 1 / FPS) > 0.0006).length;
const cutsWithoutKey = report.filter((t) => !packets[t.startFrame]?.key).map((t) => t.name);
const decoded = await ffmpeg(['-hwaccel', 'cuda', '-i', film, '-map', '0:v', '-f', 'null', '-']);
const decodedFrames = Number([...decoded.err.matchAll(/frame=\s*(\d+)/g)].pop()?.[1]);
const finalSound = await loudness(film);
// the rejoin instructions in the cut list, tried for real
const rejoined = path.join(WORK, 'rejoined.mp4');
await ffmpeg(['-f', 'concat', '-safe', '0', '-i', clipList, '-c', 'copy', rejoined]);
const rejoinedFrames = parseInt((await run('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', rejoined]).done).out, 10);
const takeSound = [];
for (const [i, take] of report.entries()) takeSound.push((await loudness(film, spans[i].from / rate, spans[i].length / rate)).lufs);
const summary = {
  file: film,
  video: { codec: v.codec_name, profile: v.profile, size: `${v.width}x${v.height}`, fps: v.avg_frame_rate, frames: Number(v.nb_frames), pixelFormat: v.pix_fmt,
    colour: `${v.color_space}/${v.color_primaries}/${v.color_transfer}`, mbps: Math.round(Number(probe.format.bit_rate) / 1e5) / 10 },
  audio: { codec: a?.codec_name, rate: a?.sample_rate, channels: a?.channels, lufs: finalSound.lufs, truePeakDb: finalSound.peak, rangeLU: finalSound.range },
  seconds: Number(probe.format.duration), expectedFrames: frameAt, decodedFrames, unevenFrameTimes: uneven, cutsWithoutKeyframe: cutsWithoutKey,
  takes: report.map((t, i) => ({ name: t.name, frames: t.frames, identicalFrames: t.repeats, widestCameraStepM: t.widestStepM, timeOfDay: t.t.map((x) => Math.round(x * 1000) / 1000),
    lufsInFilm: takeSound[i], rawLufs: spans[i].rawLufs, gainDb: Math.round(spans[i].gainDb * 10) / 10 })),
  soundEvents: sound.stats, rejoinedFrames, audioSeconds: Number(a?.duration), videoSeconds: Number(v.duration),
  renderMinutes: Math.round((Date.now() - started) / 6000) / 10,
};
fs.writeFileSync(path.join(WORK, 'report.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
const bad = [];
if (summary.video.codec !== 'h264' || summary.video.size !== `${W}x${H}` || summary.video.fps !== `${FPS}/1`) bad.push('wrong video format');
if (decodedFrames !== frameAt || summary.video.frames !== frameAt) bad.push('frame count differs');
if (uneven) bad.push(`${uneven} uneven frame times`);
if (cutsWithoutKey.length) bad.push(`cuts without a keyframe: ${cutsWithoutKey}`);
if (!a) bad.push('no audio');
if (report.some((t) => t.repeats > 2)) bad.push('repeated pictures inside a take');
if (!(Math.abs(summary.audio.lufs - TARGET_LUFS) <= 1)) bad.push(`loudness ${summary.audio.lufs} LUFS`);
if (!(summary.audio.truePeakDb <= -1)) bad.push(`true peak ${summary.audio.truePeakDb} dB`);
if (!(Math.abs(summary.audioSeconds - summary.videoSeconds) <= 0.045)) bad.push(`sound is ${summary.audioSeconds} s, picture ${summary.videoSeconds} s`);
if (summary.video.colour !== 'bt709/bt709/bt709') bad.push(`colour tags ${summary.video.colour}`);
if (rejoinedFrames !== frameAt) bad.push(`rejoining the clips gives ${rejoinedFrames} frames`);
console.log(bad.length ? `[film] FAILED CHECKS: ${bad.join('; ')}` : '[film] all checks passed');
await bye(bad.length ? 1 : 0);
