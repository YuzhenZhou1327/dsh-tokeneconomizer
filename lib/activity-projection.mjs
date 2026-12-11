/**
 * Read-only activity projection for the TokenEconomizer panel.
 *
 * The Python mechanisms already persist everything the panel needs under
 * `<state root>`: session metrics, fold ledgers, event rows, learned facts, deny
 * lists, logs and the side-call endpoint file.  This module turns that state (plus
 * a small in-memory ring fed by the host event handlers) into one bounded JSON
 * snapshot.  It never writes, never returns prompts/tool arguments, and never
 * returns the side-call token.
 */
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  statSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'

export const ACTIVITY_PATH = '/api/dsh-tokeneconomizer/activity'
export const ACTIVITY_BRIDGE = Symbol.for('dsh-tokeneconomizer.activity.v1')

const MAX_TAIL_BYTES = 256 * 1024
const MAX_LOG_LINES = 120
const MAX_TIMELINE = 240
const MAX_SESSIONS = 200
const MAX_FACTS = 200
const MAX_GUARD_EVENTS = 120
const MAX_GUARD_TURNS = 160
const MAX_RING = 500

function safeReadJson(path) {
  try {
    const text = readFileSync(path, 'utf8')
    if (!text.trim()) return null
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function safeReaddir(path, options) {
  try {
    return readdirSync(path, options)
  } catch {
    return []
  }
}

function safeStat(path) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Read the last `maxBytes` of a text file, dropping the first partial line. */
function tailText(path, maxBytes = MAX_TAIL_BYTES) {
  const stat = safeStat(path)
  if (!stat || !stat.isFile() || stat.size === 0) return ''
  const start = Math.max(0, stat.size - maxBytes)
  let text = ''
  let fd
  try {
    fd = openSync(path, 'r')
    const size = stat.size - start
    const buffer = Buffer.alloc(size)
    let offset = 0
    while (offset < size) {
      const read = readSync(fd, buffer, offset, size - offset, start + offset)
      if (read <= 0) break
      offset += read
    }
    text = buffer.subarray(0, offset).toString('utf8')
  } catch {
    return ''
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // ignore
      }
    }
  }
  if (start > 0) {
    const newline = text.indexOf('\n')
    text = newline === -1 ? '' : text.slice(newline + 1)
  }
  return text
}

function tailLines(path, maxBytes = MAX_TAIL_BYTES) {
  return tailText(path, maxBytes).split(/\r?\n/).filter(Boolean)
}

function jsonl(path, maxBytes = MAX_TAIL_BYTES) {
  const out = []
  for (const line of tailLines(path, maxBytes)) {
    try {
      const value = JSON.parse(line)
      if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value)
    } catch {
      // one malformed row must not hide the rest
    }
  }
  return out
}

function iso(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return null
  const ms = n < 1e12 ? n * 1000 : n
  return new Date(ms).toISOString()
}

function number(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function integer(value) {
  return Math.max(0, Math.round(number(value)))
}

function shortId(id) {
  const text = String(id || '')
  if (text.length <= 18) return text
  return `${text.slice(0, 13)}…${text.slice(-4)}`
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function repoName(cwd) {
  const text = String(cwd || '').replace(/[\\/]+$/, '')
  return basename(text) || 'workspace'
}

function eventTitle(kind) {
  switch (kind) {
    case 'session.start': return 'Session started'
    case 'session.end': return 'Session ended'
    case 'inject': return 'Context injected'
    case 'prune': return 'Tools pruned'
    case 'tool': return 'Tool failed'
    case 'guard': return 'Loop guard fired'
    case 'fold': return 'Session folded'
    case 'notice': return 'Notice'
    case 'error': return 'Error'
    case 'config': return 'Configuration changed'
    default: return 'Activity'
  }
}

function severityOf(kind, input) {
  if (input.severity === 'error' || input.severity === 'warn' || input.severity === 'info') {
    return input.severity
  }
  if (kind === 'error' || kind === 'tool' || kind === 'guard') return 'warn'
  return 'info'
}

function cloneData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined
  const out = {}
  for (const key of ['chars', 'facts', 'tools', 'tool', 'source', 'tokens', 'reason']) {
    const value = data[key]
    if (Array.isArray(value)) out[key] = value.filter(v => typeof v === 'string').slice(0, 40)
    else if (typeof value === 'string') out[key] = value.slice(0, 300)
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
    else if (typeof value === 'boolean') out[key] = value
  }
  return Object.keys(out).length ? out : undefined
}

function emptyUsage() {
  return { input: 0, cacheRead: 0, cacheCreation: 0, output: 0, effective: 0, overhead: 0 }
}

function addUsage(target, usage) {
  target.input += integer(usage?.input ?? usage?.input_tokens ?? usage?.inputTokens)
  target.cacheRead += integer(usage?.cacheRead ?? usage?.cache_read_input_tokens
    ?? usage?.cacheReadTokens)
  target.cacheCreation += integer(usage?.cacheCreation ?? usage?.cache_creation_input_tokens
    ?? usage?.cacheCreationTokens)
  target.output += integer(usage?.output ?? usage?.output_tokens ?? usage?.outputTokens)
  target.effective += integer(usage?.effective ?? usage?.effective_tokens)
  target.overhead += integer(usage?.overhead ?? usage?.overhead_tokens)
}

function factText(value) {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return ''
  for (const key of ['text', 'fact', 'statement', 'content', 'summary']) {
    if (typeof value[key] === 'string' && value[key].trim()) return value[key]
  }
  return ''
}

function factTime(raw) {
  for (const key of ['created_at', 'createdAt', 'at', 'time', 'ts', 'updated_at']) {
    if (raw?.[key] !== undefined) {
      const value = iso(raw[key])
      if (value) return value
    }
  }
  return null
}

function factConfidence(raw) {
  const value = raw?.confidence ?? raw?.score
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function walkJsonFiles(dir, depth = 0) {
  if (!dir || depth > 2) return []
  const out = []
  for (const entry of safeReaddir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkJsonFiles(path, depth + 1))
    else if (entry.isFile() && entry.name.endsWith('.json')) out.push(path)
  }
  return out
}

function matchRepo(repos, root) {
  const wanted = String(root || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  if (!wanted) return null
  let best = null
  for (const repo of repos) {
    const path = String(repo.path || '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
    if (!path) continue
    if (wanted === path || wanted.startsWith(`${path}\\`)) {
      if (!best || path.length > String(best.path || '').length) best = repo
    }
  }
  return best
}

/** Load the persistent TE state.  No spool is read: session metrics already carry it. */
function collectDisk(stateHome) {
  const index = safeReadJson(join(stateHome, 'index.json')) || {}
  const checkoutByKey = new Map()
  for (const [path, record] of Object.entries(index.checkouts || {})) {
    if (record && typeof record.key === 'string') checkoutByKey.set(record.key, path)
  }

  const repos = []
  const sessionMap = new Map()
  const facts = []
  const timeline = []
  const guards = []
  const guardTurns = []

  const repoDirs = safeReaddir(join(stateHome, 'repos'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())

  for (const dirent of repoDirs) {
    const dir = join(stateHome, 'repos', dirent.name)
    const repoJson = safeReadJson(join(dir, 'repo.json')) || {}
    const key = typeof repoJson.key === 'string' ? repoJson.key : dirent.name
    const label = typeof repoJson.label === 'string' && repoJson.label ? repoJson.label : key
    const repo = {
      key,
      label,
      remote: typeof repoJson.remote === 'string' ? repoJson.remote : '',
      path: checkoutByKey.get(key) || '',
      lastSeen: null,
      sessions: 0,
      folded: 0,
      facts: 0,
      prunedTools: 0,
    }
    repos.push(repo)

    const dsh = join(dir, 'dsh')
    const folded = safeReadJson(join(dsh, 'folded.json')) || {}
    const ledger = jsonl(join(dsh, 'ledger.jsonl'))
    const ledgerBySession = new Map()
    for (const row of ledger) {
      const sid = typeof row.session_id === 'string' ? row.session_id : ''
      if (sid) ledgerBySession.set(sid, row)
    }

    const sessionDir = join(dsh, 'sessions')
    const sessionFiles = safeReaddir(sessionDir, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
      .sort((a, b) => (safeStat(join(sessionDir, b.name))?.mtimeMs || 0)
        - (safeStat(join(sessionDir, a.name))?.mtimeMs || 0))
      .slice(0, MAX_SESSIONS)

    for (const entry of sessionFiles) {
      const raw = safeReadJson(join(sessionDir, entry.name))
      if (!raw) continue
      const sid = String(raw.session_id || entry.name.replace(/\.json$/, ''))
      const turns = Array.isArray(raw.turns) ? raw.turns : []
      const current = raw.turn && typeof raw.turn === 'object' ? raw.turn : null
      const usage = emptyUsage()
      const ledgerRow = ledgerBySession.get(sid)
      if (ledgerRow) {
        addUsage(usage, {
          input: ledgerRow.input_tokens,
          cacheRead: ledgerRow.cache_read_input_tokens,
          cacheCreation: ledgerRow.cache_creation_input_tokens,
          output: ledgerRow.output_tokens,
          effective: ledgerRow.effective_tokens,
          overhead: ledgerRow.overhead?.optimizer_tokens
            ?? ledgerRow.overhead?.spiral_judge_tokens
            ?? 0,
        })
      }
      const record = {
        id: sid,
        shortId: shortId(sid),
        repoKey: key,
        repo: label,
        cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
        source: typeof raw.source === 'string' ? raw.source : '',
        startedAt: iso(raw.started),
        updatedAt: iso(raw.updated ?? raw.started),
        folded: Boolean(raw.folded || folded[sid]),
        status: raw.folded || folded[sid] ? 'folded' : 'open',
        turns: turns.length + (current ? 1 : 0),
        toolCalls: turns.reduce((sum, turn) => sum + integer(turn?.tool_calls), 0),
        failures: integer(current?.st?.error_outputs),
        nudges: Math.max(
          turns.reduce((sum, turn) => sum + integer(turn?.nudges), 0),
          integer(current?.nudges_done),
        ),
        aborts: Math.max(
          integer(raw.aborts),
          turns.reduce((sum, turn) => sum + (turn?.aborted ? 1 : 0), 0),
          current?.aborted ? 1 : 0,
        ),
        injectedFacts: Array.isArray(raw.injected_ids) ? raw.injected_ids.length : 0,
        injectedChars: integer(raw.injected_chars),
        usage,
        model: typeof ledgerRow?.model === 'string' ? ledgerRow.model : '',
        live: false,
      }
      sessionMap.set(sid, record)
      if (record.startedAt) {
        timeline.push({
          id: `disk-start-${key}-${sid}`,
          at: record.startedAt,
          kind: 'session.start',
          severity: 'info',
          repo: label,
          repoKey: key,
          session: sid,
          detail: record.source || undefined,
        })
      }
      if (record.injectedFacts > 0) {
        timeline.push({
          id: `disk-inject-${key}-${sid}`,
          at: record.updatedAt || record.startedAt,
          kind: 'inject',
          severity: 'info',
          repo: label,
          repoKey: key,
          session: sid,
          detail: `${record.injectedFacts} fact(s), ${record.injectedChars} chars`,
          data: { facts: record.injectedFacts, chars: record.injectedChars },
        })
      }
    }

    for (const [sid, row] of ledgerBySession) {
      let record = sessionMap.get(sid)
      if (!record) {
        const usage = emptyUsage()
        addUsage(usage, {
          input: row.input_tokens,
          cacheRead: row.cache_read_input_tokens,
          cacheCreation: row.cache_creation_input_tokens,
          output: row.output_tokens,
          effective: row.effective_tokens,
          overhead: row.overhead?.optimizer_tokens ?? 0,
        })
        record = {
          id: sid,
          shortId: shortId(sid),
          repoKey: key,
          repo: label,
          cwd: '',
          source: 'ledger',
          startedAt: iso(row.started),
          updatedAt: iso(row.folded_at),
          folded: true,
          status: 'folded',
          turns: integer(row.turns),
          toolCalls: 0,
          failures: 0,
          nudges: integer(row.nudges),
          aborts: integer(row.aborts),
          injectedFacts: 0,
          injectedChars: integer(row.injected_chars),
          usage,
          model: typeof row.model === 'string' ? row.model : '',
          live: false,
        }
        sessionMap.set(sid, record)
      } else if (row.folded_at) {
        record.folded = true
        record.status = 'folded'
        record.updatedAt = iso(row.folded_at) || record.updatedAt
        record.aborts = Math.max(record.aborts || 0, integer(row.aborts))
        record.usage.effective = integer(row.effective_tokens) || record.usage.effective
      }
      if (row.folded_at) {
        timeline.push({
          id: `disk-fold-${key}-${sid}`,
          at: iso(row.folded_at),
          kind: 'fold',
          severity: 'info',
          repo: label,
          repoKey: key,
          session: sid,
          detail: `${integer(row.effective_tokens)} effective tokens`,
          data: { tokens: integer(row.effective_tokens) },
        })
      }
    }

    for (const event of jsonl(join(dsh, 'events.jsonl'))) {
      const sid = typeof event.session_id === 'string' ? event.session_id : ''
      const at = iso(event.at)
      const toolCalls = integer(event.tool_calls)
      const edits = integer(event.edits)
      const envelope = Number.isFinite(Number(event.envelope)) && event.envelope !== null
        && event.envelope !== ''
        ? Number(event.envelope)
        : null
      if (event.kind === 'inject') {
        timeline.push({
          id: `disk-event-inject-${key}-${sid}-${event.at || ''}`,
          at,
          kind: 'inject',
          severity: 'info',
          repo: label,
          repoKey: key,
          session: sid,
          detail: `${integer(event.facts)} fact(s), ${integer(event.chars)} chars`,
          data: { facts: integer(event.facts), chars: integer(event.chars) },
        })
      }
      if (event.kind === 'nudge' || event.kind === 'abort' || event.kind === 'undelivered') {
        const action = event.kind === 'abort' ? 'abort' : event.kind === 'undelivered' ? 'held' : 'nudge'
        const reason = typeof event.reason === 'string' ? event.reason.slice(0, 400) : ''
        guards.push({
          id: `disk-guard-${key}-${sid}-${event.at || ''}-${event.kind}`,
          at,
          action,
          reason,
          toolCalls,
          envelope,
          edits,
          session: sid,
          repo: label,
          repoKey: key,
          shadow: Boolean(event.shadow),
        })
        timeline.push({
          id: `disk-event-guard-${key}-${sid}-${event.at || ''}-${event.kind}`,
          at,
          kind: 'guard',
          severity: action === 'abort' ? 'error' : 'warn',
          repo: label,
          repoKey: key,
          session: sid,
          detail: `${action === 'abort' ? 'still-stuck notice' : action === 'held' ? 'queued nudge' : 'redirect'}`
            + `, ${toolCalls} tool call(s)${reason ? ` · ${reason}` : ''}`,
          data: { action, toolCalls, envelope },
        })
      }
      if (event.kind === 'turn') {
        guardTurns.push({
          id: `disk-guard-turn-${key}-${sid}-${event.turn_key || ''}-${event.at || ''}`,
          at,
          session: sid,
          repo: label,
          repoKey: key,
          turnKey: event.turn_key === undefined || event.turn_key === null ? '' : String(event.turn_key),
          toolCalls,
          edits,
          nudges: integer(event.nudges),
          aborted: Boolean(event.aborted),
          verifications: integer(event.verifications),
          resolvedProxy: Boolean(event.resolved_proxy),
          judgeTokens: integer(event.judge_tokens),
          writerTokens: integer(event.writer_tokens),
          shadow: Boolean(event.shadow),
        })
        if (integer(event.nudges) > 0 || event.aborted) {
          timeline.push({
            id: `disk-event-turn-${key}-${sid}-${event.turn_key || ''}-${event.at || ''}`,
            at,
            kind: 'guard',
            severity: event.aborted ? 'error' : 'warn',
            repo: label,
            repoKey: key,
            session: sid,
            detail: `${integer(event.nudges)} redirect(s), ${event.aborted ? 'still stuck, ' : ''}`
              + `${toolCalls} tool call(s)`,
            data: { nudges: integer(event.nudges), aborted: Boolean(event.aborted), toolCalls },
          })
        }
      }
    }

    for (const path of walkJsonFiles(join(dsh, 'mechanisms'))) {
      const raw = safeReadJson(path)
      if (!raw || !raw.facts || typeof raw.facts !== 'object') continue
      for (const [id, value] of Object.entries(raw.facts)) {
        const text = factText(value)
        if (!text) continue
        facts.push({
          id,
          repoKey: key,
          repo: label,
          text: text.slice(0, 500),
          confidence: factConfidence(value),
          createdAt: factTime(value),
          forgotten: Boolean(value && typeof value === 'object' ? value.forgotten : false),
        })
        if (facts.length >= MAX_FACTS) break
      }
      if (facts.length >= MAX_FACTS) break
    }

  }

  // Deny lists: the fold writes one JSON per checkout under <state>/dsh/repos.
  const pruning = []
  for (const entry of safeReaddir(join(stateHome, 'dsh', 'repos'), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const file = join(stateHome, 'dsh', 'repos', entry.name)
    const raw = safeReadJson(file)
    if (!raw || !Array.isArray(raw.tools)) continue
    const repo = matchRepo(repos, raw.root)
    const tools = raw.tools.filter(tool => typeof tool === 'string' && tool)
    const record = {
      id: entry.name,
      file,
      root: typeof raw.root === 'string' ? raw.root : '',
      repoKey: repo?.key || '',
      repo: repo?.label || repoName(raw.root),
      tools,
      updatedAt: iso(safeStat(file)?.mtimeMs),
    }
    pruning.push(record)
    if (repo) repo.prunedTools += tools.length
  }

  // Facts are counted per repository after the loop.
  for (const fact of facts) {
    const repo = repos.find(item => item.key === fact.repoKey)
    if (repo) repo.facts += 1
  }

  // Aggregate repositories.
  for (const repo of repos) {
    const rows = [...sessionMap.values()].filter(session => session.repoKey === repo.key)
    repo.sessions = rows.length
    repo.folded = rows.filter(session => session.folded).length
    const times = rows.map(session => session.updatedAt || session.startedAt).filter(Boolean).sort()
    repo.lastSeen = times.length ? times[times.length - 1] : null
  }

  const newestFirst = (a, b) => (Date.parse(b.at || '') || 0) - (Date.parse(a.at || '') || 0)

  return {
    repos,
    sessions: [...sessionMap.values()],
    facts,
    pruning,
    timeline,
    guards: guards.sort(newestFirst).slice(0, MAX_GUARD_EVENTS),
    guardTurns: guardTurns.sort(newestFirst).slice(0, MAX_GUARD_TURNS),
  }
}

function readHealth(stateHome, options) {
  const dsh = join(stateHome, 'dsh')
  const logTail = tailLines(join(dsh, 'plugin.log')).slice(-MAX_LOG_LINES)
  const noticesTail = tailLines(join(dsh, 'notices.log')).slice(-40)
  const sidecallRaw = safeReadJson(join(dsh, 'sidecall.json'))
  const sidecall = sidecallRaw
    ? {
        advertised: true,
        port: integer(sidecallRaw.port),
        pid: integer(sidecallRaw.pid),
        ageMs: sidecallRaw.started ? Math.max(0, Date.now() - Number(sidecallRaw.started)) : null,
        alive: isProcessAlive(integer(sidecallRaw.pid)),
      }
    : { advertised: false, alive: false }
  let spoolFiles = 0
  let spoolBytes = 0
  for (const entry of safeReaddir(join(stateHome, 'dsh-sessions'), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
    spoolFiles += 1
    spoolBytes += safeStat(join(stateHome, 'dsh-sessions', entry.name))?.size || 0
  }
  const lastError = [...logTail].reverse()
    .find(line => /\b(error|failed|unavailable|cannot|timeout)\b/i.test(line)) || null
  const config = safeReadJson(join(stateHome, 'config.json')) || {}
  const effective = { ...config, ...(options?.config || {}) }
  return {
    logTail,
    noticesTail,
    lastError,
    sidecall,
    spool: { files: spoolFiles, bytes: spoolBytes },
    config: {
      microskills: effective.microskills ?? 'auto',
      toolprune: effective.toolprune ?? 'auto',
      loopguard: effective.loopguard ?? 'on',
      mode: effective.mode ?? 'auto',
    },
  }
}

function listenable(value) {
  return value === undefined || value === null ? null : String(value)
}

export function createActivity(options = {}) {
  const stateHome = resolve(options.stateHome || join(process.env.USERPROFILE || '',
    '.tokeneconomizer'))
  const liveEvents = []
  const liveSessions = new Map()
  let sequence = 0
  let disposed = false
  let clientSeenAt = null
  const now = typeof options.now === 'function' ? options.now : Date.now

  function record(input = {}) {
    if (disposed || !input || typeof input !== 'object') return
    const kind = String(input.kind || 'notice')
    const at = iso(input.at) || new Date(now()).toISOString()
    const sid = input.session ? String(input.session) : ''
    const repo = listenable(input.repo)
    const event = {
      id: `live-${++sequence}`,
      at,
      kind,
      severity: severityOf(kind, input),
      title: eventTitle(kind),
      detail: typeof input.detail === 'string' ? input.detail.slice(0, 500) : undefined,
      repo: repo || undefined,
      session: sid || undefined,
      data: cloneData(input.data),
    }

    if (sid) {
      let session = liveSessions.get(sid)
      if (!session) {
        session = {
          id: sid,
          shortId: shortId(sid),
          repoKey: input.repoKey ? String(input.repoKey) : '',
          repo: repo || '',
          cwd: typeof input.cwd === 'string' ? input.cwd : '',
          source: 'live',
          startedAt: kind === 'session.start' ? at : null,
          updatedAt: at,
          folded: false,
          status: 'live',
          turns: 0,
          toolCalls: 0,
          failures: 0,
          nudges: 0,
          aborts: 0,
          injectedFacts: 0,
          injectedChars: 0,
          usage: emptyUsage(),
          model: '',
          live: true,
        }
        liveSessions.set(sid, session)
      }
      session.updatedAt = at
      if (kind === 'session.start') {
        session.status = 'live'
        session.startedAt = session.startedAt || at
      } else if (kind === 'session.end') {
        session.status = 'ended'
      } else if (kind === 'inject') {
        session.injectedFacts += integer(input.data?.facts)
        session.injectedChars += integer(input.data?.chars)
      } else if (kind === 'prune') {
        session.prunedTools = (session.prunedTools || 0) + integer(input.data?.tools?.length)
      } else if (kind === 'tool') {
        session.toolCalls += 1
        if (input.failed) session.failures += 1
      } else if (kind === 'guard') {
        session.nudges += 1
      } else if (kind === 'usage') {
        addUsage(session.usage, input.usage)
      }
    }

    if (kind === 'usage' || (kind === 'tool' && !input.failed)) return
    liveEvents.push(event)
    if (liveEvents.length > MAX_RING) liveEvents.splice(0, liveEvents.length - MAX_RING)
  }

  function snapshot(query = {}) {
    const limit = Math.min(MAX_TIMELINE, Math.max(1, integer(query.limit) || MAX_TIMELINE))
    const disk = collectDisk(stateHome)
    const health = readHealth(stateHome, options)

    const sessions = new Map(disk.sessions.map(session => [session.id, session]))
    for (const live of liveSessions.values()) {
      const existing = sessions.get(live.id)
      if (existing) {
        existing.status = live.status
        existing.live = true
        existing.updatedAt = live.updatedAt || existing.updatedAt
        existing.startedAt = existing.startedAt || live.startedAt
        existing.toolCalls = Math.max(existing.toolCalls, live.toolCalls)
        existing.failures = Math.max(existing.failures, live.failures)
        existing.nudges = Math.max(existing.nudges, live.nudges)
        existing.aborts = Math.max(existing.aborts || 0, live.aborts || 0)
        existing.injectedFacts = Math.max(existing.injectedFacts, live.injectedFacts)
        existing.injectedChars = Math.max(existing.injectedChars, live.injectedChars)
        existing.prunedTools = Math.max(existing.prunedTools || 0, live.prunedTools || 0)
        existing.usage = existing.usage || live.usage
        existing.repoKey = existing.repoKey || live.repoKey
        existing.repo = existing.repo || live.repo
        existing.cwd = existing.cwd || live.cwd
      } else {
        sessions.set(live.id, live)
      }
    }

    let rows = [...sessions.values()]
    let facts = disk.facts
    let pruning = disk.pruning
    let repos = disk.repos
    const availableRepos = repos.map(item => ({ ...item }))
    let timeline = [...disk.timeline, ...liveEvents]
    let guards = disk.guards
    let guardTurns = disk.guardTurns

    const filter = typeof query.repo === 'string' && query.repo
      ? query.repo.toLowerCase()
      : ''
    if (filter) {
      const match = item => String(item.repoKey || '').toLowerCase() === filter
        || String(item.repo || '').toLowerCase() === filter
      rows = rows.filter(match)
      facts = facts.filter(match)
      pruning = pruning.filter(match)
      repos = repos.filter(match)
      timeline = timeline.filter(match)
      guards = guards.filter(match)
      guardTurns = guardTurns.filter(match)
    }

    // A session that only exists in the live map still contributes its repository row.
    if (!filter) {
      for (const repo of repos) {
        const repoRows = rows.filter(session => session.repoKey === repo.key)
        repo.sessions = repoRows.length
        repo.folded = repoRows.filter(session => session.folded).length
      }
    }

    const seen = new Set()
    timeline = timeline
      .filter(item => item && item.at)
      .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
      .filter(item => {
        const time = Math.floor((Date.parse(item.at) || 0) / 60_000)
        const key = `${item.kind}|${item.session || ''}|${item.repoKey || ''}|${time}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .slice(0, limit)

    const usage = emptyUsage()
    for (const session of rows) addUsage(usage, session.usage)

    const summary = {
      sessions: rows.length,
      folded: rows.filter(session => session.folded).length,
      facts: facts.length,
      injectedFacts: rows.reduce((sum, session) => sum + integer(session.injectedFacts), 0),
      injectedChars: rows.reduce((sum, session) => sum + integer(session.injectedChars), 0),
      toolCalls: rows.reduce((sum, session) => sum + integer(session.toolCalls), 0),
      failures: rows.reduce((sum, session) => sum + integer(session.failures), 0),
      prunedTools: Math.max(
        rows.reduce((sum, session) => sum + integer(session.prunedTools), 0),
        pruning.reduce((sum, item) => sum + item.tools.length, 0),
      ),
      nudges: rows.reduce((sum, session) => sum + integer(session.nudges), 0),
      aborts: rows.reduce((sum, session) => sum + integer(session.aborts), 0),
      guardTurns: guardTurns.length,
      usage,
    }

    const skillGroups = []
    for (const repo of repos) {
      const repoFacts = facts.filter(fact => fact.repoKey === repo.key)
      if (!repoFacts.length) continue
      const injected = rows.filter(session => session.repoKey === repo.key
        && session.injectedFacts > 0)
        .sort((a, b) => (Date.parse(b.updatedAt || b.startedAt || '') || 0)
          - (Date.parse(a.updatedAt || a.startedAt || '') || 0))
      skillGroups.push({
        repoKey: repo.key,
        repo: repo.label,
        facts: repoFacts,
        injectedAt: injected[0]?.updatedAt || injected[0]?.startedAt || null,
        injectedChars: injected.reduce((sum, session) => sum + integer(session.injectedChars), 0),
      })
    }

    return {
      ok: true,
      generatedAt: new Date(now()).toISOString(),
      plugin: {
        mounted: true,
        stateRoot: stateHome,
        python: options.python && options.python.path
          ? { available: true, path: String(options.python.path), source: options.python.source || '' }
          : { available: false, path: '', source: '' },
        client: (() => {
          try {
            return typeof options.clientPath === 'function' ? (options.clientPath() || null) : null
          } catch {
            return null
          }
        })(),
        clientSeenAt,
        config: health.config,
      },
      summary,
      availableRepos,
      repos,
      sessions: rows.sort((a, b) => (Date.parse(b.updatedAt || '') || 0)
        - (Date.parse(a.updatedAt || '') || 0)).slice(0, MAX_SESSIONS),
      timeline,
      microskills: skillGroups,
      guards,
      guardTurns,
      pruning,
      health,
    }
  }

  function markClientSeen() {
    clientSeenAt = new Date(now()).toISOString()
    return clientSeenAt
  }

  function dispose() {
    disposed = true
    liveEvents.length = 0
    liveSessions.clear()
  }

  return { record, snapshot, dispose, markClientSeen, stateHome, repoName }
}

export function isTrustedRequest(request, webServer) {
  if (!request || !isLoopbackAddress(request.socket?.remoteAddress)) return false
  const hostHeader = request.headers?.host
  if (typeof hostHeader !== 'string' || hostHeader.length === 0) return false
  let origin
  try {
    origin = new URL(`http://${hostHeader}`)
  } catch {
    return false
  }
  if (!isLoopbackHost(origin.hostname)) return false
  const secFetchSite = request.headers?.['sec-fetch-site']
  if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') return false
  const originHeader = request.headers?.origin
  if (typeof originHeader === 'string' && originHeader.length > 0) {
    try {
      if (new URL(originHeader).host !== origin.host) return false
    } catch {
      return false
    }
  }
  if (typeof webServer?.isTrustedRequest === 'function') {
    try {
      return webServer.isTrustedRequest(request) !== false
    } catch {
      return false
    }
  }
  return true
}

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]'
    || isLoopbackAddress(hostname)
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string' || !address) return false
  const text = address.toLowerCase()
  if (text === '::1' || text === 'localhost') return true
  if (text.startsWith('::ffff:')) return isIPv4Loopback(text.slice(7))
  return isIPv4Loopback(text)
}

function isIPv4Loopback(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  return match !== null && match[1] === '127'
}

function writeJson(res, status, body) {
  const text = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('referrer-policy', 'no-referrer')
  res.end(text)
}

/** HTTP entry used by the route; exported so the tests can drive it directly. */
export function handleActivityRequest(request, response, webServer, activity) {
  if (!isTrustedRequest(request, webServer)) {
    writeJson(response, 403, { ok: false, error: 'forbidden: loopback-only' })
    return
  }
  if (request.method !== 'GET') {
    response.setHeader('allow', 'GET')
    writeJson(response, 405, { ok: false, error: `method not allowed: ${request.method}` })
    return
  }
  let url
  try {
    url = new URL(request.url || '/', 'http://localhost')
  } catch {
    writeJson(response, 400, { ok: false, error: 'invalid url' })
    return
  }
  try {
    if (url.searchParams.get('client') === '1') {
      activity.markClientSeen()
      response.statusCode = 204
      response.setHeader('cache-control', 'no-store')
      response.end()
      return
    }
    const data = activity.snapshot({
      limit: url.searchParams.get('limit') || undefined,
      repo: url.searchParams.get('repo') || undefined,
    })
    writeJson(response, 200, data)
  } catch (error) {
    writeJson(response, 500, { ok: false, error: error?.message || 'activity snapshot failed' })
  }
}

function bridge() {
  const holder = globalThis
  if (!holder[ACTIVITY_BRIDGE]) {
    holder[ACTIVITY_BRIDGE] = { current: null, installed: false }
  }
  return holder[ACTIVITY_BRIDGE]
}

/**
 * Register the read-only route once per process.  A later plugin activation updates
 * `bridge.current`; the original handler keeps serving the newest activity object.
 */
export function installActivityRoute(ctx, activity, options = {}) {
  const state = bridge()
  state.current = activity
  const log = message => {
    try {
      options.log?.(message)
    } catch {
      // logging must not fail activation
    }
  }
  if (state.installed) {
    return () => {
      if (state.current === activity) state.current = null
    }
  }
  const install = scoped => {
    if (state.installed) return
    const webServer = scoped?.webServer
    if (!webServer || typeof webServer.register !== 'function') return
    try {
      webServer.register({
        kind: 'exact',
        path: ACTIVITY_PATH,
        handler: (request, response) => {
          const current = bridge().current
          if (!current) {
            writeJson(response, 503, { ok: false, error: 'TokenEconomizer is not active' })
            return
          }
          handleActivityRequest(request, response, webServer, current)
        },
      })
      state.installed = true
    } catch (error) {
      // A previous generation of the route may still be installed; keep the bridge
      // alive so its handler serves the new activity object.
      state.installed = true
      log(`TokenEconomizer: cannot register the activity route: ${error.message}`)
    }
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['webServer'], install)
    else install({ webServer: ctx.get?.('webServer') })
  } catch (error) {
    log(`TokenEconomizer: webServer unavailable; the activity panel has no data route: ${error.message}`)
  }
  return () => {
    if (state.current === activity) state.current = null
  }
}
