// Classic inline worker (module workers cannot start from file://).
import { createWorld } from './world.js';
import { buildChunk, buildWater, setFastRoad } from './chunk.js';

let world = null;

function transferables(value, out = []) {
  if (!value || typeof value !== 'object') return out;
  if (ArrayBuffer.isView(value)) { out.push(value.buffer); return out; }
  for (const key in value) transferables(value[key], out);
  return out;
}

self.onmessage = (event) => {
  const msg = event.data;
  if (msg.type === 'init') { if(msg.fast)setFastRoad(); world = createWorld(msg.seed); return; }
  try {
    const data = msg.type === 'chunk' ? buildChunk(world, msg.index) : buildWater(world, msg.index);
    self.postMessage({ id: msg.id, data }, [...new Set(transferables(data))]);
  } catch (error) {
    self.postMessage({ id: msg.id, error: `${error.message}\n${error.stack}` });
  }
};
