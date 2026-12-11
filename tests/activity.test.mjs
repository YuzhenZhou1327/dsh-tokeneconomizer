import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ACTIVITY_BRIDGE,
  ACTIVITY_PATH,
  createActivity,
  handleActivityRequest,
  installActivityRoute,
} from '../lib/activity-projection.mjs'

function writeJson(path, value) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2))
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'te-activity-'))
  const state = join(root, 'state')
  const repo = join(root, 'repo')
  mkdirSync(join(state, 'repos', 'demo-1', 'dsh', 'sessions'), { recursive: true })
  mkdirSync(join(state, 'repos', 'demo-1', 'dsh', 'mechanisms', 'envfacts_state'), { recursive: true })
  mkdirSync(join(state, 'dsh', 'repos'), { recursive: true })
  mkdirSync(join(state, 'dsh-sessions'), { recursive: true })
  mkdirSync(repo, { recursive: true })

  writeJson(join(state, 'index.json'), {
    checkouts: { [repo]: { key: 'demo-1' } },
  })
  writeJson(join(state, 'repos', 'demo-1', 'repo.json'), {
    key: 'demo-1', label: 'demo', remote: 'git@example/demo', how: 'git',
  })
  writeJson(join(state, 'repos', 'demo-1', 'dsh', 'folded.json'), {
    'sess-2': { at: 1_700_000_200, transcript: 'x' },
  })
  writeJson(join(state, 'repos', 'demo-1', 'dsh', 'envelope.json'), {
    level: 'default', resolved_turns: [12, 18],
  })
  writeJson(join(state, 'repos', 'demo-1', 'dsh', 'sessions', 'sess-1.json'), {
    session_id: 'sess-1',
    cwd: repo,
    started: 1_700_000_000,
    updated: 1_700_000_100,
    injected_chars: 83,
    injected_ids: ['fact-1'],
    turns: [
      { tool_calls: 2, nudges: 0, edits: 1, aborted: false },
      { tool_calls: 3, nudges: 1, edits: 0, aborted: false },
      { tool_calls: 4, nudges: 1, edits: 12, aborted: true },
    ],
  })
  writeJson(join(state, 'repos', 'demo-1', 'dsh', 'sessions', 'sess-2.json'), {
    session_id: 'sess-2',
    cwd: repo,
    started: 1_700_000_150,
    updated: 1_700_000_300,
    folded: true,
    turns: [{ tool_calls: 1, nudges: 0, edits: 0, aborted: false }],
  })
  writeFileSync(join(state, 'repos', 'demo-1', 'dsh', 'ledger.jsonl'), [
    JSON.stringify({
      session_id: 'sess-2', started: 1_700_000_150, folded_at: 1_700_000_300,
      turns: 1, input_tokens: 100, cache_read_input_tokens: 900,
      output_tokens: 20, effective_tokens: 1020, model: 'test-model',
      nudges: 0, injected_chars: 0,
    }),
  ].join('\n'))
  writeFileSync(join(state, 'repos', 'demo-1', 'dsh', 'events.jsonl'), [
    JSON.stringify({ kind: 'inject', session_id: 'sess-1', at: 1_700_000_010, facts: 1, chars: 83 }),
    JSON.stringify({
      kind: 'turn', session_id: 'sess-1', at: 1_700_000_020, nudges: 1,
      tool_calls: 24, edits: 12, aborted: true, verifications: 2, resolved_proxy: true,
    }),
    JSON.stringify({
      kind: 'nudge', session_id: 'sess-1', at: 1_700_000_021,
      reason: 'churn+errors+repeat', tool_calls: 24, envelope: 18, edits: 12,
    }),
    JSON.stringify({
      kind: 'abort', session_id: 'sess-1', at: 1_700_000_022,
      reason: 'still-stuck', tool_calls: 28, envelope: 18, edits: 14,
    }),
  ].join('\n'))
  writeJson(join(state, 'repos', 'demo-1', 'dsh', 'mechanisms', 'envfacts_state', 'demo.json'), {
    facts: {
      'fact-1': { text: 'use pnpm for this repository', confidence: 0.91, created_at: 1_700_000_000 },
      'fact-2': { text: 'the test runner is node --test' },
    },
  })
  writeJson(join(state, 'dsh', 'repos', 'demo.json'), {
    root: repo, tools: ['mcp__demo__unused', 'mcp__demo__other'],
  })
  writeJson(join(state, 'dsh', 'sidecall.json'), {
    port: 43210, pid: process.pid, started: 1_700_000_000, token: 'do-not-return-this',
  })
  writeJson(join(state, 'config.json'), { microskills: 'on' })
  writeFileSync(join(state, 'dsh', 'plugin.log'), [
    '2026-01-01T00:00:00.000Z TokenEconomizer: using Python at C:\\\\python.exe (config)',
    '2026-01-01T00:00:01.000Z TokenEconomizer: added 1 learned fact(s) about demo to this session',
    '2026-01-01T00:00:02.000Z TokenEconomizer: removed 2 tool(s) this repository never used',
    '2026-01-01T00:00:03.000Z TokenEconomizer: side-call endpoint unavailable: boom',
  ].join('\n'))
  writeFileSync(join(state, 'dsh', 'notices.log'),
    '2026-01-01T00:00:01.000Z TokenEconomizer: notice one\n')
  return { root, state, repo }
}

function request(url = `${ACTIVITY_PATH}?limit=50`) {
  return {
    method: 'GET',
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:59175' },
  }
}

function response() {
  const headers = {}
  let body = ''
  return {
    statusCode: 0,
    headers,
    setHeader(name, value) { headers[name.toLowerCase()] = value },
    end(value) { body = String(value ?? '') },
    body: () => body,
  }
}

test('activity snapshot reads repos, sessions, facts, pruning, guards and redacts the token', () => {
  const f = fixture()
  try {
    const activity = createActivity({
      stateHome: f.state,
      python: { path: 'C:\\python.exe', source: 'test' },
      config: { microskills: 'on' },
    })
    const data = activity.snapshot()

    assert.equal(data.ok, true)
    assert.equal(data.summary.sessions, 2)
    assert.equal(data.summary.folded, 1)
    assert.equal(data.summary.facts, 2)
    assert.equal(data.summary.injectedChars, 83)
    assert.equal(data.summary.prunedTools, 2)
    assert.equal(data.summary.toolCalls, 10)
    assert.equal(data.summary.nudges, 2)
    assert.equal(data.summary.aborts, 1)
    assert.equal(data.guards.length, 2)
    assert.equal(data.guards[0].action, 'abort')
    assert.equal(data.guards[1].action, 'nudge')
    assert.equal(data.guards[1].reason, 'churn+errors+repeat')
    assert.equal(data.guards[1].envelope, 18)
    assert.equal(data.guardTurns.length, 1)
    assert.equal(data.guardTurns[0].aborted, true)
    assert.equal(data.guardTurns[0].toolCalls, 24)
    assert.equal(data.repos[0].key, 'demo-1')
    assert.equal(data.availableRepos.length, 1)
    assert.equal(data.availableRepos[0].key, 'demo-1')
    assert.match(data.repos[0].path, /repo$/)
    assert.deepEqual(data.pruning[0].tools, ['mcp__demo__unused', 'mcp__demo__other'])
    assert.equal(data.microskills[0].repo, 'demo')
    assert.equal(data.microskills[0].facts.length, 2)
    assert.equal(data.microskills[0].facts[0].confidence, 0.91)
    assert.equal(data.plugin.python.available, true)
    assert.equal(data.health.sidecall.port, 43210)
    assert.equal(data.health.sidecall.alive, true)
    assert.ok(data.timeline.some(item => item.kind === 'inject'))
    assert.ok(data.timeline.some(item => item.kind === 'fold'))
    assert.ok(data.timeline.some(item => item.kind === 'guard'))

    const serialized = JSON.stringify(data)
    assert.ok(!serialized.includes('do-not-return-this'))
    assert.ok(!serialized.includes('"token"'))
  } finally {
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('a repo filter narrows sessions, facts and timeline', () => {
  const f = fixture()
  try {
    const activity = createActivity({ stateHome: f.state })
    const all = activity.snapshot()
    const none = activity.snapshot({ repo: 'missing' })
    assert.equal(all.sessions.length, 2)
    assert.equal(none.sessions.length, 0)
    assert.equal(none.summary.sessions, 0)
    assert.equal(none.timeline.length, 0)
    assert.equal(none.repos.length, 0)
    // The choice list must survive a filter, otherwise the select loses every
    // other repository as soon as one is chosen.
    assert.equal(none.availableRepos.length, 1)
    assert.equal(none.availableRepos[0].key, 'demo-1')
    assert.equal(none.guards.length, 0)
    assert.equal(none.guardTurns.length, 0)
    const demo = activity.snapshot({ repo: 'demo-1' })
    assert.equal(demo.sessions.length, 2)
    assert.equal(demo.summary.facts, 2)
    assert.equal(demo.guards.length, 2)
  } finally {
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('the HTTP route rejects remote/cross-site requests and bad methods', () => {
  const f = fixture()
  try {
    const activity = createActivity({ stateHome: f.state })
    const ok = response()
    handleActivityRequest(request(), ok, {}, activity)
    assert.equal(ok.statusCode, 200)
    assert.equal(JSON.parse(ok.body()).ok, true)

    const remote = response()
    handleActivityRequest({ ...request(), socket: { remoteAddress: '10.0.0.2' } }, remote, {}, activity)
    assert.equal(remote.statusCode, 403)

    const cross = response()
    handleActivityRequest({
      ...request(), headers: { host: '127.0.0.1:59175', 'sec-fetch-site': 'cross-site' },
    }, cross, {}, activity)
    assert.equal(cross.statusCode, 403)

    const post = response()
    handleActivityRequest({ ...request(), method: 'POST' }, post, {}, activity)
    assert.equal(post.statusCode, 405)
    assert.equal(post.headers.allow, 'GET')

    const limited = response()
    handleActivityRequest(request(`${ACTIVITY_PATH}?limit=1`), limited, {}, activity)
    assert.equal(JSON.parse(limited.body()).timeline.length, 1)

    const probe = response()
    handleActivityRequest(request(`${ACTIVITY_PATH}?client=1`), probe, {}, activity)
    assert.equal(probe.statusCode, 204)
    assert.equal(probe.body(), '')
    assert.ok(activity.snapshot().plugin.clientSeenAt)
  } finally {
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('installActivityRoute registers one exact route and follows the latest activity', () => {
  const key = ACTIVITY_BRIDGE
  const previous = globalThis[key]
  delete globalThis[key]
  const f = fixture()
  try {
    const first = createActivity({ stateHome: f.state })
    const routes = []
    const ctx = {
      inject(names, callback) {
        assert.deepEqual(names, ['webServer'])
        callback({ webServer: { register(route) { routes.push(route) } } })
      },
    }
    const disposeFirst = installActivityRoute(ctx, first)
    assert.equal(routes.length, 1)
    assert.equal(routes[0].path, ACTIVITY_PATH)
    assert.equal(routes[0].kind, 'exact')

    const second = createActivity({ stateHome: f.state })
    const disposeSecond = installActivityRoute(ctx, second)
    assert.equal(routes.length, 1, 'the process-level route is not registered twice')

    const res = response()
    routes[0].handler(request(), res)
    assert.equal(res.statusCode, 200)

    const disabled = response()
    disposeSecond()
    routes[0].handler(request(), disabled)
    assert.equal(disabled.statusCode, 503)

    disposeFirst()
  } finally {
    if (previous === undefined) delete globalThis[key]
    else globalThis[key] = previous
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('live events update session counters and the timeline', () => {
  const f = fixture()
  try {
    const activity = createActivity({ stateHome: f.state })
    activity.record({
      kind: 'session.start', session: 'live-1', repo: 'demo', cwd: f.repo,
      at: '2026-01-01T00:01:00.000Z',
    })
    activity.record({
      kind: 'tool', session: 'live-1', repo: 'demo', failed: true,
      at: '2026-01-01T00:01:01.000Z', data: { tool: 'pwsh' },
    })
    activity.record({
      kind: 'inject', session: 'live-1', repo: 'demo',
      at: '2026-01-01T00:01:02.000Z', data: { chars: 40, facts: 1 },
    })
    const data = activity.snapshot()
    const live = data.sessions.find(session => session.id === 'live-1')
    assert.ok(live, 'the live session is included')
    assert.equal(live.live, true)
    assert.equal(live.toolCalls, 1)
    assert.equal(live.failures, 1)
    assert.equal(live.injectedChars, 40)
    assert.equal(live.injectedFacts, 1)
    assert.ok(data.timeline.some(item => item.session === 'live-1' && item.kind === 'tool'))
  } finally {
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
