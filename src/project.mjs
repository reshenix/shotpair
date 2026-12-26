// Unpacks a git ref into a temp folder, builds it and serves it.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as net } from 'node:net';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, createReadStream } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';
import { sleep, onExit } from './chrome.mjs';

export function unpack(repo, ref, dir) {
  mkdirSync(dir, { recursive: true });
  const tar = execFileSync('git', ['-C', repo, 'archive', '--format=tar', ref], { maxBuffer: 2 ** 31 - 1 });
  execFileSync('tar', ['-xf', '-', '-C', dir], { input: tar });
}

// The project's own code must never see our GitHub token.
const childEnv = extra => { const e = { ...process.env, ...extra }; for (const k of Object.keys(e)) if (/^(SHOTPAIR_|INPUT_|GITHUB_TOKEN$|GH_TOKEN$|ACTIONS_RUNTIME_|ACTIONS_ID_TOKEN_)/.test(k)) delete e[k]; return e; };

function run(cmd, cwd, label) {
  return new Promise((ok, no) => {
    const p = spawn(cmd, { cwd, shell: true, env: childEnv({ CI: 'true' }) }); let log = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', d => { log = (log + d).slice(-4000); });
    p.on('close', code => code ? no(new Error(`${label}: "${cmd}" failed with code ${code}\n${log.trim().split('\n').slice(-15).join('\n')}`)) : ok());
  });
}

const freePort = () => new Promise(r => { const s = net().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.xml': 'application/xml', '.txt': 'text/plain' };

export async function serveStatic(root, app = false) {
  root = resolve(root); const isFile = f => existsSync(f) && statSync(f).isFile();
  const single = app && !existsSync(join(root, '404.html')) && readdirSync(root, { recursive: true }).filter(f => String(f).endsWith('.html')).length === 1;
  const server = createServer((req, res) => {
    let path; try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    const full = resolve(root, '.' + path); let status = 200;
    let file = full !== root && !full.startsWith(root + sep) ? null : [full, full + '.html', join(full, 'index.html')].find(isFile);
    if (!file && single && !extname(path)) file = join(root, 'index.html');
    if (!file) { status = 404; file = isFile(join(root, '404.html')) ? join(root, '404.html') : null; }
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(status, { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }); createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, stop: () => { server.closeAllConnections(); server.close(); } };
}

function packageManager(dir) {
  const has = f => existsSync(join(dir, f));
  if (has('pnpm-lock.yaml')) return ['pnpm', 'pnpm install --frozen-lockfile'];
  if (has('yarn.lock')) return ['yarn', 'yarn install --frozen-lockfile'];
  if (has('bun.lock') || has('bun.lockb')) return ['bun', 'bun install --frozen-lockfile'];
  return ['npm', has('package-lock.json') ? 'npm ci --no-audit --no-fund' : 'npm install --no-audit --no-fund'];
}

async function startCommand(cmd, cwd, label) {
  const port = await freePort(); let log = '', exited = false;
  const p = spawn(cmd.replaceAll('{port}', port), { cwd, shell: true, detached: process.platform !== 'win32', env: childEnv({ PORT: String(port), HOST: '127.0.0.1', BROWSER: 'none' }) });
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { log = (log + d).slice(-8000); });
  p.on('close', () => { exited = true; });
  const stop = () => { done(); try { process.platform === 'win32' ? p.kill() : process.kill(-p.pid, 'SIGTERM'); } catch {} };
  const done = onExit(() => stop());
  for (const end = Date.now() + 90000; Date.now() < end && !exited; await sleep(250)) {
    const plain = log.replace(/\x1b\[[0-9;]*m/g, ''), said = plain.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)/)?.[1];
    for (const origin of [...new Set([said, port].filter(Boolean))].flatMap(n => [`http://127.0.0.1:${n}`, `http://localhost:${n}`])) {
      try { await fetch(origin, { signal: AbortSignal.timeout(3000), redirect: 'manual' }); return { origin, stop }; } catch {}
    }
  }
  stop(); throw new Error(`${label}: "${cmd}" did not start a web server.\n${log.trim().split('\n').slice(-15).join('\n')}`);
}

export async function prepare(dir, opts, label) {
  dir = join(dir, opts.root || '.');
  if (!existsSync(dir)) throw new Error(`${label}: folder "${opts.root}" does not exist in this version.`);
  const pkgFile = join(dir, 'package.json'), pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : null, scripts = pkg?.scripts || {};
  const [pm, install] = packageManager(dir);
  if (opts.install || pkg) await run(opts.install || install, dir, label);
  if (opts.build || scripts.build) await run(opts.build || `${pm} run build`, dir, label);
  if (opts.start) return startCommand(opts.start, dir, label);
  const out = opts.dist ? [opts.dist] : pkg ? ['dist', 'build', 'out', '_site', 'public'] : ['.'];
  const found = out.find(d => existsSync(join(dir, d, 'index.html')));
  if (found) return serveStatic(join(dir, found), !!pkg); // built apps may route in the browser
  const script = ['preview', 'start', 'dev'].find(s => scripts[s]);
  if (!script) throw new Error(`${label}: no index.html and no start script were found. Set "start" or "dist".`);
  return startCommand(`${pm} run ${script}`, dir, label);
}
