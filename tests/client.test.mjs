import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

test('client.js registers the exact module id and both panel slots', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'client.js'), 'utf8')
  let captured
  const window = {
    __ModuleLoader__: {
      load(definition) {
        captured = definition
      },
    },
  }
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    Fragment: 'Fragment',
    useState(value) { return [value, () => {}] },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
  const sandbox = {
    window,
    document: { documentElement: { lang: 'zh-CN' }, hidden: false, addEventListener() {}, removeEventListener() {} },
    navigator: { language: 'zh-CN' },
    console: { warn() {}, log() {}, error() {} },
    require(name) {
      if (name === 'react') return React
      throw new Error(`unexpected require: ${name}`)
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.ok(captured, 'window.__ModuleLoader__.load was called')
  assert.equal(captured.id, 'dsh-tokeneconomizer')

  const registrations = []
  const effects = []
  const ctx = {
    effect(callback, label) {
      effects.push(label)
      const disposer = callback()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    slots: {
      inject(name, callback) {
        assert.ok(name === 'sidebar.panellist' || name === 'main')
        return callback()
      },
      register(definition, component) {
        registrations.push({ definition, component })
        return () => {}
      },
    },
    locale: {
      register() { return () => {} },
      bind() { return key => key },
    },
  }

  const plugin = captured.factory(sandbox.require)
  assert.equal(Array.from(plugin.inject).join(','), 'slots,locale')
  plugin.apply(ctx)

  const panel = registrations.find(item => item.definition.name === 'sidebar.panellist')
  const page = registrations.find(item => item.definition.name === 'main')
  assert.ok(panel, 'sidebar icon is registered')
  assert.equal(panel.definition.id, 'tokeneconomizer')
  assert.equal(typeof panel.definition.label, 'function')
  assert.ok(page, 'main page is registered')
  assert.equal(page.definition.key, 'tokeneconomizer')
  assert.ok(effects.includes('dsh-tokeneconomizer.panel-icon'))
  assert.ok(effects.includes('dsh-tokeneconomizer.panel-page'))
})

test('the page renders every tab with a realistic snapshot', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'client.js'), 'utf8')
  let captured
  let hookIndex = 0
  let tab = 'overview'
  const fixture = {
    ok: true,
    generatedAt: new Date().toISOString(),
    plugin: {
      mounted: true,
      client: 'C:\\plugin\\client.js',
      clientSeenAt: new Date().toISOString(),
      python: { available: true, path: 'C:\\python.exe', source: 'test' },
      config: { microskills: 'on', toolprune: 'auto', loopguard: 'on', mode: 'auto' },
    },
    summary: {
      sessions: 1, folded: 1, facts: 1, injectedFacts: 1, injectedChars: 20,
      toolCalls: 3, failures: 1, prunedTools: 1, nudges: 1,
      usage: { input: 10, cacheRead: 20, cacheCreation: 0, output: 5, effective: 35, overhead: 0 },
    },
    repos: [{ key: 'repo-1', label: 'demo', remote: '', path: 'C:\\demo' }],
    availableRepos: [
      { key: 'repo-1', label: 'demo' },
      { key: 'repo-2', label: 'other' },
    ],
    sessions: [{
      id: 'session-1', shortId: 'session-1', repoKey: 'repo-1', repo: 'demo',
      cwd: 'C:\\demo', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      folded: true, status: 'folded', turns: 2, toolCalls: 3, failures: 1, nudges: 1,
      injectedFacts: 1, injectedChars: 20,
      usage: { input: 10, cacheRead: 20, cacheCreation: 0, output: 5, effective: 35, overhead: 0 },
    }],
    timeline: [{
      id: 'event-1', at: new Date().toISOString(), kind: 'inject', severity: 'info',
      repo: 'demo', repoKey: 'repo-1', session: 'session-1', detail: '1 fact, 20 chars',
    }],
    guards: [{
      id: 'guard-1', at: new Date().toISOString(), action: 'nudge',
      reason: 'churn+errors+repeat', toolCalls: 24, envelope: 18, edits: 12,
      session: 'session-1', repo: 'demo', repoKey: 'repo-1', shadow: false,
    }],
    guardTurns: [{
      id: 'turn-1', at: new Date().toISOString(), session: 'session-1',
      repo: 'demo', repoKey: 'repo-1', turnKey: '7', toolCalls: 24, edits: 12,
      nudges: 1, aborted: false, verifications: 2, resolvedProxy: true,
      judgeTokens: 0, writerTokens: 0, shadow: false,
    }],
    microskills: [{
      repoKey: 'repo-1', repo: 'demo', injectedAt: new Date().toISOString(), injectedChars: 20,
      facts: [{ id: 'fact-1', text: 'use pnpm', confidence: 0.9, forgotten: false }],
    }],
    pruning: [{
      id: 'repo-1.json', repoKey: 'repo-1', repo: 'demo', root: 'C:\\demo',
      tools: ['mcp__demo__unused'], updatedAt: new Date().toISOString(),
    }],
    health: {
      sidecall: { advertised: true, port: 43210, pid: 123, alive: true },
      spool: { files: 1, bytes: 42 },
      logTail: ['line one', 'line two'],
      noticesTail: ['notice one'],
      lastError: null,
    },
  }

  const React = {
    createElement(type, props, ...children) {
      const merged = { ...(props || {}) }
      if (children.length) merged.children = children
      if (typeof type === 'function') return type(merged)
      return { type, props: merged, children }
    },
    Fragment: 'Fragment',
    useState(initial) {
      const index = hookIndex++
      if (index === 0) return [fixture, () => {}]
      if (index === 1) return [null, () => {}]
      if (index === 2) return [false, () => {}]
      if (index === 3) return [tab, () => {}]
      if (index === 4) return ['', () => {}]
      if (index === 5) return [null, () => {}]
      return [initial, () => {}]
    },
    useEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { captured = definition } } },
    document: { documentElement: { lang: 'zh-CN' }, hidden: false, addEventListener() {}, removeEventListener() {} },
    navigator: { language: 'zh-CN' },
    console: { warn() {}, log() {}, error() {} },
    require(name) {
      if (name === 'react') return React
      throw new Error(`unexpected require: ${name}`)
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  const plugin = captured.factory(sandbox.require)
  let pageComponent
  plugin.apply({
    effect(callback) { const d = callback(); return typeof d === 'function' ? d : () => {} },
    slots: {
      inject(name, callback) { return callback() },
      register(definition, component) {
        if (definition.name === 'main') pageComponent = component
        return () => {}
      },
    },
    locale: { register() { return () => {} }, bind() { return key => key } },
  })
  assert.ok(pageComponent, 'main page component is available')

  function collectButtons(node, out = [], seen = new Set()) {
    if (!node || typeof node !== 'object') return out
    if (seen.has(node)) return out
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) collectButtons(item, out, seen)
      return out
    }
    if (node.type === 'button') out.push(node)
    collectButtons(node.children, out, seen)
    if (node.props?.children) collectButtons(node.props.children, out, seen)
    return out
  }

  function collectType(node, type, out = [], seen = new Set()) {
    if (!node || typeof node !== 'object') return out
    if (seen.has(node)) return out
    seen.add(node)
    if (Array.isArray(node)) {
      for (const item of node) collectType(item, type, out, seen)
      return out
    }
    if (node.type === type) out.push(node)
    collectType(node.children, type, out, seen)
    if (node.props?.children) collectType(node.props.children, type, out, seen)
    return out
  }

  for (const next of ['overview', 'facts', 'tools', 'sessions', 'diagnostics']) {
    tab = next
    hookIndex = 0
    const tree = pageComponent({})
    assert.ok(tree, `tab ${next} rendered a tree`)
    const tabButtons = collectButtons(tree).filter(button =>
      button.props?.style?.borderBottom === '2px solid transparent')
    assert.equal(tabButtons.length, 5, 'all five tabs render')
    assert.equal(
      tabButtons.filter(button => button.props.style.borderBottomColor === 'var(--dsw-alias-brand-primary)').length,
      1,
      `exactly one tab is highlighted while ${next} is active`,
    )
    if (next === 'overview') {
      const repoValues = collectType(tree, 'option').map(option => option.props?.value)
      assert.deepEqual(repoValues, ['', 'repo-1', 'repo-2'],
        'the repository select keeps every available checkout')
    }
  }

  // An injected fact can outlive the mechanism state that held its text; the empty
  // page still has to explain that case instead of claiming nothing was injected.
  fixture.microskills = []
  fixture.summary.facts = 0
  tab = 'facts'
  hookIndex = 0
  assert.ok(pageComponent({}), 'facts tab renders the injected-but-unknown state')
})

