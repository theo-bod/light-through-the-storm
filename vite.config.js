// One self-contained index.html that runs from file:// (classic inline worker, no external requests).
// MODULES=train,water OUT_DIR=/tmp/x builds with every other feature module stubbed out, for isolated testing.
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const MODULES = ['train', 'structures', 'vegetation', 'water', 'effects', 'audio'];
const only = process.env.MODULES ? process.env.MODULES.split(',').map((s) => s.trim()) : null;
const stub = path.join(root, 'src/modules/stub.js');

const alias = Object.fromEntries(MODULES.map((name) => {
  const entry = path.join(root, `src/${name}/index.js`);
  const use = (!only || only.includes(name)) && fs.existsSync(entry) ? entry : stub;
  return [`@mod/${name}`, use];
}));

export default defineConfig({
  root: path.join(root, 'src'),
  base: './',
  resolve: { alias },
  plugins: [viteSingleFile()],
  worker: { format: 'iife' },
  logLevel: 'warn',
  build: {
    target: 'esnext',
    outDir: process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : path.join(root, 'dist'),
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 8000,
    modulePreload: false,
  },
});
