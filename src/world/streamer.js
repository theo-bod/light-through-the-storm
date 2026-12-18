// Keeps the world loaded around one or more focus points. Chunk-owned things (ground, planting) and
// segment-owned things (water, structures) are announced to subscribers, at most a little per frame.
import ChunkWorker from './chunk-worker.js?worker&inline';
import { CHUNK_LEN } from './config.js';

const BEHIND = 1100;
const AHEAD = 2500;
const SEG_BEHIND = 1300;
const SEG_AHEAD = 2700;
const KEEP_MARGIN = 220;

export function createStreamer(world, { workers = Math.max(2, Math.min(5, (navigator.hardwareConcurrency || 4) - 2)) } = {}) {
  const pool = [];
  const jobs = new Map();   // id -> { resolve, reject }
  const queue = [];         // { id, type, index, priority }
  let nextId = 1;

  for (let i = 0; i < workers; i++) {
    const worker = new ChunkWorker();
    const slot = { worker, busy: false };
    worker.onmessage = (event) => {
      slot.busy = false;
      const { id, data, error } = event.data;
      const job = jobs.get(id);
      jobs.delete(id);
      if (job) { if (error) job.reject(new Error(error)); else job.resolve(data); }
      pump();
    };
    worker.onerror = (event) => console.error('[streamer] worker error', event.message);
    worker.postMessage({ type: 'init', fast: (globalThis.jeepProfile==='phone'&&globalThis.jeepFast===true), seed: world.seed });
    pool.push(slot);
  }

  function pump() {
    for (const slot of pool) {
      if (slot.busy || !queue.length) continue;
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].priority < queue[best].priority) best = i;
      const [job] = queue.splice(best, 1);
      slot.busy = true;
      slot.worker.postMessage({ type: job.type, index: job.index, id: job.id });
    }
  }

  function request(type, index, priority) {
    const id = nextId++;
    const promise = new Promise((resolve, reject) => jobs.set(id, { resolve, reject }));
    queue.push({ id, type, index, priority });
    return { id, promise };
  }

  const chunkListeners = [];
  const segmentListeners = [];
  const chunks = new Map();    // index -> { state: 'queued'|'ready'|'live', data, job }
  const segments = new Map();  // segIndex -> { seg, state, water, job }
  let focus = [0];

  const chunkRange = (z, behind, ahead) => [Math.floor((z - behind) / CHUNK_LEN), Math.floor((z + ahead) / CHUNK_LEN)];

  function wantedChunks() {
    const wanted = new Map(); // index -> priority (metres from the focus, lower first)
    focus.forEach((z, fi) => {
      const [a, b] = chunkRange(z, BEHIND, AHEAD);
      for (let i = a; i <= b; i++) {
        const delta = (i + 0.5) * CHUNK_LEN - z;
        const priority = (delta >= 0 ? delta : -delta * 1.8) + fi * 150;
        if (!wanted.has(i) || wanted.get(i) > priority) wanted.set(i, priority);
      }
    });
    return wanted;
  }

  function wantedSegments() {
    const wanted = new Map();
    for (const z of focus) for (const s of world.layout.inRange(z - SEG_BEHIND, z + SEG_AHEAD)) wanted.set(s.index, s);
    return wanted;
  }

  function sync() {
    const wanted = wantedChunks();
    for (const [index, priority] of wanted) {
      let c = chunks.get(index);
      if (!c) {
        c = { state: 'queued', data: null };
        chunks.set(index, c);
        const job = request('chunk', index, priority);
        c.jobId = job.id;
        job.promise.then((data) => {
          if (chunks.get(index) !== c) return;
          c.data = data; c.state = 'ready';
        }, (error) => { console.error(`[streamer] chunk ${index}: ${error.message}`); chunks.delete(index); });
      } else if (c.state === 'queued') {
        const q = queue.find((j) => j.id === c.jobId);
        if (q) q.priority = priority;
      }
    }
    for (const [index, c] of chunks) {
      if (wanted.has(index)) continue;
      const z = (index + 0.5) * CHUNK_LEN;
      if (focus.some((f) => z > f - BEHIND - KEEP_MARGIN && z < f + AHEAD + KEEP_MARGIN)) continue;
      if (c.state === 'live') for (const l of chunkListeners) l.remove(index);
      if (c.state === 'queued') {
        const qi = queue.findIndex((j) => j.id === c.jobId);
        if (qi >= 0) { queue.splice(qi, 1); jobs.delete(c.jobId); }
      }
      chunks.delete(index);
    }

    const wantedSeg = wantedSegments();
    for (const [index, seg] of wantedSeg) {
      if (segments.has(index)) continue;
      const entry = { seg, state: 'ready', water: null };
      segments.set(index, entry);
      if (seg.type === 'lake' || seg.type === 'river' || seg.type === 'viaduct') {
        entry.state = 'queued';
        const priority = Math.min(...focus.map((z) => Math.abs(seg.zc - z))) * 0.5;
        const job = request('water', index, priority);
        entry.jobId = job.id;
        job.promise.then((water) => {
          if (segments.get(index) !== entry) return;
          entry.water = water; entry.state = 'ready';
        }, (error) => { console.error(`[streamer] water ${index}: ${error.message}`); entry.state = 'ready'; });
      }
    }
    for (const [index, entry] of segments) {
      if (wantedSeg.has(index)) continue;
      if (entry.state === 'live') for (const l of segmentListeners) l.remove(entry.seg);
      segments.delete(index);
    }
    pump();
  }

  /** Hand finished work to the renderer. `budget` limits uploads per frame to avoid hitches. */
  function apply(budget = 1) {
    let done = 0;
    const ready = [];
    for (const [index, c] of chunks) if (c.state === 'ready') ready.push([index, c]);
    if (ready.length) {
      ready.sort((a, b) => {
        const da = Math.min(...focus.map((z) => Math.abs((a[0] + 0.5) * CHUNK_LEN - z)));
        const db = Math.min(...focus.map((z) => Math.abs((b[0] + 0.5) * CHUNK_LEN - z)));
        return da - db;
      });
      for (const [index, c] of ready) {
        if (done >= budget) break;
        for (const l of chunkListeners) l.add(c.data);
        c.state = 'live'; c.data = null; done++;
      }
    }
    for (const entry of segments.values()) {
      if (done >= budget) break;
      if (entry.state !== 'ready') continue;
      for (const l of segmentListeners) l.add(entry.seg, entry.water);
      entry.state = 'live'; entry.water = null; done++;
    }
    return done;
  }

  /** True when everything within the given reach of z is on screen. */
  function isReady(z, behind = 500, ahead = 1300) {
    const [a, b] = chunkRange(z, behind, ahead);
    for (let i = a; i <= b; i++) if (chunks.get(i)?.state !== 'live') return false;
    for (const s of world.layout.inRange(z - behind, z + ahead)) if (segments.get(s.index)?.state !== 'live') return false;
    return true;
  }

  return {
    /** Subscribers: { add(data), remove(index) } */
    onChunk(listener) { chunkListeners.push(listener); },
    /** Subscribers: { add(seg, waterData), remove(seg) } */
    onSegment(listener) { segmentListeners.push(listener); },
    /** The first entry is the train; extra entries preload places the director is about to cut to. */
    setFocus(...zs) { focus = zs; sync(); },
    apply,
    isReady,
    get pending() { return queue.length + pool.filter((s) => s.busy).length; },
    dispose() { for (const slot of pool) slot.worker.terminate(); },
  };
}
