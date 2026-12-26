// Second step of the GitHub Action. Runs after the project code has finished, because only this step gets the token.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { markdown } from './report.mjs';

export async function publish({ dir, repo, pr, token, api = 'https://api.github.com', server = 'https://github.com', branch = 'shotpair-images', run = '' }) {
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  const call = async (method, path, body) => {
    const r = await fetch(`${api}/repos/${repo}${path}`, { method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'shotpair' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw Object.assign(new Error(`GitHub answered ${r.status} to ${method} ${path}`), { status: r.status });
    return r.json();
  };
  const images = report.pages.flatMap(p => p.views.map(v => v.image)).filter(Boolean), folder = `pr-${pr}/${report.after}`;
  if (images.length) {
    const files = []; for (const name of images) files.push({ path: `${folder}/${name}`, mode: '100644', type: 'blob', sha: (await call('POST', '/git/blobs', { content: readFileSync(join(dir, name)).toString('base64'), encoding: 'base64' })).sha });
    for (let attempt = 1; ; attempt++) {
      const head = await call('GET', `/git/ref/heads/${branch}`).catch(e => { if (e.status === 404) return null; throw e; });
      const old = head && await call('GET', `/git/trees/${head.object.sha}?recursive=1`);
      const kept = (old?.tree || []).filter(f => f.type === 'blob' && !f.path.startsWith(`pr-${pr}/`)).map(({ path, mode, type, sha }) => ({ path, mode, type, sha }));
      const tree = await call('POST', '/git/trees', old?.truncated ? { base_tree: old.sha, tree: files } : { tree: [...kept, ...files] });
      const commit = await call('POST', '/git/commits', { message: `Screenshots for pull request ${pr}`, tree: tree.sha, parents: head ? [head.object.sha] : [] });
      try { head ? await call('PATCH', `/git/refs/heads/${branch}`, { sha: commit.sha, force: false }) : await call('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: commit.sha }); break; }
      catch (e) { if (attempt >= 5 || ![409, 422].includes(e.status)) throw e; await new Promise(r => setTimeout(r, 300 * attempt)); } // another pull request got there first
    }
  }
  let body = markdown(report.pages, name => `${server}/${repo}/blob/${branch}/${folder}/${name}?raw=true`, report);
  if (run) body += `\n<sub><a href="${run}">Full report</a> is in the artifacts of this run.</sub>`;
  if (body.length > 65000) body = body.slice(0, 64000).replace(/\n[^\n]*$/, '') + '\n\nThe list is too long for a comment. The full report has the rest.';
  let mine; for (let page = 1; !mine; page++) { const list = await call('GET', `/issues/${pr}/comments?per_page=100&page=${page}`); mine = list.find(c => c.body?.startsWith('<!-- shotpair -->') && c.user?.type === 'Bot'); if (list.length < 100) break; }
  return mine ? call('PATCH', `/issues/comments/${mine.id}`, { body }) : call('POST', `/issues/${pr}/comments`, { body });
}

if (process.argv[1] === import.meta.filename) {
  const e = process.env, dir = process.argv[2], report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
  if (e.GITHUB_STEP_SUMMARY) appendFileSync(e.GITHUB_STEP_SUMMARY, `### ${report.headline}\n\nDownload the report from the artifacts of this run.\n`);
  if (!e.SHOTPAIR_PR) console.log('Not a pull request, so no comment was posted.');
  else try { await publish({ dir, repo: e.GITHUB_REPOSITORY, pr: Number(e.SHOTPAIR_PR), token: e.SHOTPAIR_TOKEN, api: e.GITHUB_API_URL, server: e.GITHUB_SERVER_URL, run: `${e.GITHUB_SERVER_URL}/${e.GITHUB_REPOSITORY}/actions/runs/${e.GITHUB_RUN_ID}` }); console.log('Comment posted.'); }
  catch (err) { // Pull requests from forks get a read-only token: that is expected, the report is still in the artifacts.
    if (err.status === 403 || err.status === 404) console.log(`::notice::ShotPair could not comment (${err.message}). The report is in the artifacts.`); else { console.log(`::error::${err.message}`); process.exitCode = 1; } }
}
