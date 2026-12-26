import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publish } from '../src/publish.mjs';

test('stores images, retries a race, and keeps one comment per pull request', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'shotpair-pub-')); writeFileSync(join(dir, 'a.png'), 'img');
  const report = after => writeFileSync(join(dir, 'report.json'), JSON.stringify({ before: 'aaa', after, skipped: 0, pages: [{ path: '/', state: 'changed', problems: [], views: [{ name: 'desktop', image: 'a.png' }] }] }));
  const db = { ref: null, trees: {}, commits: {}, comments: [{ id: 1, user: { type: 'User' }, body: '<!-- shotpair --> typed by a person' }], n: 0, race: 1 };
  const srv = createServer(async (q, s) => { let b = ''; for await (const c of q) b += c; b = b && JSON.parse(b); const u = q.url.replace('/repos/o/r', ''), id = 's' + ++db.n, send = (c, o) => s.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    assert.equal(q.headers.authorization, 'Bearer t');
    if (u === '/git/blobs') return send(201, { sha: id });
    if (u.startsWith('/git/ref/')) return db.ref ? send(200, { object: { sha: db.ref } }) : send(404, {});
    if (u.startsWith('/git/trees/')) return send(200, { sha: id, truncated: false, tree: db.trees[db.commits[db.ref]] });
    if (u === '/git/trees') { db.trees[id] = b.tree; return send(201, { sha: id }); }
    if (u === '/git/commits') { db.commits[id] = b.tree; return send(201, { sha: id }); }
    if (u === '/git/refs') { db.ref = b.sha; return send(201, {}); }
    if (u.startsWith('/git/refs/')) { if (db.race-- > 0) return send(422, {}); db.ref = b.sha; return send(200, {}); }
    if (q.method === 'GET') return send(200, db.comments);
    if (q.method === 'POST') { db.comments.push({ id: 7, user: { type: 'Bot' }, body: b.body }); return send(201, {}); }
    db.comments.find(c => u.endsWith('/' + c.id)).body = b.body; send(200, {}); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const o = { dir, repo: 'o/r', token: 't', api: `http://127.0.0.1:${srv.address().port}` };
  report('one'); await publish({ ...o, pr: 5 }); report('two'); await publish({ ...o, pr: 6 }); report('three'); await publish({ ...o, pr: 5 }); srv.closeAllConnections(); srv.close();
  assert.deepEqual(db.trees[db.commits[db.ref]].map(f => f.path).sort(), ['pr-5/three/a.png', 'pr-6/two/a.png']);
  assert.equal(db.comments.length, 2); assert.match(db.comments[0].body, /typed by a person/); assert.match(db.comments[1].body, /blob\/shotpair-images\/pr-5\/three\/a\.png\?raw=true/);
});
