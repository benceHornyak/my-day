#!/usr/bin/env node
// A stand-in for `gh` (GH_BIN) that answers `gh api …` from fixtures.json: a made-up GitHub with
// one org. It evaluates the search qualifiers it is sent (author:@me, assignee:@me, no:assignee,
// org:, repo:, …) against the fixture PRs, so the same fake serves any version of the code, and it
// fails loudly on anything it does not know. Every call is appended to $FAKE_GH_LOG.
import { appendFileSync, readFileSync } from 'node:fs';

const fx = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const args = process.argv.slice(2);
const die = (m) => { console.error(`fake gh: ${m}`); process.exit(1); };
const log = (o) => process.env.FAKE_GH_LOG && appendFileSync(process.env.FAKE_GH_LOG, `${JSON.stringify(o)}\n`);
if (args[0] !== 'api') die(`only \`api\` is faked, got ${args[0]}`);

const sha = (p) => `${p.number}`.padStart(7, 'c0ffee0');
const find = (repo, n) => fx.pulls.find((p) => p.repo === repo && p.number === Number(n)) ?? die(`no PR ${repo}#${n}`);
const full = (p) => ({
  number: p.number, title: p.title, state: 'open', merged: false, draft: false,
  html_url: `https://github.com/${p.repo}/pull/${p.number}`,
  user: { login: p.author }, assignees: p.assignees.map((login) => ({ login })),
  base: { ref: 'main' }, head: { ref: p.branch, sha: sha(p) },
  updated_at: '2026-11-20T09:00:00Z', mergeable_state: p.mergeable_state, requested_reviewers: [],
});

// One search qualifier → a predicate on a fixture PR.
function qualifier(t) {
  const me = fx.me;
  if (t === 'is:pr' || t === 'is:open' || t === 'draft:false') return () => true;
  if (t === 'assignee:@me') return (p) => p.assignees.includes(me);
  if (t === 'author:@me') return (p) => p.author === me;
  if (t === 'no:assignee') return (p) => p.assignees.length === 0;
  if (t === 'review-requested:@me') return () => false; // nobody asked for my review in this fixture
  if (t.startsWith('org:')) return (p) => p.repo.startsWith(`${t.slice(4)}/`);
  if (t.startsWith('repo:')) return (p) => p.repo === t.slice(5);
  die(`unknown search qualifier ${t}`);
}

function answer(endpoint) {
  if (endpoint === 'user') return { login: fx.me };
  let m;
  if ((m = endpoint.match(/^search\/issues\?q=([^&]+)&per_page=100$/))) {
    const tests = m[1].split('+').map(qualifier);
    const hits = fx.pulls.filter((p) => tests.every((t) => t(p)));
    log({ search: m[1].replaceAll('+', ' '), hits: hits.length });
    return { total_count: hits.length, items: hits.map((p) => ({ number: p.number, title: p.title, repository_url: `https://api.github.com/repos/${p.repo}`, html_url: full(p).html_url })) };
  }
  if ((m = endpoint.match(/^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/))) return full(find(m[1], m[2]));
  if ((m = endpoint.match(/^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/reviews\?per_page=100$/)))
    return find(m[1], m[2]).approvedBy.map((login) => ({ user: { login }, state: 'APPROVED', submitted_at: '2026-11-19T15:00:00Z' }));
  if ((m = endpoint.match(/^repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/check-runs\?per_page=100$/))) {
    const p = fx.pulls.find((x) => x.repo === m[1] && sha(x) === m[2]) ?? die(`no commit ${m[2]}`);
    return { check_runs: [{ name: 'ci', status: 'completed', conclusion: p.checks }] };
  }
  if (endpoint === 'graphql') {
    const f = Object.fromEntries(args.filter((a) => /^(owner|name|number)=/.test(a)).map((a) => a.split('=')));
    const p = find(`${f.owner}/${f.name}`, f.number);
    const nodes = Array.from({ length: p.threads }, (_, i) => ({
      id: `T${p.number}-${i}`, isResolved: false, path: 'src/retry.ts', line: 10 + i,
      comments: { totalCount: 1, nodes: [{ databaseId: p.number * 100 + i, body: 'Can this share the backoff helper?', author: { login: 'alex' } }] },
    }));
    return { data: { repository: { pullRequest: { reviewThreads: { nodes } } } } };
  }
  die(`no answer for ${endpoint}`);
}

console.log(JSON.stringify(answer(args[1])));
