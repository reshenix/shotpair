import { mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, capture, onExit } from './chrome.mjs';
import { unpack, prepare } from './project.mjs';
import { comparer } from './compare.mjs';
import { save } from './report.mjs';

export const VIEWPORTS = { desktop: { name: 'desktop', width: 1280, height: 800 }, mobile: { name: 'mobile', width: 390, height: 844 } };
async function pool(items, size, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const n = i++; out[n] = await fn(items[n]); } })); return out; }
const clean = (href, origin) => { const u = new URL(href); if (u.origin !== origin || /\.(?!html?$)[a-z0-9]{1,5}$/i.test(u.pathname)) return null; return u.pathname.replace(/\/index\.html$/, '/'); };

export async function shotpair(opts, log = () => {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'shotpair-')), stops = [], done = onExit(() => rmSync(tmp, { recursive: true, force: true })); let browser;
  try {
    const sha = r => execFileSync('git', ['-C', opts.repo, 'rev-parse', '--verify', `${r}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const refs = [['before', sha(opts.before)], ['after', sha(opts.after)]];
    log(`Building ${refs.map(([l, s]) => `${l} (${s.slice(0, 7)})`).join(' and ')}`);
    const started = await Promise.allSettled(refs.map(async ([label, ref]) => { unpack(opts.repo, ref, join(tmp, label)); const s = await prepare(join(tmp, label), opts, label); stops.push(s.stop); return s.origin; }));
    const failed = started.find(r => r.status === 'rejected'); if (failed) throw failed.reason;
    const [B, A] = started.map(r => r.value);
    browser = await launch(); const views = opts.viewports.map(v => VIEWPORTS[v]), shots = new Map(), jobs = opts.jobs || 4;
    const shoot = async (side, path, view, turn) => { const key = [side, path, view.name, turn].join(' '); if (!shots.has(key)) shots.set(key, await capture(browser, side === 'before' ? B : A, path, view, opts)); return shots.get(key); };

    let paths = opts.paths, skipped = 0;
    if (!paths?.length) {
      paths = ['/']; const seen = new Set(paths), queue = [];
      for (let batch = ['/']; batch.length;) {
        const got = await pool(batch.flatMap(p => [['before', p], ['after', p]]), jobs, async ([side, p]) => (await shoot(side, p, views[0], 1)).links.map(h => clean(h, side === 'before' ? B : A)));
        for (const p of got.flat()) if (p && !seen.has(p)) { seen.add(p); queue.push(p); }
        batch = queue.splice(0, opts.maxPages - paths.length); paths.push(...batch);
      }
      skipped = queue.length;
    }
    log(`Checking ${paths.length} page${paths.length === 1 ? '' : 's'}`);
    const cmp = await comparer(browser), files = new Map(), slug = p => (p.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home').slice(0, 60);
    await pool(paths.flatMap(p => views.flatMap(v => ['before', 'after'].flatMap(s => [1, 2].map(t => [s, p, v, t])))), jobs, a => shoot(...a));
    const pages = [];
    for (const [i, path] of paths.entries()) {
      const at = (s, v, t = 1) => shots.get([s, path, v.name, t].join(' ')), ok = s => { const x = at(s, views[0]); return x.png && x.status < 400; };
      // A problem counts only if it shows up in both loads after the change and never before it.
      const seenBefore = new Set(views.flatMap(v => [1, 2].flatMap(t => at('before', v, t).errors)));
      const problems = [...new Set(views.flatMap(v => at('after', v).errors.filter(e => at('after', v, 2).errors.includes(e) && !seenBefore.has(e))))];
      const was = ok('before'), is = ok('after'), page = { path, state: 'same', problems, views: [] };
      if (was && !is) problems.unshift(at('after', views[0]).status ? `Page now returns HTTP ${at('after', views[0]).status}` : 'Page no longer opens');
      if (was && !is && at('after', views[0]).status === 404) page.state = 'removed'; else if (!was && is) page.state = 'added';
      for (const v of views) {
        const id = `${String(i + 1).padStart(2, '0')}-${slug(path)}-${v.name}`, b = at('before', v), a = at('after', v), view = { name: v.name, width: v.width };
        if (page.state === 'added') { files.set(`${id}.png`, a.png); page.views.push({ ...view, image: `${id}.png` }); continue; }
        if (page.state === 'removed' || !b.png || !a.png) continue;
        const r = await cmp.compare({ b1: b.png, b2: at('before', v, 2).png, a1: a.png, a2: at('after', v, 2).png });
        if (r.changed) { page.state = 'changed'; files.set(`${id}.png`, r.picture).set(`${id}-before.png`, b.png).set(`${id}-after.png`, a.png); Object.assign(view, { image: `${id}.png`, full: [`${id}-before.png`, `${id}-after.png`], changes: r.changes, share: r.share, cropped: r.cropped }); }
        page.views.push({ ...view, noise: r.noise > 0, unstable: r.unstable });
      }
      pages.push(page);
    }
    const meta = { before: refs[0][1].slice(0, 7), after: refs[1][1].slice(0, 7), skipped };
    save(opts.out, pages, meta, files); return { pages, meta, files };
  } finally { await browser?.close(); for (const s of stops) s(); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); done(); }
}
