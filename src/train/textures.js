// Every picture on the train is drawn here on a 2D canvas: lettering and plates, the tender crest,
// mahogany grain, marquetry, the saloon carpet, framed prints and the lace antimacassars.
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng.js';

const rand = mulberry32(4711);
const R = (a = 0, b = 1) => a + (b - a) * rand();

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(c, { repeat = false, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}

/** UV rectangle [u0, v0, u1, v1] of a pixel rectangle in a W x H canvas (v up). */
const uvRect = (W, H) => ([x, y, w, h]) => [x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H];

// ------------------------------------------------------------------ lettering, plates, crest
export const NAME_ROW_PX = 104;
export const COACH_NAMES = ['CELANDINE', 'ROSALIND', 'EVANGELINE', 'MARIGOLD', 'AURELIA'];

const DECAL = [2048, 1024];
const DECAL_PX = {
  letterboard: [0, 0, 1280, 96],
  name: [0, 112, 760, 96],
  crest: [1296, 0, 384, 384],
  locoPlate: [1696, 0, 256, 112],
  smokePlate: [1696, 128, 256, 80],
  nameplate: [800, 640, 768, 96],
  bufferNum: [800, 760, 256, 96],
  classOne: [1100, 760, 96, 128],
  gauge0: [800, 894, 128, 128],
  gauge1: [936, 894, 128, 128],
  gauge2: [1072, 894, 128, 128],
};

function goldFill(g, y0, y1) {
  const grad = g.createLinearGradient(0, y0, 0, y1);
  grad.addColorStop(0, '#fff0b8');
  grad.addColorStop(0.34, '#e8b64a');
  grad.addColorStop(0.58, '#a8731f');
  grad.addColorStop(0.8, '#e2ad45');
  grad.addColorStop(1, '#f7d98a');
  return grad;
}

function spaced(g, text, cx, cy, spacing, draw) {
  const widths = [...text].map((ch) => g.measureText(ch).width + spacing);
  let x = cx - (widths.reduce((a, b) => a + b, 0) - spacing) / 2;
  [...text].forEach((ch, k) => { draw(ch, x + (widths[k] - spacing) / 2, cy); x += widths[k]; });
}

/** Gilded signwriting: black blocked shadow, dark keyline, gold face with a bright top edge. */
function gilded(g, text, cx, cy, size, spacing, maxWidth) {
  g.save();
  g.font = `bold ${size}px Georgia, "Times New Roman", serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const total = [...text].reduce((a, ch) => a + g.measureText(ch).width + spacing, -spacing);
  const sx = Math.min(1, maxWidth / total);
  g.translate(cx, cy);
  g.scale(sx, 1);
  spaced(g, text, 0, 0, spacing, (ch, x) => {
    g.fillStyle = 'rgba(12,2,2,0.9)';
    for (let d = 5; d > 0; d--) g.fillText(ch, x + d, d);
    g.lineWidth = 3; g.strokeStyle = '#2a1204'; g.strokeText(ch, x, 0);
    g.fillStyle = goldFill(g, -size * 0.45, size * 0.45);
    g.fillText(ch, x, 0);
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,244,200,0.55)'; g.strokeText(ch, x - 0.6, -0.8);
  });
  g.restore();
}

function arcText(g, text, cx, cy, radius, mid, span, size, flip = false) {
  g.save();
  g.font = `bold ${size}px Georgia, serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const chars = [...text];
  const widths = chars.map((c) => g.measureText(c).width + 2);
  const total = widths.reduce((a, b) => a + b, 0);
  let acc = 0;
  chars.forEach((ch, k) => {
    const f = (acc + widths[k] / 2) / total - 0.5;
    acc += widths[k];
    const a = mid + (flip ? -f : f) * span;
    g.save();
    g.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    g.rotate(a + (flip ? -Math.PI / 2 : Math.PI / 2));
    g.fillStyle = '#f6d680';
    g.fillText(ch, 0, 0);
    g.restore();
  });
  g.restore();
}

function drawCrest(g, x, y, s) {
  const k = s / 384;
  g.save();
  g.translate(x, y);
  g.scale(k, k);
  const cx = 192, cy = 200;
  // laurel sprays
  for (const side of [-1, 1]) {
    for (let i = 0; i < 17; i++) {
      const a = Math.PI / 2 + side * (0.3 + i * 0.145);
      const px = cx + Math.cos(a) * 172, py = cy + Math.sin(a) * 160;
      g.save();
      g.translate(px, py);
      g.rotate(a + (side > 0 ? 0.55 : Math.PI - 0.55));
      g.fillStyle = i % 2 ? '#c8993a' : '#e5bc5c';
      g.beginPath(); g.ellipse(0, -7, 15, 5.5, -0.35 * side, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(0, 7, 13, 5, 0.35 * side, 0, Math.PI * 2); g.fill();
      g.restore();
    }
  }
  // garter
  g.beginPath(); g.arc(cx, cy, 140, 0, Math.PI * 2); g.fillStyle = goldFill(g, 60, 340); g.fill();
  g.beginPath(); g.arc(cx, cy, 134, 0, Math.PI * 2); g.fillStyle = '#4a0b10'; g.fill();
  g.beginPath(); g.arc(cx, cy, 97, 0, Math.PI * 2); g.fillStyle = goldFill(g, 100, 300); g.fill();
  arcText(g, 'THE GOLDEN LINE', cx, cy, 116, -Math.PI / 2, 3.5, 27);
  arcText(g, 'RAILWAY', cx, cy, 116, Math.PI / 2, 1.7, 27, true);
  for (const a of [0, Math.PI]) { g.beginPath(); g.arc(cx + Math.cos(a) * 116, cy + Math.sin(a) * 116, 6, 0, Math.PI * 2); g.fillStyle = '#f6d680'; g.fill(); }
  // roundel: sun going down between hills over the converging rails
  g.save();
  g.beginPath(); g.arc(cx, cy, 90, 0, Math.PI * 2); g.clip();
  const sky = g.createLinearGradient(0, cy - 90, 0, cy + 20);
  sky.addColorStop(0, '#1d2c55'); sky.addColorStop(0.6, '#a2463a'); sky.addColorStop(1, '#f2a347');
  g.fillStyle = sky; g.fillRect(cx - 95, cy - 95, 190, 120);
  g.strokeStyle = 'rgba(255,215,120,0.75)'; g.lineWidth = 4;
  for (let i = 0; i <= 12; i++) {
    const a = Math.PI + (i / 12) * Math.PI;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * 36, cy + 8 + Math.sin(a) * 36); g.lineTo(cx + Math.cos(a) * 100, cy + 8 + Math.sin(a) * 100); g.stroke();
  }
  g.beginPath(); g.arc(cx, cy + 10, 30, 0, Math.PI * 2); g.fillStyle = '#ffd86e'; g.fill();
  g.fillStyle = '#2e4a2a';
  g.beginPath(); g.moveTo(cx - 95, cy + 8); g.quadraticCurveTo(cx - 50, cy - 26, cx - 6, cy + 16); g.lineTo(cx + 95, cy + 40); g.lineTo(cx + 95, cy + 95); g.lineTo(cx - 95, cy + 95); g.fill();
  g.fillStyle = '#3f5c2c';
  g.beginPath(); g.moveTo(cx + 95, cy + 2); g.quadraticCurveTo(cx + 44, cy - 20, cx + 4, cy + 18); g.lineTo(cx - 40, cy + 95); g.lineTo(cx + 95, cy + 95); g.fill();
  g.strokeStyle = '#f2cd72'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(cx - 3, cy + 18); g.lineTo(cx - 40, cy + 92); g.moveTo(cx + 3, cy + 18); g.lineTo(cx + 40, cy + 92); g.stroke();
  g.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const t = (i + 1) / 7.5, yy = cy + 18 + 74 * t * t;
    const w = 5 + 40 * t * t;
    g.beginPath(); g.moveTo(cx - w, yy); g.lineTo(cx + w, yy); g.stroke();
  }
  g.restore();
  g.lineWidth = 4; g.strokeStyle = '#5a3a0a'; g.beginPath(); g.arc(cx, cy, 91, 0, Math.PI * 2); g.stroke();
  // coronet
  g.fillStyle = goldFill(g, 6, 70);
  g.beginPath();
  g.moveTo(140, 66); g.lineTo(132, 22); g.lineTo(162, 44); g.lineTo(192, 8); g.lineTo(222, 44); g.lineTo(252, 22); g.lineTo(244, 66); g.closePath(); g.fill();
  for (const [px, py] of [[132, 20], [192, 8], [252, 20]]) { g.beginPath(); g.arc(px, py + 2, 7, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#7c1018'; g.fillRect(142, 52, 100, 8);
  // scroll
  g.fillStyle = '#efe2bd';
  g.beginPath(); g.moveTo(62, 336); g.quadraticCurveTo(192, 386, 322, 336); g.lineTo(334, 358); g.quadraticCurveTo(192, 414, 50, 358); g.closePath(); g.fill();
  g.fillStyle = '#4a0b10'; g.font = 'bold 20px Georgia, serif'; g.textAlign = 'center';
  arcTextDark(g, 'EVER WESTWARD', 192, 262, 112);
  g.restore();
}

function arcTextDark(g, text, cx, cy, radius) {
  const chars = [...text];
  g.save();
  g.font = 'bold 19px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const total = chars.reduce((a, c) => a + g.measureText(c).width + 1.5, 0);
  const span = total / radius;
  let acc = 0;
  chars.forEach((ch) => {
    const w = g.measureText(ch).width + 1.5;
    const a = Math.PI / 2 - ((acc + w / 2) / total - 0.5) * span;
    acc += w;
    g.save();
    g.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
    g.rotate(a - Math.PI / 2);
    g.fillStyle = '#4a0b10';
    g.fillText(ch, 0, 0);
    g.restore();
  });
  g.restore();
}

function plate(g, [x, y, w, h], text, ground, size, spacing = 4) {
  g.save();
  const r = Math.min(18, h * 0.25);
  g.beginPath(); g.roundRect(x + 2, y + 2, w - 4, h - 4, r); g.fillStyle = goldFill(g, y, y + h); g.fill();
  g.beginPath(); g.roundRect(x + 9, y + 9, w - 18, h - 18, r * 0.6); g.fillStyle = ground; g.fill();
  g.font = `bold ${size}px Georgia, serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  spaced(g, text, x + w / 2, y + h / 2 + 2, spacing, (ch, cx, cy) => {
    g.fillStyle = 'rgba(0,0,0,0.65)'; g.fillText(ch, cx + 3, cy + 3);
    g.fillStyle = goldFill(g, y + 14, y + h - 14); g.fillText(ch, cx, cy);
  });
  for (const [bx, by] of [[x + 20, y + h / 2], [x + w - 20, y + h / 2]]) {
    if (w < 300) continue;
    g.beginPath(); g.arc(bx, by, 4, 0, Math.PI * 2); g.fillStyle = '#e8c36a'; g.fill();
  }
  g.restore();
}

function gauge(g, [x, y, w], needle) {
  const r = w / 2;
  g.save();
  g.translate(x + r, y + r);
  g.beginPath(); g.arc(0, 0, r - 2, 0, Math.PI * 2); g.fillStyle = '#d6a748'; g.fill();
  g.beginPath(); g.arc(0, 0, r - 12, 0, Math.PI * 2); g.fillStyle = '#ece3c8'; g.fill();
  g.strokeStyle = '#201810';
  for (let i = 0; i <= 24; i++) {
    const a = 0.75 * Math.PI + (i / 24) * 1.5 * Math.PI;
    g.lineWidth = i % 4 ? 1.5 : 3.5;
    g.beginPath(); g.moveTo(Math.cos(a) * (r - 18), Math.sin(a) * (r - 18)); g.lineTo(Math.cos(a) * (r - (i % 4 ? 25 : 30)), Math.sin(a) * (r - (i % 4 ? 25 : 30))); g.stroke();
  }
  const a = 0.75 * Math.PI + needle * 1.5 * Math.PI;
  g.lineWidth = 4; g.strokeStyle = '#8c1410';
  g.beginPath(); g.moveTo(-Math.cos(a) * 9, -Math.sin(a) * 9); g.lineTo(Math.cos(a) * (r - 24), Math.sin(a) * (r - 24)); g.stroke();
  g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fillStyle = '#2a1c08'; g.fill();
  g.restore();
}

function decalAtlas() {
  const [c, g] = canvas(...DECAL);
  const [lx, ly, lw, lh] = DECAL_PX.letterboard;
  gilded(g, 'THE  GOLDEN  LINE', lx + lw / 2, ly + lh / 2, 68, 16, lw - 30);
  COACH_NAMES.forEach((name, k) => {
    const [x, y, w, h] = DECAL_PX.name;
    const cy = y + k * NAME_ROW_PX + h / 2;
    gilded(g, name, x + w / 2, cy, 70, 14, w - 200);
    // scrollwork either side of the name
    g.save();
    g.strokeStyle = '#dcab46'; g.lineWidth = 4; g.lineCap = 'round';
    for (const s of [-1, 1]) {
      const ex = x + w / 2 + s * 292;
      g.beginPath(); g.moveTo(ex, cy); g.bezierCurveTo(ex + s * 30, cy - 34, ex + s * 74, cy - 8, ex + s * 52, cy + 6);
      g.bezierCurveTo(ex + s * 38, cy + 14, ex + s * 30, cy - 4, ex + s * 44, cy - 6); g.stroke();
      g.beginPath(); g.moveTo(ex, cy + 4); g.bezierCurveTo(ex + s * 26, cy + 30, ex + s * 62, cy + 24, ex + s * 84, cy + 12); g.stroke();
      g.beginPath(); g.arc(ex - s * 10, cy + 1, 5, 0, Math.PI * 2); g.fillStyle = '#e9bd58'; g.fill();
    }
    g.restore();
  });
  drawCrest(g, DECAL_PX.crest[0], DECAL_PX.crest[1], DECAL_PX.crest[2]);
  plate(g, DECAL_PX.locoPlate, '1927', '#140c0a', 70, 6);
  plate(g, DECAL_PX.smokePlate, '1927', '#101010', 54, 6);
  plate(g, DECAL_PX.nameplate, 'THORNCOMBE', '#4c0a0c', 62, 10);
  {
    const [x, y, w, h] = DECAL_PX.bufferNum;
    gilded(g, '1927', x + w / 2, y + h / 2, 72, 6, w - 20);
    const [ox, oy, ow, oh] = DECAL_PX.classOne;
    gilded(g, '1', ox + ow / 2, oy + oh / 2, 116, 0, ow - 6);
  }
  gauge(g, DECAL_PX.gauge0, 0.72);
  gauge(g, DECAL_PX.gauge1, 0.43);
  gauge(g, DECAL_PX.gauge2, 0.6);
  const texture = toTexture(c);
  const rects = Object.fromEntries(Object.entries(DECAL_PX).map(([k, v]) => [k, uvRect(...DECAL)(v)]));
  return { texture, rects, nameRowV: NAME_ROW_PX / DECAL[1] };
}

// ------------------------------------------------------------------ mahogany
function grain(g, x0, y0, w, h, { base = '#4d160c', dark = '#1f0603', light = '#7c2c14', along = 'x', lines = 520, figure = 0.55 } = {}) {
  g.save();
  g.beginPath(); g.rect(x0, y0, w, h); g.clip();
  g.fillStyle = base; g.fillRect(x0, y0, w, h);
  const L = along === 'x' ? w : h, S = along === 'x' ? h : w;
  g.translate(x0, y0);
  if (along === 'y') { g.translate(w, 0); g.rotate(Math.PI / 2); }
  // broad ribbon figure: alternating warm and dark bands that waver
  for (let i = 0; i < 46; i++) {
    const y = R(0, S), th = R(S * 0.012, S * 0.075), k = 1 + Math.floor(R(0, 3)), ph = R(0, 6.28), amp = R(2, S * 0.025);
    g.globalAlpha = R(0.08, 0.3) * figure * 1.5;
    g.strokeStyle = rand() < 0.5 ? light : dark;
    g.lineWidth = th;
    for (const off of [-S, 0, S]) {
      g.beginPath();
      for (let x = 0; x <= L; x += 12) {
        const yy = y + off + Math.sin((x / L) * Math.PI * 2 * k + ph) * amp;
        if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
      }
      g.stroke();
    }
  }
  for (let i = 0; i < lines; i++) {
    const y = R(0, S), k = 1 + Math.floor(R(0, 4)), ph = R(0, 6.28), amp = R(0.5, S * 0.012);
    g.globalAlpha = R(0.1, 0.42);
    g.strokeStyle = rand() < 0.62 ? dark : light;
    g.lineWidth = R(0.5, 2.2);
    g.beginPath();
    for (let x = 0; x <= L; x += 10) {
      const yy = y + Math.sin((x / L) * Math.PI * 2 * k + ph) * amp + Math.sin((x / L) * Math.PI * 2 * 9 + ph * 3) * 0.7;
      if (x === 0) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }
  // pores
  g.fillStyle = dark;
  for (let i = 0; i < (L * S) / 190; i++) {
    g.globalAlpha = R(0.15, 0.55);
    g.fillRect(R(0, L), R(0, S), R(1.5, 5), 1);
  }
  // shimmering cross figure ("fiddleback")
  for (let i = 0; i < 150; i++) {
    const x = (i / 150) * L + R(-3, 3);
    g.globalAlpha = R(0.0, 0.11) * figure;
    g.strokeStyle = i % 2 ? '#c4602c' : '#120302';
    g.lineWidth = R(2, 7);
    g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + R(-9, 9), S * 0.33, x + R(-9, 9), S * 0.66, x, S); g.stroke();
  }
  g.restore();
}

// ------------------------------------------------------------------ marquetry
const INLAY = [1024, 1024];
const INLAY_PX = {
  pillar: [0, 0, 256, 768],
  wide: [256, 0, 768, 256],
  oval: [256, 256, 384, 384],
  arch: [640, 256, 384, 768],
  table: [256, 640, 384, 384],
  band: [0, 768, 256, 256],
};
const SATIN = '#c4904a', BOX = '#dcb271', ROSE = '#6a2412', EBONY = '#160904', OLIVE = '#7d5a28';

function stringing(g, x, y, w, h, inset, r = 0) {
  g.lineWidth = 7; g.strokeStyle = EBONY; g.beginPath(); g.roundRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset, r); g.stroke();
  g.lineWidth = 3.4; g.strokeStyle = BOX; g.beginPath(); g.roundRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset, r); g.stroke();
}

/** Crossbanded border: short staves of veneer laid across the run. */
function crossband(g, x, y, w, h, t) {
  const stave = (sx, sy, sw, sh, vertical) => {
    grain(g, sx, sy, sw, sh, { base: '#6b2510', dark: '#2a0a03', light: '#9a4520', along: vertical ? 'y' : 'x', lines: 5, figure: 0.3 });
  };
  for (let px = x; px < x + w; px += 14) { stave(px, y, Math.min(14, x + w - px), t, true); stave(px, y + h - t, Math.min(14, x + w - px), t, true); }
  for (let py = y + t; py < y + h - t; py += 14) { stave(x, py, t, Math.min(14, y + h - t - py), false); stave(x + w - t, py, t, Math.min(14, y + h - t - py), false); }
}

function leaf(g, x, y, a, len, wid, fill) {
  g.save(); g.translate(x, y); g.rotate(a);
  g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(len * 0.45, -wid, len, 0); g.quadraticCurveTo(len * 0.45, wid, 0, 0);
  g.fillStyle = fill; g.fill();
  g.strokeStyle = 'rgba(30,12,3,0.75)'; g.lineWidth = 1.2; g.stroke();
  g.beginPath(); g.moveTo(1, 0); g.lineTo(len * 0.85, 0); g.stroke();
  g.restore();
}

function flower(g, x, y, r, petals, fill, heart) {
  for (let i = 0; i < petals; i++) leaf(g, x, y, (i / petals) * Math.PI * 2 + R(-0.1, 0.1), r, r * 0.42, fill);
  g.beginPath(); g.arc(x, y, r * 0.26, 0, Math.PI * 2); g.fillStyle = heart; g.fill();
}

function vine(g, x0, y0, cx, cy, x1, y1, leaves, size) {
  g.strokeStyle = SATIN; g.lineWidth = 3;
  g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke();
  for (let i = 1; i <= leaves; i++) {
    const t = i / (leaves + 0.4), u = 1 - t;
    const x = u * u * x0 + 2 * u * t * cx + t * t * x1, y = u * u * y0 + 2 * u * t * cy + t * t * y1;
    const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx), dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy);
    const a = Math.atan2(dy, dx) + (i % 2 ? 0.85 : -0.85);
    leaf(g, x, y, a, size * R(0.8, 1.15), size * 0.34, i % 3 ? SATIN : OLIVE);
  }
}

function shellFan(g, x, y, r, a0, a1, ribs = 9) {
  for (let i = 0; i < ribs; i++) {
    const s = a0 + ((a1 - a0) * i) / ribs, e = a0 + ((a1 - a0) * (i + 1)) / ribs;
    const grad = g.createRadialGradient(x, y, r * 0.1, x, y, r);
    grad.addColorStop(0, EBONY); grad.addColorStop(0.35, i % 2 ? ROSE : OLIVE); grad.addColorStop(1, i % 2 ? BOX : SATIN);
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, r * (1 - 0.0), s, e); g.closePath(); g.fillStyle = grad; g.fill();
    g.lineWidth = 1.4; g.strokeStyle = EBONY; g.stroke();
  }
  g.beginPath(); g.arc(x, y, r * 0.2, a0, a1); g.lineTo(x, y); g.fillStyle = BOX; g.fill();
}

function urn(g, cx, y, s) {
  g.fillStyle = SATIN; g.strokeStyle = EBONY; g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(cx - 14 * s, y); g.lineTo(cx + 14 * s, y); g.lineTo(cx + 7 * s, y - 14 * s);
  g.bezierCurveTo(cx + 40 * s, y - 26 * s, cx + 46 * s, y - 62 * s, cx + 26 * s, y - 74 * s);
  g.lineTo(cx - 26 * s, y - 74 * s);
  g.bezierCurveTo(cx - 46 * s, y - 62 * s, cx - 40 * s, y - 26 * s, cx - 7 * s, y - 14 * s);
  g.closePath(); g.fill(); g.stroke();
  g.fillStyle = BOX; g.fillRect(cx - 31 * s, y - 82 * s, 62 * s, 8 * s); g.strokeRect(cx - 31 * s, y - 82 * s, 62 * s, 8 * s);
  g.strokeStyle = ROSE; g.lineWidth = 3 * s;
  for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(cx + i * 7 * s, y - 20 * s); g.quadraticCurveTo(cx + i * 13 * s, y - 45 * s, cx + i * 8 * s, y - 70 * s); g.stroke(); }
  for (const d of [-1, 1]) {
    g.strokeStyle = SATIN; g.lineWidth = 4 * s;
    g.beginPath(); g.moveTo(cx + d * 28 * s, y - 72 * s); g.bezierCurveTo(cx + d * 66 * s, y - 92 * s, cx + d * 64 * s, y - 44 * s, cx + d * 39 * s, y - 48 * s); g.stroke();
  }
}

function inlayAtlas() {
  const [c, g] = canvas(...INLAY);
  grain(g, 0, 0, 1024, 1024, { along: 'y', lines: 900 });

  { // tall pillar panel: urn of flowers with rising scrolls
    const [x, y, w, h] = INLAY_PX.pillar;
    grain(g, x, y, w, h, { along: 'y', base: '#451308', lines: 160 });
    crossband(g, x, y, w, h, 22);
    stringing(g, x, y, w, h, 24);
    stringing(g, x, y, w, h, 44, 26);
    const cx = x + w / 2;
    urn(g, cx, y + 600, 1.25);
    vine(g, cx, y + 497, cx - 8, y + 330, cx, y + 150, 11, 40);
    vine(g, cx - 6, y + 497, cx - 106, y + 440, cx - 50, y + 290, 7, 34);
    vine(g, cx + 6, y + 497, cx + 106, y + 440, cx + 50, y + 290, 7, 34);
    vine(g, cx - 4, y + 420, cx - 96, y + 320, cx - 26, y + 205, 5, 28);
    vine(g, cx + 4, y + 420, cx + 96, y + 320, cx + 26, y + 205, 5, 28);
    flower(g, cx, y + 140, 40, 9, BOX, ROSE);
    flower(g, cx - 52, y + 280, 27, 8, SATIN, EBONY);
    flower(g, cx + 52, y + 280, 27, 8, SATIN, EBONY);
    flower(g, cx - 22, y + 202, 18, 7, BOX, ROSE);
    flower(g, cx + 22, y + 202, 18, 7, BOX, ROSE);
    shellFan(g, cx, y + 704, 44, Math.PI, Math.PI * 2, 11);
    shellFan(g, cx, y + 62, 36, 0, Math.PI, 9);
    vine(g, cx, y + 650, cx - 80, y + 660, cx - 62, y + 590, 4, 20);
    vine(g, cx, y + 650, cx + 80, y + 660, cx + 62, y + 590, 4, 20);
  }
  { // wide panel under the windows: quarter fans and a shell oval
    const [x, y, w, h] = INLAY_PX.wide;
    grain(g, x, y, w, h, { along: 'x', base: '#4a150a', lines: 260 });
    crossband(g, x, y, w, h, 20);
    stringing(g, x, y, w, h, 22);
    stringing(g, x, y, w, h, 40, 6);
    shellFan(g, x + 42, y + 42, 50, 0, Math.PI / 2, 6);
    shellFan(g, x + w - 42, y + 42, 50, Math.PI / 2, Math.PI, 6);
    shellFan(g, x + 42, y + h - 42, 50, -Math.PI / 2, 0, 6);
    shellFan(g, x + w - 42, y + h - 42, 50, Math.PI, Math.PI * 1.5, 6);
    const cx = x + w / 2, cy = y + h / 2;
    g.beginPath(); g.ellipse(cx, cy, 96, 68, 0, 0, Math.PI * 2); g.fillStyle = '#2c0c05'; g.fill(); g.lineWidth = 5; g.strokeStyle = BOX; g.stroke();
    g.save(); g.translate(cx, cy); g.scale(1.4, 1); shellFan(g, 0, 0, 54, 0, Math.PI * 2, 24); g.restore();
    for (const d of [-1, 1]) {
      vine(g, cx + d * 100, cy, cx + d * 190, cy - 76, cx + d * 288, cy - 6, 9, 30);
      vine(g, cx + d * 100, cy + 4, cx + d * 180, cy + 74, cx + d * 262, cy + 22, 7, 24);
      flower(g, cx + d * 296, cy - 4, 20, 8, BOX, ROSE);
    }
  }
  { // oval medallion
    const [x, y, w, h] = INLAY_PX.oval;
    grain(g, x, y, w, h, { along: 'y', base: '#4a150a', lines: 160 });
    const cx = x + w / 2, cy = y + h / 2;
    g.beginPath(); g.ellipse(cx, cy, 150, 178, 0, 0, Math.PI * 2); g.lineWidth = 16; g.strokeStyle = EBONY; g.stroke(); g.lineWidth = 7; g.strokeStyle = SATIN; g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      vine(g, cx, cy, cx + Math.cos(a + 0.5) * 70, cy + Math.sin(a + 0.5) * 80, cx + Math.cos(a) * 118, cy + Math.sin(a) * 142, 4, 28);
    }
    flower(g, cx, cy, 52, 12, BOX, ROSE);
  }
  { // end wall: arched panel, a sunburst over wooded hills
    const [x, y, w, h] = INLAY_PX.arch;
    grain(g, x, y, w, h, { along: 'y', base: '#431207', lines: 220 });
    crossband(g, x, y, w, h, 20);
    stringing(g, x, y, w, h, 22);
    const cx = x + w / 2;
    g.save();
    g.beginPath(); g.moveTo(x + 60, y + 520); g.lineTo(x + 60, y + 220); g.arc(cx, y + 220, w / 2 - 60, Math.PI, 0); g.lineTo(x + w - 60, y + 520); g.closePath(); g.clip();
    const sky = g.createLinearGradient(0, y + 80, 0, y + 440);
    sky.addColorStop(0, '#7a3214'); sky.addColorStop(1, '#d29a4e');
    g.fillStyle = sky; g.fillRect(x, y, w, 540);
    for (let i = 0; i < 25; i++) {
      g.beginPath(); g.moveTo(cx, y + 360);
      const a = Math.PI + (i / 25) * Math.PI;
      g.lineTo(cx + Math.cos(a) * 400, y + 360 + Math.sin(a) * 400);
      g.lineTo(cx + Math.cos(a + 0.06) * 400, y + 360 + Math.sin(a + 0.06) * 400);
      g.fillStyle = 'rgba(232,192,120,0.55)'; g.fill();
    }
    g.beginPath(); g.arc(cx, y + 362, 44, 0, Math.PI * 2); g.fillStyle = BOX; g.fill();
    const hill = (base, amp, fill, ph) => {
      g.beginPath(); g.moveTo(x, y + 540);
      for (let px = 0; px <= w; px += 8) g.lineTo(x + px, y + base + Math.sin(px * 0.021 + ph) * amp + Math.sin(px * 0.056 + ph * 2) * amp * 0.35);
      g.lineTo(x + w, y + 540); g.fillStyle = fill; g.fill();
    };
    hill(372, 26, OLIVE, 1.2); hill(416, 22, ROSE, 3.6); hill(458, 18, '#3a1608', 5.2);
    for (let i = 0; i < 36; i++) {
      const px = R(x + 60, x + w - 60), py = R(y + 430, y + 505), s = R(6, 16);
      g.beginPath(); g.moveTo(px, py - s * 2); g.lineTo(px + s * 0.55, py); g.lineTo(px - s * 0.55, py); g.fillStyle = EBONY; g.fill();
    }
    g.restore();
    g.lineWidth = 12; g.strokeStyle = EBONY;
    g.beginPath(); g.moveTo(x + 60, y + 520); g.lineTo(x + 60, y + 220); g.arc(cx, y + 220, w / 2 - 60, Math.PI, 0); g.lineTo(x + w - 60, y + 520); g.closePath(); g.stroke();
    g.lineWidth = 5; g.strokeStyle = BOX; g.stroke();
    vine(g, cx, y + 650, cx - 100, y + 700, cx - 130, y + 590, 8, 30);
    vine(g, cx, y + 650, cx + 100, y + 700, cx + 130, y + 590, 8, 30);
    flower(g, cx, y + 648, 34, 10, BOX, ROSE);
  }
  { // polished table top: quartered veneer, banding and a corner-fanned centre
    const [x, y, w, h] = INLAY_PX.table;
    grain(g, x, y, w, h, { along: 'x', base: '#52180b', light: '#8c3418', lines: 220, figure: 0.9 });
    crossband(g, x, y, w, h, 26);
    stringing(g, x, y, w, h, 28);
    for (const [px, py, a] of [[48, 48, 0], [w - 48, 48, 1], [w - 48, h - 48, 2], [48, h - 48, 3]]) shellFan(g, x + px, y + py, 36, a * Math.PI / 2, (a + 1) * Math.PI / 2, 5);
    g.save(); g.translate(x + w / 2, y + h / 2); g.scale(1.25, 0.85); shellFan(g, 0, 0, 52, 0, Math.PI * 2, 22); g.restore();
  }
  {
    const [x, y, w, h] = INLAY_PX.band;
    grain(g, x, y, w, h, { along: 'x', base: '#45140a', lines: 90 });
    crossband(g, x, y, w, h, 20);
    stringing(g, x, y, w, h, 22);
  }
  const rects = Object.fromEntries(Object.entries(INLAY_PX).map(([k, v]) => [k, uvRect(...INLAY)([v[0] + 1, v[1] + 1, v[2] - 2, v[3] - 2])]));
  return { texture: toTexture(c), rects };
}

function woodTexture() {
  const [c, g] = canvas(1024, 1024);
  grain(g, 0, 0, 1024, 1024, { along: 'x', lines: 760, figure: 0.65 });
  return toTexture(c, { repeat: true });
}

// ------------------------------------------------------------------ carpet (tiles seamlessly, 0.64 m square)
function carpetTexture() {
  const S = 512;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#3c070b'; g.fillRect(0, 0, S, S);
  const wrapDraw = (fn) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.save(); g.translate(ox, oy); fn(); g.restore(); } };
  wrapDraw(() => {
    // ogee lattice
    g.strokeStyle = '#97702c'; g.lineWidth = 9;
    for (const dx of [0, S / 2]) {
      g.beginPath(); g.moveTo(dx, 0);
      g.bezierCurveTo(dx + S * 0.34, S * 0.16, dx + S * 0.34, S * 0.34, dx, S * 0.5);
      g.bezierCurveTo(dx - S * 0.34, S * 0.66, dx - S * 0.34, S * 0.84, dx, S);
      g.stroke();
    }
    g.strokeStyle = '#16281c'; g.lineWidth = 3;
    for (const dx of [14, S / 2 + 14]) {
      g.beginPath(); g.moveTo(dx, 0);
      g.bezierCurveTo(dx + S * 0.34, S * 0.16, dx + S * 0.34, S * 0.34, dx, S * 0.5);
      g.bezierCurveTo(dx - S * 0.34, S * 0.66, dx - S * 0.34, S * 0.84, dx, S);
      g.stroke();
    }
    for (const [px, py] of [[S * 0.25, S * 0.25], [S * 0.75, S * 0.75], [S * 0.75, S * 0.25], [S * 0.25, S * 0.75]]) {
      const big = (px < S / 2) === (py < S / 2);
      const r = big ? 54 : 34;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        leaf(g, px + Math.cos(a) * r * 0.35, py + Math.sin(a) * r * 0.35, a, r, r * 0.3, big ? '#8d231d' : '#3d5434');
      }
      flower(g, px, py, r * 0.72, big ? 12 : 6, big ? '#b68a38' : '#a8512a', '#2a0405');
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        leaf(g, px + Math.cos(a) * r, py + Math.sin(a) * r, a, 38, 12, '#2f472a');
      }
    }
    for (const [px, py] of [[0, S * 0.25], [S / 2, S * 0.75], [0, S * 0.75], [S / 2, S * 0.25]]) {
      flower(g, px, py, 20, 5, '#c29a4a', '#53100d');
    }
  });
  // woven pile
  const img = g.getImageData(0, 0, S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const k = (y * S + x) * 4;
      const n = 0.78 + rand() * 0.4 + ((x % 3 === 0) ? -0.07 : 0) + ((y % 3 === 0) ? -0.07 : 0);
      img.data[k] *= n; img.data[k + 1] *= n; img.data[k + 2] *= n;
    }
  }
  g.putImageData(img, 0, 0);
  return toTexture(c, { repeat: true });
}

// ------------------------------------------------------------------ prints, clock, menu, etched glass, lace
const ART = [1024, 1024];
const ART_PX = {
  paintingA: [0, 0, 448, 320],
  paintingB: [448, 0, 448, 320],
  clock: [0, 320, 256, 256],
  menu: [256, 320, 192, 256],
  notice: [448, 336, 384, 96],
  etched: [640, 448, 256, 512],
  lace: [0, 592, 384, 400],
  white: [940, 20, 40, 40],
};

function painting(g, [x, y, w, h], dusk) {
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  const sky = g.createLinearGradient(0, y, 0, y + h * 0.62);
  sky.addColorStop(0, dusk ? '#49567c' : '#7899b4'); sky.addColorStop(1, dusk ? '#e29a62' : '#e9d9ab');
  g.fillStyle = sky; g.fillRect(x, y, w, h);
  for (let i = 0; i < 60; i++) {
    g.globalAlpha = R(0.05, 0.2); g.fillStyle = '#fff3d8';
    g.beginPath(); g.ellipse(x + R(0, w), y + R(10, h * 0.35), R(18, 70), R(5, 16), 0, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1;
  const ridge = (base, amp, fill, f) => {
    g.beginPath(); g.moveTo(x, y + h);
    for (let px = 0; px <= w; px += 6) g.lineTo(x + px, y + h * base + Math.sin(px * f) * amp + Math.sin(px * f * 2.7 + 2) * amp * 0.4);
    g.lineTo(x + w, y + h); g.fillStyle = fill; g.fill();
  };
  ridge(0.52, 22, dusk ? '#6d5466' : '#8a93a0', 0.014);
  ridge(0.63, 17, dusk ? '#5a3f3c' : '#6e7551', 0.019);
  ridge(0.74, 12, dusk ? '#3f2f22' : '#7b6a2f', 0.012);
  g.fillStyle = dusk ? '#e6a95e' : '#cdd8d2';
  g.beginPath(); g.moveTo(x + w * 0.44, y + h * 0.72); g.bezierCurveTo(x + w * 0.6, y + h * 0.78, x + w * 0.3, y + h * 0.86, x + w * 0.5, y + h); g.lineTo(x + w * 0.76, y + h); g.bezierCurveTo(x + w * 0.46, y + h * 0.88, x + w * 0.72, y + h * 0.78, x + w * 0.5, y + h * 0.72); g.fill();
  // viaduct
  g.strokeStyle = '#4a352a'; g.lineWidth = 5;
  g.beginPath(); g.moveTo(x + w * 0.1, y + h * 0.66); g.lineTo(x + w * 0.9, y + h * 0.66); g.stroke();
  g.lineWidth = 3;
  for (let i = 0; i < 12; i++) { const ax = x + w * 0.12 + i * w * 0.065; g.beginPath(); g.moveTo(ax, y + h * 0.78); g.lineTo(ax, y + h * 0.69); g.arc(ax + w * 0.026, y + h * 0.69, w * 0.026, Math.PI, 0); g.stroke(); }
  for (let i = 0; i < 150; i++) {
    const left = rand() < 0.5;
    const px = x + (left ? R(0, w * 0.3) : R(w * 0.72, w)), py = y + R(h * 0.72, h);
    g.fillStyle = ['#2c3317', '#42461d', '#6d4a17', '#1f2812'][Math.floor(R(0, 4))];
    g.beginPath(); g.ellipse(px, py, R(4, 15), R(8, 22), 0, 0, Math.PI * 2); g.fill();
  }
  // brush texture
  for (let i = 0; i < 1500; i++) { g.globalAlpha = 0.07; g.fillStyle = rand() < 0.5 ? '#fff0cc' : '#1a1008'; g.fillRect(x + R(0, w), y + R(0, h), R(2, 12), R(1, 3)); }
  g.restore();
}

function artAtlas() {
  const [c, g] = canvas(...ART);
  painting(g, ART_PX.paintingA, false);
  painting(g, ART_PX.paintingB, true);
  { // saloon clock
    const [x, y, w] = ART_PX.clock; const r = w / 2;
    g.save(); g.translate(x + r, y + r);
    g.beginPath(); g.arc(0, 0, r - 2, 0, Math.PI * 2); g.fillStyle = goldFill(g, -r, r); g.fill();
    g.beginPath(); g.arc(0, 0, r - 18, 0, Math.PI * 2); g.fillStyle = '#efe6cb'; g.fill();
    g.fillStyle = '#1a120a'; g.font = 'bold 24px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      g.fillText(n, Math.cos(a) * (r - 42), Math.sin(a) * (r - 42));
    });
    g.strokeStyle = '#150e08'; g.lineCap = 'round';
    g.lineWidth = 8; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(Math.PI * 0.93) * 46, Math.sin(Math.PI * 0.93) * 46); g.stroke();
    g.lineWidth = 5; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(-0.25) * 78, Math.sin(-0.25) * 78); g.stroke();
    g.restore();
  }
  { // menu card
    const [x, y, w, h] = ART_PX.menu;
    g.fillStyle = '#efe5cc'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#8c6a24'; g.lineWidth = 3; g.strokeRect(x + 8, y + 8, w - 16, h - 16);
    g.fillStyle = '#4a0b10'; g.textAlign = 'center';
    g.font = 'italic bold 30px Georgia, serif'; g.fillText('Dinner', x + w / 2, y + 52);
    g.font = '13px Georgia, serif';
    ['THE GOLDEN LINE', '', 'Consomme Julienne', 'River Trout, Meuniere', 'Saddle of Lamb', 'New Potatoes, Peas', 'Apple Charlotte', 'Cheese and Coffee'].forEach((t, i) => g.fillText(t, x + w / 2, y + 84 + i * 21));
  }
  {
    const [x, y, w, h] = ART_PX.notice;
    g.fillStyle = '#e9dfc4'; g.fillRect(x, y, w, h);
    g.fillStyle = '#8c1410'; g.font = 'bold 30px Georgia, serif'; g.textAlign = 'center';
    g.fillText('ALARM SIGNAL', x + w / 2, y + 36);
    g.fillStyle = '#241a10'; g.font = '16px Georgia, serif';
    g.fillText('To stop the train pull down the chain', x + w / 2, y + 62);
    g.fillText('Penalty for improper use  FIVE POUNDS', x + w / 2, y + 84);
  }
  { // etched glass for the end doors
    const [x, y, w, h] = ART_PX.etched;
    g.fillStyle = '#5c5448'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#d9d2c0'; g.lineWidth = 4;
    g.beginPath(); g.roundRect(x + 14, y + 14, w - 28, h - 28, 60); g.stroke();
    g.lineWidth = 2;
    g.beginPath(); g.roundRect(x + 26, y + 26, w - 52, h - 52, 50); g.stroke();
    const cx = x + w / 2, cy = y + h / 2;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath(); g.moveTo(cx, cy); g.quadraticCurveTo(cx + Math.cos(a + 0.45) * 55, cy + Math.sin(a + 0.45) * 75, cx + Math.cos(a) * 82, cy + Math.sin(a) * 116);
      g.quadraticCurveTo(cx + Math.cos(a - 0.45) * 55, cy + Math.sin(a - 0.45) * 75, cx, cy); g.stroke();
    }
    g.beginPath(); g.ellipse(cx, cy, 44, 56, 0, 0, Math.PI * 2); g.fillStyle = '#5c5448'; g.fill(); g.stroke();
    g.fillStyle = '#e8e2d0'; g.font = 'italic bold 46px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('GL', cx, cy + 2);
  }
  { // lace antimacassar: linen centre, drawn-thread border, scalloped hem
    const [x, y, w, h] = ART_PX.lace;
    g.save(); g.translate(x, y);
    g.fillStyle = '#e9e1cd';
    g.beginPath(); g.moveTo(6, 0); g.lineTo(w - 6, 0); g.lineTo(w - 6, h - 40);
    const n = 9, sw = (w - 12) / n;
    for (let i = 0; i < n; i++) {
      const px = w - 6 - i * sw;
      g.quadraticCurveTo(px - sw / 2, h - 2 + (i === 4 ? 4 : -6), px - sw, h - 40);
    }
    g.closePath(); g.fill();
    // linen weave
    for (let i = 0; i < 2200; i++) { g.globalAlpha = 0.1; g.fillStyle = rand() < 0.5 ? '#ffffff' : '#9c9078'; g.fillRect(R(6, w - 10), R(0, h - 42), R(1, 5), 1); }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < n; i++) {
      const px = 6 + sw * (i + 0.5);
      g.beginPath(); g.arc(px, h - 34, 6, 0, Math.PI * 2); g.fill();
      for (const d of [-1, 1]) { g.beginPath(); g.arc(px + d * 13, h - 44, 3.4, 0, Math.PI * 2); g.fill(); }
    }
    for (let px = 22; px < w - 20; px += 13) { g.beginPath(); g.arc(px, h - 66, 3.6, 0, Math.PI * 2); g.fill(); }
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = '#b8ab8c'; g.lineWidth = 2; g.setLineDash([5, 4]);
    g.strokeRect(20, 14, w - 40, h - 92); g.setLineDash([]);
    // embroidered monogram
    g.fillStyle = '#9a7a34'; g.font = 'italic bold 70px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('GL', w / 2, h * 0.6);
    g.strokeStyle = '#9a7a34'; g.lineWidth = 2.5;
    g.beginPath(); g.ellipse(w / 2, h * 0.6, 76, 54, 0, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; leaf(g, w / 2 + Math.cos(a) * 78, h * 0.6 + Math.sin(a) * 56, a + 1.1, 18, 5, '#a98a45'); }
    g.restore();
  }
  { const [x, y, w, h] = ART_PX.white; g.fillStyle = '#ffffff'; g.fillRect(x - 10, y - 10, w + 20, h + 20); }
  const rects = Object.fromEntries(Object.entries(ART_PX).map(([k, v]) => [k, uvRect(...ART)(v)]));
  return { texture: toTexture(c), rects };
}

export function createTrainTextures() {
  return {
    decals: decalAtlas(),
    wood: woodTexture(),
    inlay: inlayAtlas(),
    carpet: carpetTexture(),
    art: artAtlas(),
  };
}
