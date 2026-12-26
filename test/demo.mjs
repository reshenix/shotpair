// Creates a small shop in a git repository: "main" is the old version, "change" is the new one with planted mistakes.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

const css = extra => `body{margin:0;font:18px/1.6 Georgia,serif;color:#2b2118;background:#fbf7f0}nav{display:flex;gap:24px;padding:20px 40px;border-bottom:1px solid #dccfb8;flex-wrap:wrap}nav a{color:inherit}main{max-width:960px;margin:0 auto;padding:40px}h1{font-size:44px;line-height:1.15;margin:0 0 16px}
.row{display:flex;gap:24px;flex-wrap:wrap}.card{flex:1 1 220px;background:#fff;border:1px solid #dccfb8;border-radius:8px;padding:24px}.buy{display:inline-block;background:#7a3b12;color:#fff;padding:12px 28px;border-radius:6px;text-decoration:none}.spin{width:24px;height:24px;background:#7a3b12;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}${extra}`;
const page = (title, body, links) => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css">
<nav>${links.map(l => `<a href="${l === 'home' ? '/' : `/${l}/`}">${l}</a>`).join('')}</nav><main><h1>${title}</h1>${body}</main></html>`;
const cards = names => `<div class="row">${names.map(([n, p]) => `<div class="card"><h2>${n}</h2><p>${p}</p><a class="buy" href="/">Add to cart</a></div>`).join('')}</div>`;
const text = n => Array.from({ length: n }, (_, i) => `<p>Batch ${i + 1}. We roast on Tuesdays and ship the same week, so every bag reaches you fresh.</p>`).join('');

const old = () => { const l = ['home', 'coffee', 'story', 'live', 'team', 'phone', 'wholesale']; return {
  'style.css': css(''),
  'index.html': page('Small roastery', `<p>Fresh coffee, roasted weekly.</p>${cards([['House blend', '$14'], ['Dark roast', '$15']])}`, l),
  'coffee/index.html': page('Our coffee', text(30), l),
  'story/index.html': page('Our story', text(6) + '<script>console.error("old known error")</script>', l),
  'live/index.html': page('Live roast', '<p id="t"></p><p id="r"></p><div class="spin"></div><p id="n"></p><p id="m"></p><script>m.textContent="Loaded in "+performance.now()*1000+" microseconds";t.textContent=new Date().toISOString().slice(0,10);r.textContent="Lucky number "+Math.random();n.textContent="Token "+crypto.randomUUID()</script>', l),
  'team/index.html': page('Team', '<p id="who">Loading</p><script>const team={lead:{name:"Mara"}};who.textContent="Head roaster: "+team.lead.name</script>', l),
  'phone/index.html': page('On your phone', cards([['Ethiopia', '$18'], ['Peru', '$16']]), l),
  'wholesale/index.html': page('Wholesale', text(3), l) }; };
const changed = () => { const l = ['home', 'coffee', 'story', 'live', 'team', 'phone', 'gifts'], f = old();
  for (const k of Object.keys(f)) f[k] = f[k].replace('<a href="/wholesale/">wholesale</a>', '<a href="/gifts/">wholesale</a>');
  delete f['wholesale/index.html'];
  f['index.html'] = f['index.html'].replace('$15', '$51');                                            // wrong price
  f['coffee/index.html'] = f['coffee/index.html'].replace('<p>Batch 12.', '<div class="card" id="new"><h2>New: Decaf</h2></div><p>Batch 12.'); // inserted block pushes the page down
  f['team/index.html'] = f['team/index.html'].replace('{lead:{name:"Mara"}}', '{}');                  // crash
  f['style.css'] = css('@media(max-width:600px){#x,.row{flex-wrap:nowrap}}');                          // breaks phones only
  f['gifts/index.html'] = page('Gift cards', '<p>Send someone good coffee.</p><img src="/gift.png" width="200" height="120" alt="">', l); // missing image
  return f; };

export function makeDemo(dir) {
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...a], { stdio: 'ignore' });
  const write = files => { rmSync(join(dir, 'site'), { recursive: true, force: true }); for (const [f, t] of Object.entries(files)) { const p = join(dir, 'site', f); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); } };
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo-shop', private: true, scripts: { build: 'node build.mjs' } }));
  writeFileSync(join(dir, 'build.mjs'), `import{cpSync}from'node:fs';if(process.env.GITHUB_TOKEN||process.env.SHOTPAIR_TOKEN){console.error('token leaked into build');process.exit(1)}cpSync('site','dist',{recursive:true});`);
  write(old()); git('add', '-A'); git('commit', '-qm', 'Old version');
  git('checkout', '-qb', 'change'); write(changed()); git('add', '-A'); git('commit', '-qm', 'New version');
}
if (process.argv[1] === import.meta.filename) makeDemo(process.argv[2]);
