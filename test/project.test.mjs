import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepare } from '../src/project.mjs';
const make = files => { const d = mkdtempSync(join(tmpdir(), 'shotpair-prj-')); for (const [f, t] of Object.entries(files)) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t); } return d; };
const status = async u => (await fetch(u)).status, gone = u => fetch(u).then(() => false, () => true);

test('starts a server that uses PORT, hides the token, and stops it', async () => {
  process.env.GITHUB_TOKEN = 'fake'; const d = make({ 'server.mjs': "import{createServer}from'node:http';createServer((q,s)=>s.end(process.env.GITHUB_TOKEN||'hidden')).listen(process.env.PORT)" });
  const s = await prepare(d, { start: 'node server.mjs' }, 'after'); assert.equal(await (await fetch(s.origin)).text(), 'hidden'); s.stop(); await new Promise(r => setTimeout(r, 500)); assert.ok(await gone(s.origin));
});
test('finds the port a server announces when it ignores PORT', async () => {
  const d = make({ 'server.mjs': "import{createServer}from'node:http';const s=createServer((q,r)=>r.end('ok')).listen(0,()=>console.log('Local: http://localhost:'+s.address().port+'/'))" });
  const s = await prepare(d, { start: 'node server.mjs' }, 'after'); assert.equal(await status(s.origin), 200); s.stop();
});
test('a broken build says which version and why', () => assert.rejects(prepare(make({ 'package.json': '{"scripts":{"build":"echo missing semicolon && exit 3"}}' }), { install: 'true' }, 'after'), /after: "npm run build" failed with code 3[\s\S]*missing semicolon/));
test('a server that crashes is reported at once', () => assert.rejects(prepare(make({ 'x': '' }), { start: 'echo boom && exit 1' }, 'before'), /before:[\s\S]*boom/));
test('plain sites return 404, built apps fall back to index.html, files outside stay private', async () => {
  const plain = await prepare(make({ 'index.html': 'hi' }), {}, 'x'), app = await prepare(make({ 'package.json': '{}', 'dist/index.html': 'hi' }), { install: 'true' }, 'x');
  assert.equal(await status(plain.origin + '/cart'), 404); assert.equal(await status(app.origin + '/cart'), 200); assert.equal(await status(app.origin + '/%2e%2e%2fpackage.json'), 404); plain.stop(); app.stop();
});
