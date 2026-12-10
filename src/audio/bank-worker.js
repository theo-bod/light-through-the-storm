// Renders the sound bank off the main thread (a classic inline worker, so it also works from file://).
import { renderBank } from './bank.js';

self.onmessage = () => {
  const bank = renderBank();
  const buffers = new Set();
  const collect = (x) => {
    if (x instanceof Float32Array) buffers.add(x.buffer);
    else if (x && typeof x === 'object') Object.values(x).forEach(collect);
  };
  collect(bank);
  self.postMessage(bank, [...buffers]);
};
