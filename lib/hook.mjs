/**
 * Spawning the vendored TokenEconomizer Python hook, and appending rows to the session spool.
 * The hook is the same fail-open entry point every TokenEconomizer host uses: JSON on stdin,
 * one JSON object on stdout, and `{}` on every internal error.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseHookOutput, sessionSpoolPath } from './protocol.mjs'

const DEFAULT_TIMEOUT_MS = 20000

export function createHookRunner(options) {
  const {
    pluginRoot,
    stateHome,
    python,
    env: baseEnv,
    logger,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    configEnv = {},
  } = options
  const bootstrap = join(pluginRoot, 'vendor', 'plugin', 'scripts', 'te_bootstrap.py')
  const core = join(pluginRoot, 'vendor')
  const plugin = join(pluginRoot, 'vendor', 'plugin')

  function log(message) {
    try {
      logger?.warn?.(message)
    } catch {
      // logging must never fail a hook
    }
  }

  function environment() {
    const env = {
      ...baseEnv,
      TE_CORE_PATH: core,
      TE_PLUGIN_ROOT: plugin,
      TOKENECONOMIZER_HOME: stateHome,
      TE_HOST: 'dsh',
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      ...configEnv,
    }
    return env
  }

  function appendRow(sessionId, row) {
    const path = sessionSpoolPath(stateHome, sessionId)
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      appendFileSync(path, `${JSON.stringify(row)}\n`, 'utf8')
      try {
        chmodSync(path, 0o600)
      } catch {
        // Windows keeps the containing directory private instead
      }
      return true
    } catch (error) {
      log(`TokenEconomizer: cannot append to ${path}: ${error.message}`)
      return false
    }
  }

  /**
   * Run one hook. Never throws: a missing interpreter or a crashing hook returns `{}` so the
   * conversation continues exactly as it would without the plugin.
   */
  function run(payload, options = {}) {
    return new Promise(resolve => {
      if (!python) {
        log('TokenEconomizer: no Python 3.10+ found; hooks are disabled (set config.python)')
        resolve({})
        return
      }
      if (!existsSync(bootstrap)) {
        log(`TokenEconomizer: missing hook bootstrap at ${bootstrap}`)
        resolve({})
        return
      }
      const cwd = options.cwd && existsSync(options.cwd) ? options.cwd : process.cwd()
      const timeout = options.timeoutMs || timeoutMs
      let settled = false
      let child
      try {
        child = spawn(python, ['-E', '-s', '-X', 'utf8', bootstrap, 'hook', '--host', 'dsh'], {
          cwd,
          env: environment(),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        })
      } catch (error) {
        log(`TokenEconomizer: cannot start the hook: ${error.message}`)
        resolve({})
        return
      }
      let stdout = ''
      let stderr = ''
      const finish = (output) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(output)
      }
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // already gone
        }
        log(`TokenEconomizer: hook ${payload.hook_event_name} timed out after ${timeout}ms`)
        finish({})
      }, timeout)
      child.stdout?.setEncoding('utf8')
      child.stderr?.setEncoding('utf8')
      child.stdout?.on('data', chunk => {
        stdout += chunk
        if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000)
      })
      child.stderr?.on('data', chunk => {
        stderr += chunk
        if (stderr.length > 200_000) stderr = stderr.slice(-100_000)
      })
      child.on('error', error => {
        log(`TokenEconomizer: hook process error: ${error.message}`)
        finish({})
      })
      child.on('close', code => {
        if (code !== 0 && stderr.trim()) {
          log(`TokenEconomizer: hook ${payload.hook_event_name} exited ${code}: `
            + stderr.trim().split(/\r?\n/).slice(-3).join(' | '))
        }
        finish(parseHookOutput(stdout))
      })
      try {
        child.stdin?.end(JSON.stringify(payload))
      } catch (error) {
        log(`TokenEconomizer: cannot write hook input: ${error.message}`)
        try {
          child.kill()
        } catch {
          // already gone
        }
        finish({})
      }
    })
  }

  return { run, appendRow, spoolPath: sessionId => sessionSpoolPath(stateHome, sessionId) }
}
