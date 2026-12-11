/**
 * End-to-end host-side test: a fake Cordis context drives the real `apply`, and the real
 * vendored Python hook writes the session spool.  This catches the event mapping, the payload
 * shapes, injection, tool restriction, and the loopback side-call endpoint without a GUI.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findPython } from '../lib/protocol.mjs'
import { apply } from '../index.js'

const python = findPython()
const skip = !python

function fixtures({ defs = ['bash', 'pwsh', 'read', 'mcp__demo__one'], deny = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'te-plugin-'))
  const repo = join(root, 'repo')
  const state = join(root, 'state')
  mkdirSync(repo, { recursive: true })
  mkdirSync(state, { recursive: true })
  if (deny) {
    const dir = join(state, 'dsh', 'repos')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'one.json'), JSON.stringify({ root: repo, tools: deny }))
  }
  const listeners = new Map()
  const injected = []
  const restricted = []
  let usageRequests = 0
  let lastStream
  const agent = {
    session: { id: 'sess-1', header: { origin: 'main', cwd: repo } },
    ctx: { tools: { restrict: options => restricted.push(options) } },
    inject: message => injected.push(message),
    model: { current: () => ({ provider: 'test', model: 'test-model' }) },
  }
  const ctx = {
    logger: { info() {}, warn() {} },
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(listener)
      return () => {
        listeners.set(name, (listeners.get(name) || []).filter(fn => fn !== listener))
      }
    },
    get(name) {
      if (name === 'llm') {
        return {
          async *stream(options) {
            usageRequests += 1
            lastStream = options
            yield { type: 'text-delta', text: 'pong' }
            yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 10 } }
            yield { type: 'finish', kind: 'stop' }
          },
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'test', model: 'test-model' }) }
      }
      return undefined
    },
    agents: { list: () => [agent], get: () => agent },
    tools: { definitions: () => defs.map(name => ({ name })) },
  }
  const emit = async (name, ...args) => {
    let returned
    for (const listener of listeners.get(name) || []) {
      const result = await listener(...args)
      if (result !== undefined) returned = result
    }
    return returned
  }
  return { root, repo, state, ctx, agent, injected, restricted, emit,
    usage: () => usageRequests, lastStream: () => lastStream }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(check, timeout = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (check()) return true
    await sleep(50)
  }
  return false
}

function spoolRows(state) {
  try {
    return readFileSync(join(state, 'dsh-sessions', 'sess-1.jsonl'), 'utf8')
      .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
  } catch {
    return []
  }
}

test('the host maps DSH events to the hook spool', { skip }, async () => {
  const f = fixtures()
  const dispose = apply(f.ctx, { stateHome: f.state, python: python.path, sidecall: false,
    microskills: 'off' })
  try {
    await f.emit('agent/created', { agent: f.agent, source: 'startup' })
    assert.equal(f.injected.length, 0, 'micro-skills off injects nothing')

    await f.emit('agent/inbox/claimed', {
      agent: f.agent, turn: 1,
      message: { content: [{ type: 'text', text: 'run a command' }], source: { kind: 'user' } },
    })
    await waitFor(() => spoolRows(f.state).some(row => row.hook_event_name === 'UserPromptSubmit'))

    const decision = await f.emit('tools/post-execute', {
      agent: f.agent, callId: 'call-1', name: 'bash', arguments: { command: 'echo hi' },
    }, { content: [{ type: 'text', text: 'hi' }], isError: false }, async () => ({
      kind: 'accept',
    }))
    assert.equal(decision.kind, 'accept')

    await f.emit('session/event', { id: 'sess-1' }, {
      type: 'assistant/message',
      data: {
        message: { id: 'msg-1', source: { model: 'test-model' } },
        usage: { inputTokens: 100, cacheReadTokens: 900, outputTokens: 20 },
      },
    })
    await waitFor(() => spoolRows(f.state).some(row => row.type === 'assistant'))

    const rows = spoolRows(f.state)
    assert.deepEqual(rows.map(row => row.hook_event_name || row.type),
      ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'assistant'])
    assert.deepEqual(rows[0].tool_catalog, ['bash', 'pwsh', 'read', 'mcp__demo__one'])
    assert.equal(rows[2].tool_response, 'hi')
    assert.equal(rows[3].message.usage.cache_read_input_tokens, 900)
  } finally {
    dispose()
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('a failed tool result carries is_error and a synthesized exit code', { skip }, async () => {
  const f = fixtures()
  const dispose = apply(f.ctx, { stateHome: f.state, python: python.path, sidecall: false })
  try {
    await f.emit('agent/created', { agent: f.agent, source: 'startup' })
    await f.emit('tools/post-execute', {
      agent: f.agent, callId: 'call-2', name: 'pwsh', arguments: { command: 'exit 1' },
    }, { content: [{ type: 'text', text: '(no output)\n[exit code: 1]' }], isError: false },
    async () => ({ kind: 'accept' }))
    await waitFor(() => spoolRows(f.state).some(row => row.tool_use_id === 'call-2'))
    const row = spoolRows(f.state).find(r => r.tool_use_id === 'call-2')
    assert.equal(row.is_error, true)
    assert.equal(row.exit_code, 1)
    assert.equal(row.error, '(no output)\n[exit code: 1]')
    assert.equal(row.tool_response, undefined)
  } finally {
    dispose()
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('a session start applies the checkout deny list to the agent tools', { skip }, async () => {
  const f = fixtures({ deny: ['bash', 'mcp__demo__one', 'not_a_tool', 'run_code'] })
  const dispose = apply(f.ctx, { stateHome: f.state, python: python.path, sidecall: false })
  try {
    await f.emit('agent/created', { agent: f.agent, source: 'startup' })
    assert.equal(f.restricted.length, 1)
    assert.deepEqual(f.restricted[0], { deny: ['bash', 'mcp__demo__one'] })
  } finally {
    dispose()
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})

test('the loopback side-call endpoint answers the Python contract', { skip }, async () => {
  const f = fixtures()
  const dispose = apply(f.ctx, { stateHome: f.state, python: python.path })
  try {
    const file = join(f.state, 'dsh', 'sidecall.json')
    const ready = await waitFor(() => {
      try {
        return Boolean(readFileSync(file, 'utf8'))
      } catch {
        return false
      }
    })
    assert.ok(ready, 'sidecall.json is advertised')
    const endpoint = JSON.parse(readFileSync(file, 'utf8'))
    const response = await fetch(`http://127.0.0.1:${endpoint.port}/v1/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TokenEconomizer': endpoint.token },
      body: JSON.stringify({ prompt: 'ping' }),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.text, 'pong')
    assert.equal(body.usage.input_tokens, 100)
    assert.equal(f.usage(), 1)

    const pinned = await fetch(`http://127.0.0.1:${endpoint.port}/v1/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TokenEconomizer': endpoint.token },
      body: JSON.stringify({ prompt: 'ping', model: 'other/small-model' }),
    })
    assert.equal(pinned.status, 200)
    assert.equal(f.lastStream().provider, 'other')
    assert.equal(f.lastStream().model, 'small-model')

    const denied = await fetch(`http://127.0.0.1:${endpoint.port}/v1/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TokenEconomizer': 'wrong' },
      body: JSON.stringify({ prompt: 'ping' }),
    })
    assert.equal(denied.status, 401)
  } finally {
    dispose()
    rmSync(f.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
})
