import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modFoldersInTree, hasModules, knownSources, isCatalogued, isSafeCandidate, renderChecklist, upsertIssue, TOPICS } from './discover.mjs'

test('mod folders come from hooks/hooks.json blobs, not node_modules', () => {
  const tree = [
    { path: 'hooks/hooks.json', type: 'blob' },
    { path: 'mods/band/hooks/hooks.json', type: 'blob' },
    { path: 'node_modules/x/hooks/hooks.json', type: 'blob' },
    { path: 'myhooks/hooks.json', type: 'blob' },
    { path: 'mods/pane/hooks', type: 'tree' },
  ]
  assert.deepEqual(modFoldersInTree(tree), ['', 'mods/band'])
  assert.deepEqual(modFoldersInTree(undefined), [])
})

test('a hooks.json is a mod when it has a modules key', () => {
  assert.equal(hasModules('{"modules":["./register.ts"]}'), true)
  assert.equal(hasModules('{"hooks":{"PreToolUse":[]}}'), false)
  assert.equal(hasModules('not json'), false)
})

test('catalogued sources are skipped, case-insensitively', () => {
  const known = knownSources([
    { source: { type: 'github', repo: 'Alice/Band', path: 'plugin' } },
    { source: { type: 'git', url: 'https://github.com/bob/pane.git' } },
    { source: { type: 'marketplace', marketplace: 'carol/market' } },
    { source: { type: 'marketplace', marketplace: 'Dave/Mods', plugin: 'a', path: 'mods/a' } },
    { source: { type: 'marketplace', marketplace: 'erin/market', plugin: 'p', repo: 'erin/code', path: 'p' } },
    { source: { type: 'hosted' } },
  ])
  assert.equal(isCatalogued({ repo: 'alice/band', path: 'plugin' }, known), true)
  assert.equal(isCatalogued({ repo: 'alice/band', path: 'other' }, known), false)
  assert.equal(isCatalogued({ repo: 'bob/pane', path: '' }, known), true)
  // A marketplace entry without `path` covers the whole marketplace repo...
  assert.equal(isCatalogued({ repo: 'carol/market', path: 'anything' }, known), true)
  // ...one with `path` covers only that folder: the marketplace's other mods are still found.
  assert.equal(isCatalogued({ repo: 'dave/mods', path: 'mods/a' }, known), true)
  assert.equal(isCatalogued({ repo: 'dave/mods', path: 'mods/b' }, known), false)
  assert.equal(isCatalogued({ repo: 'erin/code', path: 'p' }, known), true)
  assert.equal(isCatalogued({ repo: 'erin/code', path: 'q' }, known), false)
  assert.equal(isCatalogued({ repo: 'KROU4/claude-code-mod-showroom', path: 'mods/x/plugin' }, known), true)
})

test('entries with fields of the wrong type do not stop discovery', () => {
  const known = knownSources([
    { source: { type: 'github' } },
    { source: { type: 'github', repo: 5 } },
    { source: { type: 'git', url: null } },
    { source: { type: 'marketplace', marketplace: ['x'] } },
    { source: null },
    null,
    { source: { type: 'github', repo: 'ok/repo' } },
  ])
  assert.equal(isCatalogued({ repo: 'ok/repo', path: '' }, known), true)
})

test('odd repository names and paths are left out of the issue, and paths are URL-encoded', () => {
  const md = renderChecklist([
    { repo: 'alice/band', path: 'mods/a` @KROU4 [x](https://evil.example) `', stars: 1, description: '' },
    { repo: 'alice/band', path: 'mods/line\nbreak', stars: 1, description: '' },
    { repo: 'bad repo/x', path: '', stars: 1, description: '' },
    { repo: 'alice/band', path: 'mods/ok.v2', stars: 1, description: '' },
  ], { date: 'd', scanned: 1 })
  assert.ok(!md.includes('evil.example'), md)
  assert.ok(!md.includes('break'), md)
  assert.ok(!md.includes('bad repo'), md)
  assert.match(md, /\[alice\/band\]\(https:\/\/github\.com\/alice\/band\/tree\/HEAD\/mods\/ok\.v2\) · `mods\/ok\.v2`/)
  assert.equal(isSafeCandidate({ repo: 'a/b', path: '' }), true)
  assert.equal(isSafeCandidate({ repo: 'a/b', path: '-x/../y z' }), false)
})

test('the checklist escapes repository descriptions', () => {
  const md = renderChecklist([
    { repo: 'alice/band', path: 'mods/band', stars: 3, description: 'A band <img src=x onerror=alert(1)> [click](https://evil)' },
    { repo: 'bob/pane', path: '', stars: 0, description: '' },
  ], { date: '2026-10-20', scanned: 12 })
  assert.match(md, /Scanned 12 repositories on 2026-10-20/)
  assert.match(md, /- \[ \] \[alice\/band\]\(https:\/\/github\.com\/alice\/band\/tree\/HEAD\/mods\/band\) · `mods\/band` · ★3 — A band &lt;img/)
  assert.ok(!md.includes('<img'))
  assert.ok(md.includes('\\[click\\]'))
  assert.match(md, /- \[ \] \[bob\/pane\]\(https:\/\/github\.com\/bob\/pane\) · ★0$/m)
  assert.match(renderChecklist([], { date: 'd' }), /Nothing new this week/)
  assert.deepEqual(TOPICS, ['claude-code-mod', 'claude-code-mods', 'claude-mod'])
})

test('refresh retains checks by repository and exact folder', () => {
  const a = { repo: 'Alice/Band', path: 'mods/A', stars: 2, description: 'Old' }
  const b = { ...a, path: 'mods/a' }
  const removed = { ...a, path: 'removed' }
  const previousBody = renderChecklist([a, b, removed])
    .replace('- [ ] [Alice/Band](https://github.com/Alice/Band/tree/HEAD/mods/A)', '- [X] [Alice/Band](https://github.com/Alice/Band/tree/HEAD/mods/A)')
    .replace('- [ ] [Alice/Band](https://github.com/Alice/Band/tree/HEAD/removed)', '- [x] [Alice/Band](https://github.com/Alice/Band/tree/HEAD/removed)')
  const md = renderChecklist([b, { ...a, repo: 'alice/band', stars: 11, description: 'New' }, { ...a, path: '' }], { previousBody })
  assert.match(md, /^- \[x\] \[alice\/band\].*\/mods\/A\).*★11 — New$/m)
  assert.match(md, /^- \[ \] \[Alice\/Band\].*\/mods\/a\)/m)
  assert.match(md, /^- \[ \] \[Alice\/Band\]\(https:\/\/github\.com\/Alice\/Band\)/m)
  assert.equal((md.match(/^- \[x\]/gm) ?? []).length, 1)
  assert.doesNotMatch(md, /removed/)
})

test('ignores a lookalike row outside the generated block or with a different link', () => {
  const c = { repo: 'alice/band', path: 'mods/A' }
  const body = renderChecklist([c])
  const [header, checkbox] = body.split(/\n(?=- \[ \])/)
  const checked = checkbox.replace('[ ]', '[x]')
  for (const previousBody of [
    `${header}\nUnrelated notes:\n\`\`\`md\n${checked}\n\`\`\``,
    `${header}\n${checked.replace('github.com', 'example.com')}`,
    `${header}\n${checked.replace('/tree/HEAD/mods/A', '/tree/HEAD/mods/B')}`,
  ]) {
    assert.equal(renderChecklist([c], { previousBody }), body)
  }
})

test('upsert reads the bot issue and preserves checks without copying a human issue', async t => {
  const repo = 'owner/showroom'
  const c = { repo: 'alice/band', path: '' }
  const checked = renderChecklist([c]).replace('[ ]', '[x]')
  const human = { number: 10, title: 'Mods found this week', user: { login: 'someone' }, body: checked }
  const bot = { ...human, number: 25, user: { login: 'github-actions[bot]' } }
  let issues = [human, bot]
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const { pathname, searchParams } = new URL(url)
    assert.equal(new URL(url).origin, 'https://api.github.com')
    const base = `/repos/${repo}`
    if (pathname.startsWith(`${base}/labels/`) && opts.method === 'GET') return Response.json({})
    if (pathname === `${base}/issues` && opts.method === 'GET') {
      assert.equal(searchParams.get('labels'), 'discovery')
      return Response.json(issues)
    }
    assert.ok(pathname === `${base}/issues/25` || pathname === `${base}/issues`, pathname)
    writes.push({ method: opts.method, pathname, ...JSON.parse(opts.body) })
    return Response.json({ number: 26 })
  })
  assert.equal(await upsertIssue(repo, [c]), 25)
  issues = [human]
  assert.equal(await upsertIssue(repo, [c]), 26)
  assert.deepEqual(writes.map(({ method, pathname }) => [method, pathname]), [
    ['PATCH', `/repos/${repo}/issues/25`],
    ['POST', `/repos/${repo}/issues`],
  ])
  assert.match(writes[0].body, /^- \[x\]/m)
  assert.match(writes[1].body, /^- \[ \]/m)
})
