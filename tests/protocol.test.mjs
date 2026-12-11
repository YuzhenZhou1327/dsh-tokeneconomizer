import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  contentToText,
  findPython,
  messageText,
  normalizeUsage,
  parseHookOutput,
  pickDenyList,
  sessionSpoolPath,
  toolOutcome,
  usageRow,
} from '../lib/protocol.mjs'

test('contentToText keeps text and marks non-text blocks', () => {
  assert.equal(contentToText([
    { type: 'text', text: 'hello' },
    { type: 'image', source: {} },
    { type: 'text', text: 'world' },
  ]), 'hello\n[image]\nworld')
  assert.equal(contentToText('plain'), 'plain')
  assert.equal(contentToText(undefined), '')
})

test('messageText reads a user message content array', () => {
  assert.equal(messageText({ content: [{ type: 'text', text: 'a' }] }), 'a')
  assert.equal(messageText({ content: 'b' }), 'b')
})

test('normalizeUsage accepts camelCase and snake_case', () => {
  assert.deepEqual(normalizeUsage({
    inputTokens: 10,
    cacheReadTokens: 20,
    cacheCreationTokens: 3,
    outputTokens: 4,
  }), {
    input_tokens: 10,
    cache_read_input_tokens: 20,
    cache_creation_input_tokens: 3,
    output_tokens: 4,
  })
  assert.deepEqual(normalizeUsage({
    input_tokens: 1,
    cached_input_tokens: 2,
    cache_write_input_tokens: 3,
    completion_tokens: 4,
  }), {
    input_tokens: 1,
    cache_read_input_tokens: 2,
    cache_creation_input_tokens: 3,
    output_tokens: 4,
  })
  assert.deepEqual(normalizeUsage({}), {
    input_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    output_tokens: 0,
  })
})

test('usageRow is Claude-shaped and skips an empty usage', () => {
  assert.equal(usageRow({ id: 'm1', source: { model: 'x' } }, {}), null)
  const row = usageRow({ id: 'm1', source: { model: 'deepseek' } }, { inputTokens: 2 })
  assert.equal(row.type, 'assistant')
  assert.equal(row.message.id, 'm1')
  assert.equal(row.message.model, 'deepseek')
  assert.equal(row.message.usage.input_tokens, 2)
})

test('toolOutcome reads an exit code DSH leaves in a shell result', () => {
  assert.deepEqual(toolOutcome({ isError: false, content: [{ type: 'text',
    text: '(no output)\n[exit code: 1]' }] }, 'pwsh'), {
    failed: true, code: 1, text: '(no output)\n[exit code: 1]',
  })
  assert.deepEqual(toolOutcome({ isError: false, content: [{ type: 'text', text: 'ok' }] }, 'pwsh'), {
    failed: false, code: 0, text: 'ok',
  })
  assert.equal(toolOutcome({ isError: true, content: [] }, 'pwsh').code, 1)
  assert.equal(toolOutcome({ isError: false, value: { exitCode: 2 }, content: [] }, 'pwsh').code, 2)
  // Another tool's text that happens to contain the marker is not a shell failure.
  assert.equal(toolOutcome({ isError: false,
    content: [{ type: 'text', text: '[exit code: 1]' }] }, 'read').failed, false)
})

test('parseHookOutput ignores progress lines and returns the last object', () => {
  assert.deepEqual(parseHookOutput([
    '{"type":"progress","message":"one"}',
    '{"hookSpecificOutput":{"additionalContext":"x"}}',
    '',
  ].join('\n')), { hookSpecificOutput: { additionalContext: 'x' } })
  assert.deepEqual(parseHookOutput('not json\n{}'), {})
  assert.deepEqual(parseHookOutput(''), {})
})
test('pickDenyList chooses the longest matching checkout root', () => {
  const root = mkdtempSync(join(tmpdir(), 'te-pick-'))
  try {
    const repo = join(root, 'repo')
    const sub = join(repo, 'sub')
    mkdirSync(sub, { recursive: true })
    const entries = [
      { root: '/unrelated', tools: ['nope'] },
      { root: repo, tools: ['mcp__a__x'] },
      { root: sub, tools: ['mcp__b__y'] },
    ]
    assert.deepEqual(pickDenyList(entries, sub), ['mcp__b__y'])
    assert.deepEqual(pickDenyList(entries, join(repo, 'other')), ['mcp__a__x'])
    assert.deepEqual(pickDenyList(entries, root), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('sessionSpoolPath uses a basename and the shared state layout', () => {
  assert.equal(sessionSpoolPath('C:/state', 'abc'), join('C:/state', 'dsh-sessions', 'abc.jsonl'))
  assert.equal(sessionSpoolPath('C:/state', 'a/b'), join('C:/state', 'dsh-sessions', 'b.jsonl'))
})

const machinePython = findPython()

test('findPython finds a Python 3.10+ interpreter when one is installed', {
  skip: !machinePython,
}, () => {
  assert.ok(machinePython, 'a Python 3.10+ interpreter is available')
  assert.match(machinePython.path, /python/i)
})

test('findPython prefers the newest uv interpreter by version, not by name', {
  skip: process.platform !== 'win32',
}, () => {
  const found = findPython({
    env: { APPDATA: 'C:\\uv', LOCALAPPDATA: 'C:\\missing', PATH: '' },
    platform: 'win32',
    exists: () => true,
    readdir: () => ['cpython-3.9.9-windows', 'cpython-3.12.1-windows'],
  })
  assert.match(found.path, /3\.12\.1/)
})

test('findPython ignores a WindowsApps alias', { skip: process.platform !== 'win32' }, () => {
  const found = findPython({
    env: {
      PATH: 'C:\\Users\\x\\AppData\\Local\\Microsoft\\WindowsApps',
      APPDATA: 'C:\\missing',
      LOCALAPPDATA: 'C:\\missing',
    },
    exists: () => true,
    readdir: () => [],
  })
  assert.equal(found, null)
})

test('readDenyLists tolerates missing and malformed files', async () => {
  const { readDenyLists } = await import('../index.js')
  const root = mkdtempSync(join(tmpdir(), 'te-deny-'))
  try {
    const dir = join(root, 'dsh', 'repos')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ root: 'C:/repo', tools: ['x'] }))
    writeFileSync(join(dir, 'b.json'), '{broken')
    writeFileSync(join(dir, 'c.txt'), '{}')
    assert.deepEqual(readDenyLists(root), [{ root: 'C:/repo', tools: ['x'] }])
    assert.deepEqual(readDenyLists(join(root, 'missing')), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
