import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeDemo } from './demo.mjs';
import { shotpair } from '../src/run.mjs';
import { markdown, summarize } from '../src/report.mjs';

const dir = mkdtempSync(join(tmpdir(), 'shotpair-test-')); let r; const at = p => r.pages.find(x => x.path === p);
before(async () => { process.env.GITHUB_TOKEN = 'fake'; makeDemo(join(dir, 'repo')); r = await shotpair({ repo: join(dir, 'repo'), before: 'main', after: 'change', out: join(dir, 'out'), viewports: ['desktop', 'mobile'], maxPages: 10 }); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('finds a one-digit price change and marks only that spot', () => { const v = at('/').views[0]; assert.equal(at('/').state, 'changed'); assert.equal(v.changes.length, 1); const c = v.changes[0]; assert.ok(c.after[1] - c.after[0] < 40, 'tall'); assert.ok(c.x[1] - c.x[0] < 60, 'wide'); });
test('an inserted block is one change, not a whole changed page', () => { const v = at('/coffee/').views[0]; assert.equal(v.changes.length, 1); assert.ok(v.share < 0.15, `share ${v.share}`); });
test('random, dated, timed and animated content is not reported', () => assert.equal(at('/live/').state, 'same'));
test('an unchanged page with an old error stays quiet', () => { assert.equal(at('/story/').state, 'same'); assert.deepEqual(at('/story/').problems, []); });
test('a new crash is reported', () => assert.match(at('/team/').problems.join(), /TypeError/));
test('a phone-only change is found on the phone only', () => { const [d, m] = at('/phone/').views; assert.ok(!d.image); assert.ok(m.image); });
test('removed and added pages are named as such', () => { assert.equal(at('/wholesale/').state, 'removed'); assert.equal(at('/gifts/').state, 'added'); assert.match(at('/gifts/').problems.join(), /404.*gift\.png/); });
test('report files exist and page text cannot inject markup', () => {
  for (const p of r.pages) for (const v of p.views) if (v.image) assert.ok(existsSync(join(dir, 'out', v.image)));
  assert.match(readFileSync(join(dir, 'out', 'index.html'), 'utf8'), /pages changed/);
  const md0 = markdown(r.pages, x => x, r.meta); assert.ok(md0.indexOf('05-team-desktop.png') < md0.indexOf('01-home-desktop.png'), 'broken pages come first');
  const evil = [{ path: '/<img src=x>`|@all', state: 'same', views: [], problems: ['</code><script>x</script> @team'] }], md = markdown(evil, x => x, r.meta);
  assert.ok(!/<script>|<img src=x>|@all|@team/.test(md)); assert.equal(summarize(r.pages).broken.length, 3);
});
