// Shared headless-browser launch that insists on the discrete GPU.
// No software-rasteriser flags: if we cannot get the NVIDIA adapter we fail loudly.
import { chromium } from 'playwright';

// d3d11 only exists on Windows; elsewhere Dawn's WebGPU and ANGLE both run on Vulkan.
const ANGLE = process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--use-angle=vulkan', '--enable-features=Vulkan'];
export const GPU_ARGS = [
  ...ANGLE,
  '--use-gl=angle',
  '--enable-gpu',
  '--enable-gpu-rasterization',
  '--ignore-gpu-blocklist',
  '--force_high_performance_gpu',
  '--enable-unsafe-webgpu',
  '--autoplay-policy=no-user-gesture-required',
];

export async function launchGPU({ headless = true, extraArgs = [] } = {}) {
  // channel 'chromium' = the full build with new headless mode (the old headless shell has no WebGPU).
  // Playwright adds --enable-unsafe-swiftshader by default; strip it so a software fallback can never
  // happen silently. assertGPU() still checks the adapter itself, since flags prove nothing.
  const browser = await chromium.launch({
    headless,
    channel: 'chromium',
    args: [...GPU_ARGS, ...extraArgs],
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  });
  // On Linux, headless Chromium's first requestAdapter() returns null and the next one gets the NVIDIA
  // adapter, so every page retries before three.js asks for it.
  if (process.platform !== 'win32') {
    const RETRY = `(() => { const g = navigator.gpu; if (!g) return; const orig = g.requestAdapter.bind(g);
      g.requestAdapter = async (o) => { for (let i = 0; i < 6; i++) { const a = await orig(o); if (a) return a; await new Promise((r) => setTimeout(r, 60)); } return null; }; })();`;
    const newPage = browser.newPage.bind(browser), newContext = browser.newContext.bind(browser);
    browser.newPage = async (...a) => { const p = await newPage(...a); await p.addInitScript(RETRY); return p; };
    browser.newContext = async (...a) => { const c = await newContext(...a); await c.addInitScript(RETRY); return c; };
  }
  return browser;
}

const SOFTWARE = /swiftshader|llvmpipe|software|basic render|warp/i;

/** Query both WebGPU and WebGL adapters from inside the page and throw on a CPU fallback. */
export async function assertGPU(page, { log = true } = {}) {
  const info = await page.evaluate(async () => {
    const out = {};
    try {
      const a = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      const i = a?.info;
      out.webgpu = a ? { vendor: i?.vendor, architecture: i?.architecture, device: i?.device, description: i?.description, fallback: !!(i?.isFallbackAdapter ?? a.isFallbackAdapter) } : null;
    } catch (e) { out.webgpuError = String(e); }
    const gl = document.createElement('canvas').getContext('webgl2');
    const dbg = gl?.getExtension('WEBGL_debug_renderer_info');
    out.webgl = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';
    return out;
  });
  const w = info.webgpu;
  const desc = w ? `${w.vendor} ${w.architecture} ${w.device} ${w.description}` : 'none';
  if (log) console.log(`[gpu] webgpu: ${desc.trim()}${w?.fallback ? ' (FALLBACK)' : ''} | webgl: ${info.webgl}`);
  if (!w) throw new Error(`No WebGPU adapter (${info.webgpuError || 'requestAdapter returned null'})`);
  if (w.fallback || SOFTWARE.test(desc) || SOFTWARE.test(info.webgl)) throw new Error(`CPU rasteriser: ${desc} | ${info.webgl}`);
  if (!/nvidia/i.test(`${desc} ${info.webgl}`)) throw new Error(`Not on the discrete NVIDIA GPU: ${desc} | ${info.webgl}`);
  return info;
}
