/**
 * Pure helpers shared by the DSH host plugin and its tests: event payload shapes, result text,
 * usage normalization, deny-list selection, and Python discovery.  No Cordis or filesystem
 * side effects beyond the injected readers, so the edge cases are testable on their own.
 */
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** DSH tool results are content-block arrays; the mechanisms read text. */
export function contentToText(content, cap = 20000) {
  if (content === undefined || content === null) return ''
  if (typeof content === 'string') return content.slice(0, cap)
  if (!Array.isArray(content)) return String(content).slice(0, cap)
  const parts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') {
      parts.push(String(block))
    } else if (block.type === 'text' && typeof block.text === 'string') {
      parts.push(block.text)
    } else if (block.type === 'image') {
      parts.push('[image]')
    } else if (block.type === 'file') {
      parts.push(`[file ${block.path || block.name || ''}]`)
    } else if (block.type === 'reasoning') {
      // The model's reasoning is not a tool result.
      continue
    } else {
      try {
        parts.push(JSON.stringify(block))
      } catch {
        parts.push(`[${block.type || 'block'}]`)
      }
    }
  }
  return parts.join('\n').slice(0, cap)
}

/** What a message's content says, for the one prompt text TokenEconomizer records. */
export function messageText(message) {
  if (!message || typeof message !== 'object') return ''
  const text = contentToText(message.content, 20000)
  return text
}

function int(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
}

/**
 * Normalize an adapter's usage chunk into the snake_case breakdown the mechanisms price.
 * DSH adapters report camelCase (`inputTokens`, `cacheReadTokens`, ...); some plugins may use
 * the snake_case names already.  Unknown fields are ignored so a future adapter cannot break
 * the accounting with a bigger shape.
 */
export function normalizeUsage(usage) {
  const u = usage && typeof usage === 'object' ? usage : {}
  const pick = (...names) => {
    for (const name of names) {
      if (u[name] !== undefined && u[name] !== null) return int(u[name])
    }
    return 0
  }
  return {
    input_tokens: pick('inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens'),
    cache_read_input_tokens: pick('cacheReadTokens', 'cache_read_input_tokens',
      'cachedInputTokens', 'cached_input_tokens'),
    cache_creation_input_tokens: pick('cacheCreationTokens', 'cache_creation_input_tokens',
      'cacheWriteTokens', 'cache_write_input_tokens'),
    output_tokens: pick('outputTokens', 'output_tokens', 'completionTokens',
      'completion_tokens'),
  }
}

/** The usage row TokenEconomizer's trace reader reads (Claude-shaped by message id). */
export function usageRow(message, usage) {
  const normalized = normalizeUsage(usage)
  if (!normalized.input_tokens && !normalized.output_tokens
      && !normalized.cache_read_input_tokens && !normalized.cache_creation_input_tokens) {
    return null
  }
  const source = message && typeof message.source === 'object' ? message.source : {}
  return {
    type: 'assistant',
    message: {
      id: message && message.id ? String(message.id) : undefined,
      model: source.model || source.provider || undefined,
      usage: normalized,
    },
  }
}

/**
 * DSH's shell tools report a non-zero exit inside the result text (`[exit code: 1]`) and leave
 * `isError` false, unlike Claude Code's PostToolUseFailure.  The mechanisms need a failure signal,
 * so read the explicit exit code first, then DSH's annotation, then `isError`.
 */
export function toolOutcome(result, toolName = '') {
  const text = contentToText(result?.content)
  let code
  const value = result && typeof result.value === 'object' ? result.value : undefined
  if (value) {
    for (const key of ['exitCode', 'exit_code', 'returncode', 'status_code']) {
      const candidate = value[key]
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        code = Math.round(candidate)
        break
      }
    }
  }
  // Only shell tools annotate their output this way; another tool's text that happens to
  // contain the marker must not be turned into a failure.
  if (code === undefined && /^(?:bash|sh|zsh|pwsh|powershell|cmd|shell|run_shell|run_terminal_cmd)$/i
    .test(String(toolName || ''))) {
    const match = /\[exit code:\s*(-?\d+)\]/i.exec(text)
    if (match) code = Number(match[1])
  }
  const failed = result?.isError === true || (code !== undefined && code !== 0)
  return { failed, code: failed ? (code ?? 1) : (code ?? 0), text }
}

export function isSubagent(agent) {
  try {
    return agent?.session?.header?.origin === 'subagent'
  } catch {
    return false
  }
}

export function parentSessionId(agent) {
  try {
    const parent = agent?.session?.header?.parentSession
    return typeof parent === 'string' ? parent : undefined
  } catch {
    return undefined
  }
}

export function sessionCwd(agent, fallback = process.cwd()) {
  try {
    const cwd = agent?.session?.header?.cwd || agent?.session?.header?.workdir
    return typeof cwd === 'string' && cwd ? cwd : fallback
  } catch {
    return fallback
  }
}

export function sessionSpoolPath(stateHome, sessionId) {
  const safe = String(sessionId || '').split(/[\\/]/).pop() || 'unknown'
  return join(stateHome, 'dsh-sessions', `${safe}.jsonl`)
}

function canonical(path) {
  let out = resolve(String(path || ''))
  try {
    if (existsSync(out)) out = realpathSync.native(out)
  } catch {
    // keep the resolved path
  }
  if (process.platform === 'win32') out = out.toLowerCase()
  return out
}

function isWithin(root, cwd) {
  const r = canonical(root)
  const c = canonical(cwd)
  return c === r || c.startsWith(r.endsWith(sep) ? r : r + sep)
}

/**
 * The deny list that applies to `cwd`: one entry per checkout, and the longest matching root
 * wins, so a session in a subdirectory or a worktree gets its own checkout's list.
 */
export function pickDenyList(entries, cwd) {
  let best = null
  let bestLength = -1
  for (const entry of entries || []) {
    if (!entry || typeof entry.root !== 'string' || !Array.isArray(entry.tools)) continue
    if (!isWithin(entry.root, cwd)) continue
    const length = canonical(entry.root).length
    if (length > bestLength) {
      best = entry
      bestLength = length
    }
  }
  return best ? best.tools.filter(t => typeof t === 'string' && t) : []
}

export function knownToolNames(definitions) {
  const out = []
  for (const definition of definitions || []) {
    if (definition && typeof definition.name === 'string' && definition.name) {
      out.push(definition.name)
    }
  }
  return out
}

/** The Python 3.10+ interpreter the vendored TokenEconomizer runs on. */
export function findPython(options = {}) {
  const env = options.env || process.env
  const platform = options.platform || process.platform
  const exists = options.exists || existsSync
  const readdir = options.readdir || readdirSync
  const candidates = []
  const add = (path, source) => {
    if (typeof path === 'string' && path && !candidates.some(c => c.path === path)) {
      candidates.push({ path, source })
    }
  }
  add(options.python, 'config')
  add(env.TE_PYTHON, 'TE_PYTHON')
  if (platform === 'win32') {
    const dirs = [
      env.APPDATA && join(env.APPDATA, 'uv', 'python'),
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'uv', 'python'),
      env.USERPROFILE && join(env.USERPROFILE, '.local', 'uv', 'python'),
    ].filter(Boolean)
    for (const dir of dirs) {
      let names = []
      try {
        names = readdir(dir).filter(n => n.startsWith('cpython-')).sort((a, b) => {
          const av = /^cpython-(\d+)\.(\d+)/.exec(a)
          const bv = /^cpython-(\d+)\.(\d+)/.exec(b)
          if (!av || !bv) return a.localeCompare(b)
          return (Number(bv[1]) - Number(av[1])) || (Number(bv[2]) - Number(av[2]))
            || a.localeCompare(b)
        })
      } catch {
        continue
      }
      for (const name of names) {
        add(join(dir, name, 'python.exe'), 'uv')
      }
    }
    for (const dir of String(env.PATH || '').split(delimiter)) {
      if (!dir || /[\\/]WindowsApps[\\/]?$/i.test(dir)) continue
      add(join(dir, 'python3.exe'), 'PATH')
      add(join(dir, 'python.exe'), 'PATH')
    }
  } else {
    for (const path of ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3',
      '/usr/bin/python', '/usr/local/bin/python']) {
      add(path, 'standard')
    }
    for (const dir of String(env.PATH || '').split(delimiter)) {
      if (!dir) continue
      add(join(dir, 'python3'), 'PATH')
      add(join(dir, 'python'), 'PATH')
    }
  }
  for (const candidate of candidates) {
    try {
      if (!exists(candidate.path)) continue
      if (platform === 'win32' && /[\\/]WindowsApps[\\/]/i.test(candidate.path)) continue
      return candidate
    } catch {
      // an unreadable path is not a candidate
    }
  }
  return null
}

/** Last JSON object a hook printed (TokenEconomizer prints progress lines first). */
export function parseHookOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]
    if (!line.startsWith('{') || !line.endsWith('}')) continue
    try {
      const value = JSON.parse(line)
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (value.type === 'progress') continue
        return value
      }
    } catch {
      // not the answer
    }
  }
  return {}
}

export function additionalContextOf(output) {
  if (!output || typeof output !== 'object') return ''
  const hook = output.hookSpecificOutput
  if (hook && typeof hook.additionalContext === 'string') return hook.additionalContext
  if (typeof output.additionalContext === 'string') return output.additionalContext
  if (typeof output.additional_context === 'string') return output.additional_context
  return ''
}

export function systemMessageOf(output) {
  if (!output || typeof output !== 'object') return ''
  return typeof output.systemMessage === 'string' ? output.systemMessage : ''
}

export function pluginRootOf(moduleUrl) {
  return dirname(fileURLToPath(moduleUrl))
}
