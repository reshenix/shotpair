// Drives an installed Chrome over the DevTools protocol. No dependencies.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Whatever we started must not outlive us, also after Ctrl+C or a cancelled job.
const leftovers = new Set(); let armed = false;
export function onExit(fn) {
  if (!armed) { armed = true; process.on('exit', () => { for (const f of leftovers) try { f(); } catch {} }); for (const [s, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.on(s, () => process.exit(code)); }
  leftovers.add(fn); return () => leftovers.delete(fn);
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));

function findChrome() {
  const paths = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'];
  const found = paths.find(p => p && existsSync(p));
  if (!found) throw new Error('Chrome was not found. Install it or set CHROME_PATH.');
  return found;
}

// Same clock and same random numbers on every load, so two loads of one version look alike.
const STEADY = `(() => { const D = Date, t0 = D.now(), base = 1767268800000, now = () => base + (D.now() - t0);
  class F extends D { constructor(...a) { a.length ? super(...a) : super(now()); } static now() { return now(); } }
  globalThis.Date = F; let s = 42; Math.random = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const C = globalThis.Crypto?.prototype; if (C) { const fill = a => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < b.length; i++) b[i] = Math.random() * 256; return a; }; C.getRandomValues = fill;
    if (C.randomUUID) C.randomUUID = () => { const b = fill(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128; const h = [...b].map(x => x.toString(16).padStart(2, '0')).join(''); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'); }; } })()`;
const CALM = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

export async function launch() {
  const dir = mkdtempSync(join(tmpdir(), 'shotpair-chrome-'));
  const proc = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb',
    '--disable-extensions', '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', ...(process.env.CI ? ['--no-sandbox', '--disable-dev-shm-usage'] : []), 'about:blank'], { stdio: 'ignore' });
  const done = onExit(() => { proc.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const portFile = join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(100);
  if (!existsSync(portFile)) { proc.kill(); throw new Error('Chrome did not start.'); }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('Could not connect to Chrome.')); });
  let id = 0; const waiting = new Map(), listeners = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w?.no(new Error(`${w.method}: ${m.error.message}`)) : w?.ok(m.result); }
    else listeners.get(m.sessionId)?.(m.method, m.params);
  };
  ws.onclose = () => { for (const w of waiting.values()) w.no(new Error('Chrome closed unexpectedly.')); waiting.clear(); };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++id, { ok, no, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return {
    async page(onEvent = () => {}) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      listeners.set(sessionId, onEvent);
      const s = (method, params) => send(method, params, sessionId);
      return {
        send: s,
        async eval(expression) {
          const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
          return r.result.value;
        },
        async close() { listeners.delete(sessionId); await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}); },
      };
    },
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]); ws.close(); proc.kill();
      await sleep(200); try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); done(); } catch {}
    },
  };
}

export async function capture(browser, origin, path, viewport, opts = {}) {
  const limit = opts.pageTimeout || 60000; let timer, page;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${path} (${viewport.name}) did not finish within ${limit / 1000} seconds.`)), limit); });
  try { return await Promise.race([shoot(browser, origin, path, viewport, opts, p => { page = p; }), late]); }
  finally { clearTimeout(timer); page?.close(); }
}

async function shoot(browser, origin, path, viewport, { maxHeight = 8000, wait = 0 }, opened) {
  const errors = new Set(), requests = new Map(); let status = 0, last = Date.now(), frame, loaded = false;
  const tidy = s => String(s).replaceAll(origin, '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const page = await browser.page((method, p) => {
    if (method === 'Network.requestWillBeSent') { requests.set(p.requestId, p.request.url); last = Date.now(); }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      if (method.endsWith('Failed') && !p.canceled && !/ERR_ABORTED/.test(p.errorText)) errors.add(`Request failed: ${tidy(requests.get(p.requestId))} (${p.errorText})`);
      requests.delete(p.requestId); last = Date.now();
    }
    if (method === 'Network.responseReceived') {
      if (p.type === 'Document' && p.frameId === frame) status = p.response.status;
      else if (p.response.status >= 400 && !p.response.url.endsWith('/favicon.ico')) errors.add(`HTTP ${p.response.status}: ${tidy(p.response.url)}`);
    }
    if (method === 'Runtime.exceptionThrown') errors.add(tidy((p.exceptionDetails.exception?.description || p.exceptionDetails.text).split('\n')[0]));
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.add(`console.error: ${tidy(p.args.map(a => a.value ?? a.description ?? a.type).join(' '))}`);
    if (method === 'Page.loadEventFired') loaded = true;
  });
  opened(page);
  await Promise.all(['Page', 'Runtime', 'Network'].map(d => page.send(`${d}.enable`)));
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STEADY });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: viewport.width < 600 });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  frame = (await page.send('Page.getFrameTree')).frameTree.frame.id;
  const nav = await page.send('Page.navigate', { url: origin + path });
  if (nav.errorText) return { status: 0, errors: [`Page did not open: ${nav.errorText}`], links: [], png: null };
  const settle = async (quiet, limit) => { const end = Date.now() + limit; while (Date.now() < end && (!loaded || requests.size > 0 || Date.now() - last < quiet)) await sleep(50); };
  await settle(400, 15000);
  // Scroll through once so lazy images load, then freeze motion.
  await page.eval(`(async () => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(CALM)}; document.documentElement.append(s);
    const h = Math.min(document.documentElement.scrollHeight, ${maxHeight}); for (let y = 0; y < h; y += innerHeight) { scrollTo(0, y); await new Promise(r => setTimeout(r, 30)); } scrollTo(0, 0); await document.fonts.ready; })()`);
  await settle(200, 5000); if (wait) await sleep(wait);
  await page.eval('new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 1000); })');
  const links = await page.eval(`[...document.querySelectorAll('a[href]')].map(a => a.href).filter(h => h.startsWith(${JSON.stringify(origin + '/')}))`);
  const { cssContentSize: size } = await page.send('Page.getLayoutMetrics');
  const height = Math.max(1, Math.min(maxHeight, Math.ceil(size.height)));
  const shot = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: viewport.width, height, scale: 1 } });
  return { status, errors: [...errors], links, png: shot.data, height };
}
