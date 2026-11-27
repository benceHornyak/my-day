#!/usr/bin/env node
// Before/after proof for the two T3 Code PRs. Made-up data only (the repo's own e2e seed), real code:
// each commit is exported with `git archive` and its own dashboard server / state CLI is run.
//   node make.mjs <repo> <playwright-module-dir>
// PR A (feat/t3-host): main 52c07d1 vs A — the loop's header, and two `watch` processes at once.
// PR B (feat/t3-runner): A vs B — the agents panel and health strip for a worker that is a T3 thread.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [REPO, PW_DIR] = process.argv.slice(2);
const OUT = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(PW_DIR, 'package.json'))('@playwright/test');
const C = { main: '52c07d1', A: process.env.A_SHA, B: process.env.B_SHA };
if (!C.A || !C.B) throw new Error('set A_SHA and B_SHA');

const tmp = mkdtempSync(join(tmpdir(), 'myday-t3-proof-'));
const src = {};
for (const [k, sha] of Object.entries(C)) {
  src[k] = join(tmp, `src-${k}`);
  mkdirSync(src[k]);
  execFileSync('sh', ['-c', `git -C "${REPO}" archive ${sha} | tar -x -C "${src[k]}"`]);
}
const free = (port) => new Promise((ok) => { const s = createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))); s.listen(port, '127.0.0.1'); });
const PORT = 4790;
if (!(await free(PORT))) throw new Error(`port ${PORT} is in use`);

// One made-up loop, `studio`, from B's seed: its session is a T3 Code thread and its worker is a
// T3 thread waiting for an answer. Every commit's server reads the very same files.
const { seedDemo } = await import(pathToFileURL(join(src.B, 'skills/loop/e2e/seed.mjs')));
const seeded = seedDemo(join(tmp, 'data'), { only: ['studio'] });

const browser = await chromium.launch({ channel: 'chrome' });
const look = { deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce', locale: 'en-GB', timezoneId: 'UTC', viewport: { width: 1280, height: 900 } };
const shots = {};
async function capture(k) {
  const ctl = await import(pathToFileURL(join(src[k], 'skills/loop/lib/serverctl.mjs')));
  const { url } = await ctl.start(seeded.home, { port: PORT });
  try {
    const ctx = await browser.newContext(look);
    const page = await ctx.newPage();
    await page.goto(url);
    await page.getByRole('banner').waitFor();
    await page.evaluate(() => document.fonts.ready);
    shots[`${k}-header`] = join(tmp, `${k}-header.png`);
    await page.getByRole('banner').screenshot({ path: shots[`${k}-header`] });
    shots[`${k}-strip`] = join(tmp, `${k}-strip.png`);
    // The strip and what follows it (B adds a "waiting for your answer" line right after the nav).
    await page.getByRole('navigation', { name: 'Overview' }).locator('xpath=..').screenshot({ path: shots[`${k}-strip`] });
    await page.goto(`${url}/#loop`);
    const agents = page.locator('#agents');
    await agents.waitFor();
    shots[`${k}-agents`] = join(tmp, `${k}-agents.png`);
    await agents.screenshot({ path: shots[`${k}-agents`] });
    await ctx.close();
  } finally {
    await ctl.stop(seeded.home);
  }
}
for (const k of ['main', 'A', 'B']) await capture(k);

// Two `watch` processes on one loop, then one dashboard click: what each prints.
async function twoWatches(k) {
  const ws = join(tmp, `watch-${k}`);
  mkdirSync(join(ws, '.my-day'), { recursive: true });
  writeFileSync(join(ws, '.my-day/LOOP.md'), '---\nforge: none\n---\n# Loop\n## Files\n');
  const env = { ...process.env, MY_DAY_HOME: join(tmp, `home-${k}`), NODE_NO_WARNINGS: '1' };
  for (const key of Object.keys(env)) if (key === 'CLAUDE_CODE_ENTRYPOINT' || key.startsWith('T3CODE_') || key === 'T3_BIN') delete env[key];
  const sm = join(src[k], 'skills/loop/bin/state.mjs');
  const state = (...a) => execFileSync(process.execPath, [sm, ...a], { cwd: ws, env, encoding: 'utf8' });
  state('event', '-', 'note', 'proof workspace'); // creates the store
  const start = () => { const p = spawn(process.execPath, [sm, 'watch', '--interval', '100'], { cwd: ws, env }); p.out = ''; p.stdout.on('data', (d) => { p.out += d; }); return p; };
  const first = start();
  await new Promise((ok) => setTimeout(ok, 800));
  const second = start();
  await new Promise((ok) => setTimeout(ok, 1500));
  state('event', '-', 'dashboard-pause', 'loop paused from the dashboard');
  await new Promise((ok) => setTimeout(ok, 1500));
  for (const p of [first, second]) p.kill('SIGTERM');
  await new Promise((ok) => setTimeout(ok, 300));
  const lines = (p) => p.out.trim().split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); return j.kind === 'watch-replaced' ? '{"kind":"watch-replaced"}' : JSON.stringify({ kind: j.kind, message: j.message }); });
  return { first: lines(first), second: lines(second) };
}
const watches = { main: await twoWatches('main'), A: await twoWatches('A') };
const before = watches.main, after = watches.A;
if (!(before.first.length === 1 && before.second.length === 1)) throw new Error(`main: expected both watches to report the click, got ${JSON.stringify(before)}`);
if (!(after.first.length === 1 && after.first[0].includes('watch-replaced') && after.second.length === 1 && after.second[0].includes('dashboard-pause'))) throw new Error(`A: expected takeover, got ${JSON.stringify(after)}`);

// Compose labelled before/after images.
const b64 = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
const CSS = `body{margin:0;background:#fff;color:#1f2328;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
main{width:900px;padding:16px} h1{font-size:17px;margin:0 0 4px} p.sub{color:#59636e;margin:0 0 10px}
.row{border:1px solid #d1d9e0;border-radius:8px;overflow:hidden;margin-top:12px}
.head{display:flex;gap:10px;align-items:center;padding:8px 12px;background:#f6f8fa;border-bottom:1px solid #d1d9e0}
.tag{font-weight:700;font-size:11px;letter-spacing:.06em;padding:2px 8px;border-radius:999px;color:#fff}.before{background:#cf222e}.after{background:#1a7f37}
.head code{color:#59636e;font:12px ui-monospace,Menlo,monospace} .note{margin-left:auto;font-weight:600}
img{display:block;width:100%} .foot{color:#59636e;font-size:12px;margin-top:10px}`;
const row = (kind, label, sha, note, img) => `<div class="row"><div class="head"><span class="tag ${kind}">${kind.toUpperCase()}</span><b>${label}</b><code>${sha}</code><span class="note">${note}</span></div><img src="${b64(img)}"></div>`;
const compose = await browser.newContext({ viewport: { width: 940, height: 600 }, deviceScaleFactor: 2 });
async function render(file, html) {
  const p = await compose.newPage();
  await p.setContent(`<!doctype html><meta charset="utf-8"><style>${CSS}</style><main>${html}</main>`);
  await p.locator('main').screenshot({ path: join(OUT, file) });
  await p.close();
}
const foot = 'Made-up loop from the repo\'s e2e seed; each panel is that commit\'s own dashboard server on the same files.';
await render('A-header.png', `<h1>The loop's session is a T3 Code thread: the dashboard can take you back to it</h1><p class="sub">Same made-up loop <code>studio</code>, same state files; only the my-day commit differs.</p>
  ${row('before', 'main', C.main, 'no way back to the loop', shots['main-header'])}
  ${row('after', 'feat/t3-host', C.A, '“Loop thread” opens it', shots['A-header'])}<p class="foot">${foot}</p>`);
await render('B-agents.png', `<h1>A worker that is a T3 Code thread, waiting for your answer</h1><p class="sub">Same made-up loop and run (<code>runner: t3</code>); only the my-day commit differs.</p>
  ${row('before', 'feat/t3-host', C.A, 'a run, nothing to open', shots['A-agents'])}
  ${row('after', 'feat/t3-runner', C.B, 'needs you · answer in its thread', shots['B-agents'])}<p class="foot">${foot}</p>`);
await render('B-strip.png', `<h1>The health strip says a worker waits for you</h1>
  ${row('before', 'feat/t3-host', C.A, '', shots['A-strip'])}
  ${row('after', 'feat/t3-runner', C.B, '', shots['B-strip'])}<p class="foot">${foot}</p>`);
await compose.close();
await browser.close();

const fmt = (w) => `watch #1 (started first):\n${w.first.map((l) => `  ${l}`).join('\n') || '  (nothing)'}\nwatch #2 (started 0.8 s later):\n${w.second.map((l) => `  ${l}`).join('\n') || '  (nothing)'}`;
writeFileSync(join(OUT, 'A-watch.txt'), `Two \`state.mjs watch\` on one loop, then one dashboard click (pause):\n\nBEFORE main ${C.main}\n${fmt(before)}\n\nAFTER feat/t3-host ${C.A}\n${fmt(after)}\n`);
console.log(readFileSync(join(OUT, 'A-watch.txt'), 'utf8'));
rmSync(tmp, { recursive: true, force: true });
