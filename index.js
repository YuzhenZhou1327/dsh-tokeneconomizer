/**
 * TokenEconomizer for DeepSeek Harness.
 *
 * The Python mechanisms are the vendored, MIT-licensed TokenEconomizer package in `vendor/`.
 * This half maps DSH's Cordis events to the hook contract those mechanisms already speak:
 *
 *   agent/created        -> SessionStart (inject the cached micro-skills, fold pending sessions)
 *   agent/inbox/claimed  -> UserPromptSubmit once per turn (opens the loop guard's turn)
 *   tools/post-execute   -> PostToolUse with the result's text and its `is_error`
 *   agent/turn-stopping  -> Stop (closes the turn; green turns feed the envelope)
 *   agent/disposed       -> SessionEnd (the Python side spawns `te fold` detached)
 *   session/event        -> append model token usage to the session's spool
 *
 * Tool pruning is applied locally: the Python fold writes a per-checkout deny list under
 * `<state root>/dsh/repos/`, and this half calls `agent.ctx.tools.restrict({ deny })` at session
 * start.  Paid side calls (the stuck judge, the proposer) run through a loopback endpoint backed
 * by `ctx.llm.stream`, so no extra CLI or key is needed.
 */
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createActivity, installActivityRoute } from './lib/activity-projection.mjs'
import { createHookRunner } from './lib/hook.mjs'
import {
  additionalContextOf,
  findPython,
  isSubagent,
  knownToolNames,
  messageText,
  parentSessionId,
  pickDenyList,
  pluginRootOf,
  sessionCwd,
  systemMessageOf,
  toolOutcome,
  usageRow,
} from './lib/protocol.mjs'
import { startSidecallServer } from './lib/sidecall.mjs'

export const inject = ['agents', 'tools']

const PLUGIN_ROOT = pluginRootOf(import.meta.url)
const SESSION_START_TIMEOUT_MS = 30000
const SESSION_END_TIMEOUT_MS = 30000
const TOOL_TIMEOUT_MS = 60000
const STOP_TIMEOUT_MS = 15000

function expandHome(path) {
  if (typeof path !== 'string' || !path) return path
  if (path === '~') return homedir()
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2))
  return path
}

function stateHomeOf(config) {
  return resolve(expandHome(config.stateHome) || process.env.TOKENECONOMIZER_HOME
    || join(homedir(), '.tokeneconomizer'))
}

function pluginLogger(ctx, stateHome) {
  // Callable and method-bearing: most call sites log one line, while `hook.mjs` and
  // `sidecall.mjs` take a `logger` object with warn/info.
  const log = message => {
    try {
      ctx.logger?.warn?.(message)
    } catch {
      // logging must not fail the plugin
    }
    appendStateLog(stateHome, 'plugin.log', message)
  }
  log.info = message => {
    try {
      ctx.logger?.info?.(message)
    } catch {
      // ignore
    }
  }
  log.warn = log
  log.error = log
  return log
}

function appendStateLog(stateHome, name, message) {
  try {
    const dir = join(stateHome, 'dsh')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, name)
    appendFileSync(path, `${new Date().toISOString()} ${message}\n`, 'utf8')
    try {
      chmodSync(path, 0o600)
    } catch {
      // Windows: the directory ACL is the boundary
    }
  } catch {
    // a logging failure is never the plugin's failure
  }
}

function assertPythonVersion(python, log) {
  try {
    const result = spawnSync(python, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'], {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    })
    if (result.status !== 0) {
      log(`TokenEconomizer: ${python} did not run (${result.error?.message || result.status})`)
      return false
    }
    const match = /^(\d+)\.(\d+)/.exec(String(result.stdout || '').trim())
    if (!match || Number(match[1]) < 3 || (Number(match[1]) === 3 && Number(match[2]) < 10)) {
      log(`TokenEconomizer: ${python} is older than Python 3.10; hooks are disabled`)
      return false
    }
    return true
  } catch (error) {
    log(`TokenEconomizer: cannot check ${python}: ${error.message}`)
    return false
  }
}

function readDenyLists(stateHome) {
  const dir = join(stateHome, 'dsh', 'repos')
  const entries = []
  let names = []
  try {
    names = readdirSync(dir).filter(name => name.endsWith('.json'))
  } catch {
    return entries
  }
  for (const name of names) {
    try {
      const value = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (value && typeof value.root === 'string' && Array.isArray(value.tools)) entries.push(value)
    } catch {
      // a half-written or foreign file is not a policy
    }
  }
  return entries
}

function toolNames(ctx, agent) {
  const attempts = [
    () => ctx.tools?.definitions?.(agent),
    () => agent?.ctx?.tools?.definitions?.(agent),
    () => ctx.tools?.definitions?.(),
  ]
  for (const attempt of attempts) {
    try {
      const names = knownToolNames(attempt())
      if (names.length) return names
    } catch {
      // try the next scope
    }
  }
  return []
}

function applyDenyList(ctx, agent, stateHome, log) {
  if (agent?.ctx?.tools?.restrict === undefined) return []
  const cwd = sessionCwd(agent)
  const deny = pickDenyList(readDenyLists(stateHome), cwd)
  if (!deny.length) return []
  const known = new Set(toolNames(ctx, agent))
  if (known.size === 0) return []
  const filtered = deny.filter(name => name !== 'run_code' && known.has(name))
  if (!filtered.length) return []
  try {
    agent.ctx.tools.restrict({ deny: filtered })
    log(`TokenEconomizer: removed ${filtered.length} tool(s) this repository never used: `
      + filtered.slice(0, 8).join(', '))
    return filtered
  } catch (error) {
    log(`TokenEconomizer: cannot apply the tool deny list: ${error.message}`)
    return []
  }
}

let cachedUserMessageFactory
async function userMessage(text) {
  if (cachedUserMessageFactory === undefined) {
    try {
      const llm = await import('@deepseek-ai/dsh-llm')
      cachedUserMessageFactory = typeof llm.createUserMessage === 'function'
        ? llm.createUserMessage
        : null
    } catch {
      cachedUserMessageFactory = null
    }
  }
  if (cachedUserMessageFactory) {
    return cachedUserMessageFactory({
      content: [{ type: 'text', text }],
      source: { kind: 'tokeneconomizer' },
    })
  }
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'tokeneconomizer' },
  }
}

function postToolPayload(state, exec, result) {
  const outcome = toolOutcome(result, exec?.name)
  return {
    session_id: state.sid,
    cwd: state.cwd,
    hook_event_name: 'PostToolUse',
    tool_name: exec?.name || 'unknown',
    tool_input: exec?.arguments && typeof exec.arguments === 'object' ? exec.arguments : {},
    tool_use_id: String(exec?.callId || ''),
    ...(outcome.failed
      ? { error: outcome.text || 'tool failed', is_error: true, exit_code: outcome.code }
      : { tool_response: outcome.text, is_error: false, exit_code: outcome.code }),
  }
}

function subagentToolRow(state, exec, result) {
  const outcome = toolOutcome(result, exec?.name)
  return {
    hook_event_name: 'PostToolUse',
    cwd: state.cwd,
    tool_name: exec?.name || 'unknown',
    tool_input: exec?.arguments && typeof exec.arguments === 'object' ? exec.arguments : {},
    tool_use_id: String(exec?.callId || ''),
    ...(outcome.failed
      ? { error: outcome.text || 'tool failed', is_error: true, exit_code: outcome.code }
      : { tool_response: outcome.text, is_error: false, exit_code: outcome.code }),
  }
}

function mergeDecision(decision, contexts) {
  const base = decision && typeof decision === 'object' ? decision : { kind: 'accept' }
  if (!contexts.length) return base
  return { ...base, additionalContexts: [...(base.additionalContexts || []), ...contexts] }
}

/**
 * Mount the host plugin.  `config` is optional; every field has a working default:
 * `python`, `stateHome`, `enabled`, `sidecall`, `microskills`, `toolprune`, `loopguard`,
 * `mode`, `paidModel`, `foldSync`.
 */
export function apply(ctx, config = {}) {
  const options = config && typeof config === 'object' ? config : {}
  if (options.enabled === false) return () => {}
  const stateHome = stateHomeOf(options)
  const log = pluginLogger(ctx, stateHome)

  const found = findPython({ python: options.python, env: process.env })
  const python = found && assertPythonVersion(found.path, log) ? found.path : null
  if (python) log(`TokenEconomizer: using Python at ${python} (${found.source})`)

  const configEnv = {}
  if (options.microskills) configEnv.TE_MICROSKILLS = String(options.microskills)
  if (options.toolprune) configEnv.TE_TOOLPRUNE = String(options.toolprune)
  if (options.loopguard) configEnv.TE_LOOPGUARD = String(options.loopguard)
  if (options.mode) configEnv.TE_MODE = String(options.mode)
  if (options.paidModel) configEnv.TE_DSH_PAID_MODEL = String(options.paidModel)
  if (options.foldSync) configEnv.TE_FOLD_SYNC = '1'

  const runner = createHookRunner({
    pluginRoot: PLUGIN_ROOT,
    stateHome,
    python,
    env: process.env,
    logger: log,
    configEnv,
  })

  const activityConfig = {}
  for (const key of ['microskills', 'toolprune', 'loopguard', 'mode']) {
    if (options[key] !== undefined) activityConfig[key] = options[key]
  }
  const activity = createActivity({
    stateHome,
    python: python ? { path: python, source: found?.source } : null,
    config: activityConfig,
    clientPath: () => {
      try {
        return ctx.get?.('clientModules')?.clientPath?.('dsh-tokeneconomizer') || null
      } catch {
        return null
      }
    },
  })
  const disposeActivityRoute = installActivityRoute(ctx, activity, { log })

  const sessions = new Map()
  let sidecall
  let closing = false

  function ensureState(agent) {
    const sid = agent?.session?.id
    if (!sid) return undefined
    let state = sessions.get(sid)
    if (state) return state
    state = {
      sid: String(sid),
      subagent: isSubagent(agent),
      parent: parentSessionId(agent),
      cwd: sessionCwd(agent),
      catalog: [],
      lastTurn: undefined,
    }
    sessions.set(state.sid, state)
    return state
  }

  function logNotice(text) {
    if (!text) return
    log(text.startsWith('TokenEconomizer') ? text : `TokenEconomizer: ${text}`)
    appendStateLog(stateHome, 'notices.log', text)
    activity.record({ kind: 'notice', detail: text })
  }

  async function sessionStart(agent, source, state) {
    // Apply the previous fold's deny list first, so the catalog this session records (and
    // tool pruning later learns from) names only the tools the agent can actually call.
    const denied = new Set(applyDenyList(ctx, agent, stateHome, log))
    const repo = basename(state.cwd) || 'workspace'
    activity.record({
      kind: 'session.start',
      session: state.sid,
      cwd: state.cwd,
      repo,
      detail: source || 'startup',
    })
    if (denied.size) {
      activity.record({
        kind: 'prune',
        session: state.sid,
        repo,
        data: { tools: [...denied] },
      })
    }
    state.catalog = toolNames(ctx, agent)
      .filter(name => name !== 'run_code' && !denied.has(name))
    const output = await runner.run({
      session_id: state.sid,
      cwd: state.cwd,
      hook_event_name: 'SessionStart',
      source: source || 'startup',
      tool_catalog: state.catalog,
    }, { cwd: state.cwd, timeoutMs: SESSION_START_TIMEOUT_MS })
    const text = additionalContextOf(output)
    if (text) {
      activity.record({
        kind: 'inject',
        session: state.sid,
        repo,
        detail: `session context, ${text.length} chars`,
        data: { chars: text.length },
      })
      try {
        await agent.inject(await userMessage(text))
      } catch (error) {
        log(`TokenEconomizer: cannot inject the session context: ${error.message}`)
      }
    }
    logNotice(systemMessageOf(output))
  }

  async function userPrompt(state, turn, message) {
    if (state.lastTurn === turn) return
    state.lastTurn = turn
    const prompt = messageText(message)
    const output = await runner.run({
      session_id: state.sid,
      cwd: state.cwd,
      hook_event_name: 'UserPromptSubmit',
      prompt,
      prompt_id: String(turn),
    }, { cwd: state.cwd })
    const text = additionalContextOf(output)
    if (text && (message?.source?.kind === 'user' || message?.source?.kind === 'schedule')) {
      // Only a repomap-style prompt context would land here; the default micro-skills ride on
      // SessionStart.  Injecting it as a next-step message keeps it out of the prompt itself.
      const agent = ctx.agents?.get?.(state.sid)
      if (agent) {
        try {
          await agent.inject(await userMessage(text))
        } catch (error) {
          log(`TokenEconomizer: cannot inject the prompt context: ${error.message}`)
        }
      }
    }
    logNotice(systemMessageOf(output))
  }

  async function postTool(agent, exec, result) {
    const state = ensureState(agent)
    if (!state) return []
    if (state.subagent) {
      if (state.parent) runner.appendRow(state.parent, subagentToolRow(state, exec, result))
      return []
    }
    const outcome = toolOutcome(result, exec?.name)
    activity.record({
      kind: 'tool',
      session: state.sid,
      repo: basename(state.cwd) || 'workspace',
      failed: outcome.failed,
      data: { tool: String(exec?.name || '') },
    })
    const output = await runner.run(postToolPayload(state, exec, result),
      { cwd: state.cwd, timeoutMs: TOOL_TIMEOUT_MS })
    logNotice(systemMessageOf(output))
    const text = additionalContextOf(output)
    if (text) {
      activity.record({
        kind: 'guard',
        session: state.sid,
        repo: basename(state.cwd) || 'workspace',
        detail: `tool guard, ${text.length} chars`,
        data: { chars: text.length },
      })
    }
    return text ? [await userMessage(text)] : []
  }

  async function stop(agent, state) {
    if (state.subagent) return
    const output = await runner.run({
      session_id: state.sid,
      cwd: state.cwd,
      hook_event_name: 'Stop',
      stop_hook_active: false,
    }, { cwd: state.cwd, timeoutMs: STOP_TIMEOUT_MS })
    const text = additionalContextOf(output)
    if (text) {
      activity.record({
        kind: 'guard',
        session: state.sid,
        repo: basename(state.cwd) || 'workspace',
        detail: `turn stop, ${text.length} chars`,
        data: { chars: text.length },
      })
    }
    logNotice(systemMessageOf(output))
  }

  async function sessionEnd(agent, state) {
    if (state.subagent) {
      sessions.delete(state.sid)
      return
    }
    activity.record({
      kind: 'session.end',
      session: state.sid,
      repo: basename(state.cwd) || 'workspace',
    })
    try {
      await runner.run({
        session_id: state.sid,
        cwd: state.cwd,
        hook_event_name: 'SessionEnd',
        reason: 'disposed',
      }, { cwd: state.cwd, timeoutMs: SESSION_END_TIMEOUT_MS })
    } catch (error) {
      log(`TokenEconomizer: session end hook failed: ${error.message}`)
    }
    sessions.delete(state.sid)
  }

  const disposers = []

  disposers.push(ctx.on('agent/created', async ({ agent, source }) => {
    const state = ensureState(agent)
    if (!state) return
    try {
      if (!state.subagent) await sessionStart(agent, source, state)
      else applyDenyList(ctx, agent, stateHome, log)
    } catch (error) {
      log(`TokenEconomizer: session start failed: ${error.message}`)
    }
  }))

  disposers.push(ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    const state = ensureState(agent)
    if (!state || state.subagent) return
    const kind = message?.source?.kind
    // Human prompts are `user`; a scheduled reminder is a human prompt too, while injected
    // contexts (skills, memory, time, TokenEconomizer itself) carry their producer's kind and
    // must not open a turn.
    if (kind !== undefined && kind !== 'user' && kind !== 'schedule') return
    if (!messageText(message).trim()) return
    void userPrompt(state, turn, message).catch(error => {
      log(`TokenEconomizer: prompt hook failed: ${error.message}`)
    })
  }))

  disposers.push(ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    try {
      const contexts = await postTool(exec?.agent, exec, result)
      return mergeDecision(decision, contexts)
    } catch (error) {
      log(`TokenEconomizer: tool hook failed: ${error.message}`)
      return decision
    }
  }))

  disposers.push(ctx.on('agent/turn-stopping', async ({ agent }) => {
    const state = ensureState(agent)
    if (!state || state.subagent) return
    try {
      await stop(agent, state)
    } catch (error) {
      log(`TokenEconomizer: stop hook failed: ${error.message}`)
    }
  }))

  disposers.push(ctx.on('agent/disposed', ({ agent }) => {
    const state = ensureState(agent)
    if (!state) return
    void sessionEnd(agent, state).catch(error => {
      log(`TokenEconomizer: session end failed: ${error.message}`)
    })
  }))

  disposers.push(ctx.on('session/event', (session, event) => {
    if (event?.type !== 'assistant/message') return
    const data = event.data || {}
    const row = usageRow(data.message, data.usage)
    if (!row) return
    const state = sessions.get(String(session?.id || ''))
    if (!state) return
    const target = state.subagent ? state.parent : state.sid
    if (target) {
      runner.appendRow(target, row)
      activity.record({ kind: 'usage', session: target, usage: data.usage })
    }
  }))

  if (options.sidecall !== false) {
    startSidecallServer({ ctx, stateHome, logger: log }).then(handle => {
      sidecall = handle
      if (closing) handle.close()
    }).catch(error => {
      log(`TokenEconomizer: side-call endpoint unavailable: ${error.message}`)
    })
  }

  return () => {
    closing = true
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        // already disposed by the scope
      }
    }
    try {
      disposeActivityRoute?.()
    } catch {
      // route may already be gone
    }
    try {
      activity.dispose()
    } catch {
      // ignore
    }
    try {
      sidecall?.close()
    } catch {
      // already closed
    }
  }
}

// Exported for the unit tests, not part of the plugin surface.
export { readDenyLists, stateHomeOf, toolNames }
