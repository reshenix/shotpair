import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mdText = s => '<code>' + esc(s).replace(/\|/g, '&#124;').replace(/@/g, '&#64;') + '</code>';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function summarize(pages) {
  const changed = pages.filter(p => p.state === 'changed'), added = pages.filter(p => p.state === 'added'), removed = pages.filter(p => p.state === 'removed'), broken = pages.filter(p => p.problems.length);
  const parts = [changed.length && `${plural(changed.length, 'page')} changed`, added.length && `${plural(added.length, 'page')} added`, removed.length && `${plural(removed.length, 'page')} removed`, broken.length && `new problems on ${plural(broken.length, 'page')}`].filter(Boolean);
  return { changed, added, removed, broken, same: pages.filter(p => p.state === 'same'), headline: parts.length ? parts.join(', ').replace(/^./, c => c.toUpperCase()) : `No visible changes on ${plural(pages.length, 'page')}` };
}

export function markdown(pages, link, meta) {
  const s = summarize(pages), out = ['<!-- shotpair -->', `### ${s.broken.length ? '⚠️ ' : ''}${s.headline}`, ''];
  if (s.broken.length) { out.push('**New problems** (not present before this change)', ''); for (const p of s.broken) for (const e of p.problems.slice(0, 5)) out.push(`- ${mdText(p.path)}: ${mdText(e)}`); out.push(''); }
  const shown = [...s.changed, ...s.added].sort((a, b) => !!b.problems.length - !!a.problems.length).flatMap(p => p.views.filter(v => v.image).map(v => ({ p, v })));
  shown.forEach(({ p, v }, i) => { const title = `${mdText(p.path)} ${p.state === 'added' ? 'new page, ' : ''}${v.name}`; const img = `<img alt="Before and after, ${esc(p.path)}, ${v.name}" src="${esc(link(v.image))}">`;
    out.push(i < 4 ? `**${title}**${v.cropped ? ' (first part)' : ''}\n\n${img}\n` : `<details><summary>${title}</summary>\n\n${img}\n</details>\n`); });
  if (s.removed.length) out.push(`**No longer reachable:** ${s.removed.map(p => mdText(p.path)).join(', ')}`, '');
  if (s.same.length) out.push(`<details><summary>${plural(s.same.length, 'page')} unchanged</summary>\n\n${s.same.map(p => mdText(p.path)).join(', ')}\n</details>`, '');
  out.push(`<sub>ShotPair compared ${esc(meta.before)} with ${esc(meta.after)}${meta.skipped ? `. ${plural(meta.skipped, 'more page')} not checked (limit reached)` : ''}</sub>`);
  return out.join('\n');
}

export function html(pages, meta) {
  const s = summarize(pages);
  const card = p => `<section id="${esc(p.path)}"><h2>${esc(p.path)} <span class="tag ${p.state}">${{ changed: 'Changed', added: 'New page', removed: 'Removed', same: 'Unchanged' }[p.state]}</span></h2>
${p.problems.length ? `<ul class="problems">${p.problems.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}${p.views.filter(v => v.image).map(v => `<figure><figcaption>${esc(v.name)}, ${v.width}px wide${v.share ? `, ${Math.max(1, Math.round(v.share * 100))}% of the page height changed` : ''}${v.noise ? '. Moving parts were ignored' : ''}${v.unstable ? '. The page height varies between loads, so check this one by eye' : ''}</figcaption><a href="${esc(v.image)}"><img loading="lazy" src="${esc(v.image)}" alt="Before and after, ${esc(p.path)}, ${esc(v.name)}"></a>${v.full ? `<p class="full">Full page: <a href="${esc(v.full[0])}">before</a> <a href="${esc(v.full[1])}">after</a></p>` : ''}</figure>`).join('')}</section>`;
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(s.headline)} · ShotPair</title>
<style>:root{color-scheme:light dark;--bg:#fff;--fg:#1f2328;--dim:#59636e;--line:#d1d9e0;--red:#cf222e;--green:#1a7f37}@media(prefers-color-scheme:dark){:root{--bg:#0d1117;--fg:#f0f6fc;--dim:#9198a1;--line:#3d444d;--red:#ff7b72;--green:#3fb950}}
body{margin:0 auto;max-width:1240px;padding:32px 20px 80px;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}h1{font-size:28px;margin:0}header p{color:var(--dim);margin:4px 0 0}h2{font:600 18px ui-monospace,monospace;margin:0 0 12px;overflow-wrap:anywhere}section{border-top:1px solid var(--line);padding:24px 0;margin-top:24px}
.tag{font:600 13px system-ui;margin-left:8px;color:var(--dim)}.changed{color:var(--fg)}.added{color:var(--green)}.removed{color:var(--red)}figure{margin:0 0 24px}figcaption,.full{color:var(--dim);font-size:14px;margin:0 0 8px}img{max-width:100%;border-radius:6px;display:block}.full{margin-top:8px}.problems{margin:0 0 16px;padding:12px 12px 12px 32px;border-left:4px solid var(--red);font:14px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}a{color:inherit}</style>
<header><h1>${esc(s.headline)}</h1><p>${esc(meta.before)} compared with ${esc(meta.after)}${meta.skipped ? `. ${plural(meta.skipped, 'more page')} not checked (limit reached)` : ''}</p></header>${[...new Set([...s.broken, ...s.changed, ...s.added, ...s.removed])].map(card).join('')}${s.same.some(p => !p.problems.length) ? `<section><h2>Unchanged</h2><p>${s.same.filter(p => !p.problems.length).map(p => esc(p.path)).join(', ')}</p></section>` : ''}</html>`;
}

export function save(dir, pages, meta, files) {
  mkdirSync(dir, { recursive: true });
  for (const [name, b64] of files) writeFileSync(join(dir, name), Buffer.from(b64, 'base64'));
  writeFileSync(join(dir, 'index.html'), html(pages, meta)); writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...meta, headline: summarize(pages).headline, pages }, null, 2));
}
