#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { shotpair, VIEWPORTS } from './run.mjs';
import { summarize } from './report.mjs';
const HELP = `Usage: shotpair [options]

Builds two versions of your site and shows what changed on screen.

  --before <ref>      Git ref to compare from (default: main)
  --after <ref>       Git ref to compare to (default: HEAD, committed changes only)
  --paths </a,/b>     Pages to check. Default: follow links from /
  --max-pages <n>     Page limit when following links (default: 10)
  --viewports <list>  desktop, mobile (default: both)
  --root <folder>     Project folder inside the repository
  --install, --build, --start <command>   Override the detected commands
  --dist <folder>     Serve this built folder
  --out <folder>      Report folder (default: shotpair-report)
  --fail-on-problems  Exit with code 1 when the change adds errors`;
if (Number(process.versions.node.split(".")[0]) < 22) { console.error(`shotpair needs Node 22 or newer, this is ${process.version}.`); process.exit(2); }
try {
  const { values: v } = parseArgs({ options: { before: { type: 'string', default: 'main' }, after: { type: 'string', default: 'HEAD' }, paths: { type: 'string' }, 'max-pages': { type: 'string', default: '10' }, viewports: { type: 'string', default: 'desktop,mobile' },
    root: { type: 'string' }, install: { type: 'string' }, build: { type: 'string' }, start: { type: 'string' }, dist: { type: 'string' }, out: { type: 'string', default: 'shotpair-report' }, repo: { type: 'string', default: '.' }, 'fail-on-problems': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  if (v.help) { console.log(HELP); process.exit(0); }
  const list = s => s?.split(/[\n,]/).map(x => x.trim()).filter(Boolean), viewports = list(v.viewports), maxPages = Number(v['max-pages']);
  if (!viewports.length || viewports.some(x => !VIEWPORTS[x])) throw new Error('--viewports accepts desktop and mobile.');
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new Error('--max-pages must be a whole number above zero.');
  const { pages } = await shotpair({ ...v, repo: resolve(v.repo), out: resolve(v.out), paths: list(v.paths)?.map(p => p.startsWith('/') ? p : '/' + p), viewports, maxPages }, m => console.log(m));
  const s = summarize(pages); console.log(`\n${s.headline}`);
  for (const p of pages) if (p.state !== 'same' || p.problems.length) { console.log(`  ${p.path} (${p.state})`); for (const e of p.problems) console.log(`    problem: ${e}`); }
  console.log(`\nReport: ${resolve(v.out, 'index.html')}`); if (v['fail-on-problems'] && s.broken.length) process.exitCode = 1;
} catch (e) { console.error(`shotpair: ${e.message}`); process.exitCode = 2; }
