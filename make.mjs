#!/usr/bin/env node
// Regenerates the PR's images. For each scenario it exports the stated commit with `git archive`,
// writes a workspace LOOP.md, runs that commit's real loop commands (`state.mjs bootstrap`, `tick`)
// against a made-up GitHub (fake-gh.mjs + fixtures.json via GH_BIN) under a temp MY_DAY_HOME, and
// captures that commit's real dashboard in Chrome. Nothing in an image is typed by hand: counts,
// queries and the matrix are read back from `state.mjs list --json` and the fake's call log.
//   node pr-assets/make.mjs            (or pr-assets/make.sh, which installs Playwright first)
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = execFileSync('git', ['-C', HERE, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const BEFORE = '52c07d1'; // main (upstream)
const AFTER = '37f5ade'; // feat/mine-by-setting
const PORT = Number(process.env.MAKE_PORT_BASE ?? 4760); // one port per scenario, 4760 … 4763
const fx = JSON.parse(readFileSync(join(HERE, 'fixtures.json'), 'utf8'));

// `expect`: which fixture PRs the run must track, decided from the fixture alone (not from the code
// under test). A run that tracks anything else fails the script, so an image can't show a wrong board.
const mineAssigned = (p) => p.assignees.includes(fx.me);
const mineAuthored = (p) => p.author === fx.me;
const unassigned = (p) => p.assignees.length === 0;
const SCENARIOS = [
  { key: 'before-both', commit: BEFORE, mineBy: 'both', expect: mineAssigned }, // main ignores mineBy
  { key: 'after-default', commit: AFTER, mineBy: null, expect: mineAssigned },
  { key: 'after-both', commit: AFTER, mineBy: 'both', expect: (p) => mineAuthored(p) || mineAssigned(p) },
  { key: 'after-author-unassigned', commit: AFTER, mineBy: 'author, unassigned', expect: (p) => mineAuthored(p) || unassigned(p) },
];
const ext = (p) => `github:${p.repo}#${p.number}`;

const portFree = (port) => new Promise((ok) => {
  const s = createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true)));
  s.listen(port, '127.0.0.1');
});
for (const i of SCENARIOS.keys()) if (!(await portFree(PORT + i))) throw new Error(`port ${PORT + i} is in use (MAKE_PORT_BASE moves the range)`);

const tmp = mkdtempSync(join(tmpdir(), 'myday-pr-assets-'));
const checkouts = {};
function checkout(commit) {
  if (checkouts[commit]) return checkouts[commit];
  const dir = join(tmp, `src-${commit}`);
  mkdirSync(dir);
  execFileSync('sh', ['-c', `git -C "${REPO}" archive ${commit} | tar -x -C "${dir}"`]);
  return (checkouts[commit] = dir);
}

const loopMd = (mineBy) => `---\nforge: github\ntracker: none\ngroup: acme/\n${mineBy ? `mineBy: ${mineBy}\n` : ''}---\n# Loop\n## Files\n`;

// One scenario: the real CLI of `commit` on a fresh workspace and machine home.
const stops = []; // every started dashboard, stopped in the finally below even when a run fails
async function run(sc, i) {
  const src = checkout(sc.commit);
  const root = join(tmp, sc.key);
  const dir = join(root, 'acme', '.my-day'); // workspace "acme"
  const home = join(root, 'home');
  mkdirSync(dir, { recursive: true });
  mkdirSync(home);
  writeFileSync(join(dir, 'LOOP.md'), loopMd(sc.mineBy));
  writeFileSync(join(home, 'SETTINGS.md'), `---\nport: ${PORT + i}\n---\n`);
  const ghLog = join(root, 'gh.log');
  writeFileSync(ghLog, '');
  const env = { ...process.env, MY_DAY_HOME: home, GH_BIN: join(HERE, 'fake-gh.mjs'), FAKE_GH_LOG: ghLog, NODE_NO_WARNINGS: '1' };
  delete env.MY_DAY_DIR;
  const state = (...a) => execFileSync(process.execPath, [join(src, 'skills/loop/bin/state.mjs'), ...a], { cwd: join(root, 'acme'), env, encoding: 'utf8' });
  stops.push(() => state('server', 'stop'));
  const boot = JSON.parse(state('bootstrap', '--new-session'));
  const tick = JSON.parse(state('tick'));
  if (tick.sync?.error) throw new Error(`${sc.key}: sync failed: ${tick.sync.error}`);
  const tracked = JSON.parse(state('list', '--type', 'mr', '--json')).map((m) => m.ext_key);
  const want = fx.pulls.filter(sc.expect).map(ext);
  if ([...tracked].sort().join() !== [...want].sort().join()) throw new Error(`${sc.key}: tracked [${tracked}] but the fixture says [${want}]`);
  const queries = readFileSync(ghLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((q) => !q.search.includes('review-requested'));
  return { ...sc, src, home, url: boot.server.url, tracked, queries, loopMd: loopMd(sc.mineBy) };
}

const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const b64 = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`;

const CSS = `
*{box-sizing:border-box} body{margin:0;background:#fff;color:#1f2328;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
main{width:900px;padding:20px}
h1{font-size:19px;line-height:1.3;margin:0 0 4px} .sub{color:#59636e;margin:0 0 16px}
code,pre{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.row{border:1px solid #d1d9e0;border-radius:8px;overflow:hidden;margin-top:14px}
.head{display:flex;align-items:center;gap:10px;padding:9px 12px;background:#f6f8fa;border-bottom:1px solid #d1d9e0}
.tag{font-weight:700;font-size:11px;letter-spacing:.06em;padding:2px 8px;border-radius:999px;color:#fff}
.tag.before{background:#cf222e}.tag.after{background:#1a7f37}
.head b{font-size:15px}.head .commit{color:#59636e}.head .count{margin-left:auto;font-weight:600}
.count.bad{color:#cf222e}.count.good{color:#1a7f37}
.meta{display:flex;gap:18px;padding:8px 12px;border-bottom:1px solid #d1d9e0;color:#59636e;font-size:12px}
.meta code{color:#1f2328}
.shot{display:block;width:100%;padding:12px 12px 14px}
.foot{color:#59636e;font-size:12px;margin:12px 0 0}
table{border-collapse:collapse;width:100%;margin-top:12px} th,td{border:1px solid #d1d9e0;padding:6px 9px;text-align:left;vertical-align:top}
th{background:#f6f8fa;font-size:12px} th small{display:block;font-weight:400;color:#59636e}
td.c,th.c{text-align:center} .yes{color:#1a7f37;font-weight:700}.no{color:#b1bac4}
tr.sum td{background:#f6f8fa;font-weight:600} .q{font-weight:400;color:#59636e;font-size:11px;display:block}
.who{color:#59636e;font-size:12px}
`;

const page_ = (body) => `<!doctype html><meta charset="utf-8"><style>${CSS}</style><main>${body}</main>`;
const mineTotal = fx.pulls.filter((p) => p.author === fx.me).length;
const queryLine = (r) => r.queries.map((q) => `<code>${esc(q.search.replace('is:pr is:open ', ''))}</code> → ${q.hits}`).join(' &nbsp;·&nbsp; ');
const setting = (r) => (r.mineBy ? `mineBy: ${r.mineBy}` : 'no mineBy (default)');

function row(r, kind, shot) {
  const mine = r.tracked.filter((ext) => fx.pulls.some((p) => p.author === fx.me && ext === `github:${p.repo}#${p.number}`)).length;
  return `<div class="row">
  <div class="head"><span class="tag ${kind}">${kind.toUpperCase()}</span><b>${kind === 'before' ? 'main' : 'this branch'}</b><code class="commit">${r.commit}</code>
    <span class="count ${mine ? 'good' : 'bad'}">the loop sees ${mine} of my ${mineTotal} open PRs</span></div>
  <div class="meta"><span>LOOP.md: <code>forge: github · group: acme/ · ${esc(setting(r))}</code></span><span>asked GitHub: ${queryLine(r)}</span></div>
  <img class="shot" src="${b64(shot)}">
</div>`;
}

const out = (name) => join(HERE, name);
const results = [];
const browser = await chromium.launch(process.env.PW_CHANNEL === '' ? {} : { channel: process.env.PW_CHANNEL ?? 'chrome' });
try {
  for (const [i, sc] of SCENARIOS.entries()) results.push(await run(sc, i));

  // The real dashboard of each scenario: the loop view (MR board), as the README shows it.
  const look = { deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce', locale: 'en-GB', timezoneId: 'Europe/Budapest' };
  const openBoard = async (r, height) => {
    const ctx = await browser.newContext({ ...look, viewport: { width: 1180, height } });
    const page = await ctx.newPage();
    await page.goto(`${r.url}/#loop`);
    const board = page.getByRole('dialog', { name: 'Loop' }).locator('#mrs');
    await board.locator('[data-lane]').first().waitFor();
    // A lane shows a few cards and a "Show N more" button: open them all, so no tracked PR is hidden.
    for (const more of await board.getByRole('button', { name: /^Show \d+ more/ }).all()) await more.click();
    await page.evaluate(() => document.fonts.ready);
    return { ctx, page, board };
  };
  for (const r of results) {
    // The loop view scrolls inside the window: measure the board, then open a window that tall.
    const probe = await openBoard(r, 2400);
    const box = await probe.board.boundingBox();
    await probe.ctx.close();
    const { ctx, page, board } = await openBoard(r, Math.max(420, Math.ceil(box.y + box.height) + 32));
    // The board only: no header clock or working-hours badge, so a rerun gives the same pixels.
    r.boardShot = out(`dashboard-${r.key}.png`);
    await board.screenshot({ path: r.boardShot });
    await ctx.close();
  }
  // The default must behave exactly as main: the two boards are the same pixels, or the script fails.
  const same = (a, b) => readFileSync(a).equals(readFileSync(b));
  const byKey = Object.fromEntries(results.map((r) => [r.key, r]));
  if (!same(byKey['before-both'].boardShot, byKey['after-default'].boardShot)) throw new Error('the default board on this branch differs from main');

  const by = Object.fromEntries(results.map((r) => [r.key, r]));
  const compose = await browser.newContext({ viewport: { width: 940, height: 600 }, deviceScaleFactor: 2 });
  const render = async (html, file) => {
    const page = await compose.newPage();
    await page.setContent(html);
    await page.locator('main').screenshot({ path: out(file) });
    await page.close();
  };

  // 1. Before / after: same made-up GitHub, same LOOP.md, only the commit differs.
  await render(page_(`
    <h1>GitHub PRs I opened but did not assign to myself: invisible to the loop before, tracked after</h1>
    <p class="sub">Same GitHub org, same <code>LOOP.md</code> (<code>mineBy: both</code>); only the my-day commit differs. Below: the dashboard's merge request board after one <code>state.mjs tick</code>.</p>
    ${row(by['before-both'], 'before', by['before-both'].boardShot)}
    ${row(by['after-both'], 'after', by['after-both'].boardShot)}
    <p class="foot">Inputs are made up: org <code>acme</code> with ${fx.pulls.length} open PRs, served by a fake <code>gh</code> (<code>pr-assets/fake-gh.mjs</code>). Outputs are real: each commit's own CLI and dashboard, captured by <code>pr-assets/make.sh</code>.</p>`), 'mine-by-before-after.png');

  // 2. Which PRs each setting tracks, read back from `state.mjs list --type mr --json`.
  const cols = [by['before-both'], by['after-default'], by['after-both'], by['after-author-unassigned']];
  const cell = (r, p) => (r.tracked.includes(`github:${p.repo}#${p.number}`) ? '<td class="c yes">● tracked</td>' : '<td class="c no">–</td>');
  const who = (p) => (p.author === fx.me ? 'me' : p.author);
  await render(page_(`
    <h1>Which open PRs the loop tracks, per <code>mineBy</code></h1>
    <p class="sub">Rows: the made-up org's open PRs. Columns: what <code>state.mjs list --type mr</code> holds after a tick. The default is unchanged; a PR matching several terms is tracked once.</p>
    <table>
      <tr><th>Open PR on GitHub</th><th>author</th><th>assignee</th>
        ${cols.map((r) => `<th class="c">${r.commit === BEFORE ? 'main' : 'this branch'} <code>${r.commit}</code><small>${esc(setting(r))}</small></th>`).join('')}</tr>
      ${fx.pulls.map((p) => `<tr><td><code>${p.repo}#${p.number}</code><br><span class="who">${esc(p.title)}</span></td><td>${esc(who(p))}</td><td>${p.assignees.map((a) => esc(a === fx.me ? 'me' : a)).join(', ') || '<span class="no">nobody</span>'}</td>${cols.map((r) => cell(r, p)).join('')}</tr>`).join('')}
      <tr class="sum"><td colspan="3">MR items tracked<span class="q">search queries sent to GitHub → hits</span></td>${cols.map((r) => `<td class="c">${r.tracked.length}<span class="q">${r.queries.map((q) => `${esc(q.search.replace('is:pr is:open ', '').replace(' org:acme', ''))} → ${q.hits}`).join('<br>')}</span></td>`).join('')}</tr>
    </table>
    <p class="foot">Inputs are made up (fake <code>gh</code>, <code>pr-assets/fixtures.json</code>); every cell comes from the real CLI at the commit in its column.</p>`), 'mine-by-settings.png');

  writeFileSync(out('evidence.json'), `${JSON.stringify(results.map(({ key, commit, mineBy, loopMd, queries, tracked }) => ({ scenario: key, commit, mineBy, loopMd, searches: queries, tracked })), null, 2)}\n`);
  for (const r of results) console.log(`${r.key.padEnd(26)} ${r.commit}  ${setting(r).padEnd(28)} tracked ${r.tracked.length}`);

  // PR.md quotes the fixture's make-up: keep it in step with fixtures.json.
  const prMd = readFileSync(out('PR.md'), 'utf8');
  const bots = fx.pulls.filter((p) => p.author.endsWith('[bot]')).length;
  const others = fx.pulls.filter((p) => !mineAuthored(p) && !p.author.endsWith('[bot]')).length;
  const claims = [`${fx.pulls.length} open PRs`, `${fx.pulls.filter(mineAuthored).length} opened by me`, `${bots} from a dependency bot`, `${others} opened by and assigned to a teammate`];
  const missing = claims.filter((c) => !prMd.includes(c));
  if (missing.length) throw new Error(`PR.md does not say: ${missing.join('; ')}`);
} finally {
  await browser.close();
  for (const stop of stops) try { stop(); } catch {}
  rmSync(tmp, { recursive: true, force: true });
}
