// One-off environment probe: can headless Chromium run WebGPU on the 4060 from file://?
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchGPU, assertGPU } from './gpu.mjs';

let browser;
const bye = async (code, why) => { if (why) console.error('[teardown]', why); try { await browser?.close(); } catch {} process.exit(code); };
process.on('SIGINT', () => bye(130, 'interrupted'));
process.on('uncaughtException', (e) => bye(1, e));
process.on('unhandledRejection', (e) => bye(1, e));

browser = await launchGPU({ headless: true });
const page = await browser.newPage();
page.on('console', (m) => console.log('[page]', m.type(), m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(pathToFileURL(path.resolve(process.argv[2])).href);
await page.waitForFunction(() => window.__probe, null, { timeout: 20000 });
console.log(JSON.stringify(await page.evaluate(() => window.__probe), null, 2));
await assertGPU(page);
await bye(0);
