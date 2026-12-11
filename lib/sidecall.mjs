/**
 * The local model endpoint TokenEconomizer's paid side calls use.
 *
 * The Python mechanisms run in a short-lived hook process and cannot call DSH's LLM service.
 * This server runs inside the host plugin, binds to loopback on an ephemeral port, and performs
 * one plain model call on the session's current route through `ctx.llm.stream`.  The port and a
 * random token are written to `<state root>/dsh/sidecall.json`, which the patched
 * `sidecall.dsh_call` reads.  It is not a general proxy: one JSON body, one prompt, one reply.
 */
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeUsage } from './protocol.mjs'

const MAX_BODY = 1_000_000

function sameToken(a, b) {
  const left = Buffer.from(String(a || ''))
  const right = Buffer.from(String(b || ''))
  return left.length === right.length && timingSafeEqual(left, right)
}

function selectionFor(ctx) {
  try {
    for (const agent of ctx.agents?.list?.() || []) {
      if (agent?.session?.header?.origin === 'subagent') continue
      const current = agent?.model?.current?.()
      if (current?.provider && current?.model) return current
    }
  } catch {
    // fall through to the default selection
  }
  try {
    const current = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (current?.provider && current?.model) return current
  } catch {
    // no selection available
  }
  return undefined
}

async function complete(ctx, prompt, requested) {
  const selection = selectionFor(ctx)
  if (!selection) throw new Error('no provider/model selection is available')
  const llm = ctx.get?.('llm')
  if (!llm || typeof llm.stream !== 'function') throw new Error('llm service is unavailable')
  let provider = selection.provider
  let model = selection.model
  if (requested && requested !== 'agent') {
    const value = String(requested)
    const slash = value.indexOf('/')
    if (slash > 0) {
      provider = value.slice(0, slash)
      model = value.slice(slash + 1)
    } else {
      model = value
    }
  }
  const usage = {}
  let text = ''
  let finish
  for await (const chunk of llm.stream({
    provider,
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
  })) {
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      text += chunk.text
    } else if (chunk.type === 'usage' && chunk.usage) {
      Object.assign(usage, normalizeUsage(chunk.usage))
    } else if (chunk.type === 'finish') {
      finish = chunk
    }
  }
  if (finish?.kind === 'error' || finish?.kind === 'aborted') {
    const failure = finish.failure || {}
    throw new Error(failure.message || failure.code || `model request ${finish.kind}`)
  }
  if (!text) throw new Error('the model returned no text')
  return { text, usage, model }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/**
 * Start the endpoint. Returns `{port, token, close}`. `close` removes the advertisement file
 * only when it still carries this server's token, so an HMR restart cannot delete the live one.
 */
export async function startSidecallServer({ ctx, stateHome, logger }) {
  const token = randomBytes(32).toString('hex')
  let port
  const log = (message) => {
    try {
      logger?.warn?.(message)
    } catch {
      // ignore
    }
  }
  const server = createServer(async (req, res) => {
    const reply = (status, body) => {
      if (res.writableEnded) return
      const payload = JSON.stringify(body)
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
        Connection: 'close',
      })
      res.end(payload)
    }
    try {
      if (req.method !== 'POST' || req.url !== '/v1/complete') {
        reply(404, { error: 'not found' })
        return
      }
      if (!sameToken(req.headers['x-tokeneconomizer'], token)) {
        reply(401, { error: 'bad token' })
        return
      }
      const raw = await readBody(req)
      const body = JSON.parse(raw)
      const prompt = typeof body.prompt === 'string' ? body.prompt : ''
      if (!prompt) {
        reply(400, { error: 'prompt is required' })
        return
      }
      const answer = await complete(ctx, prompt, body.model)
      reply(200, answer)
    } catch (error) {
      log(`TokenEconomizer: side call failed: ${error.message}`)
      reply(502, { error: String(error.message || error) })
    }
  })
  server.on('error', error => log(`TokenEconomizer: side-call server error: ${error.message}`))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  port = server.address().port
  const dir = join(stateHome, 'dsh')
  const file = join(dir, 'sidecall.json')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(file, JSON.stringify({ port, token, pid: process.pid, started: Date.now() }),
    { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    // Windows: the directory ACL is the boundary
  }
  server.unref()
  return {
    port,
    token,
    close() {
      try {
        const current = JSON.parse(readFileSync(file, 'utf8'))
        if (current.token === token) rmSync(file, { force: true })
      } catch {
        // already gone or replaced by a newer server
      }
      try {
        server.close()
      } catch {
        // already closed
      }
    },
  }
}
