/**
 * Silence guard test: `say` exits 0 while writing a ~12 ms silent WAV when an
 * English voice is asked to read Chinese. The plugin must report that as a
 * failure instead of claiming the reply was spoken.
 *
 * Runs only on macOS with the Samantha voice installed; skipped otherwise.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (process.platform !== 'darwin') {
  console.log('silent-voice test skipped: not macOS')
  process.exit(0)
}

let listed = ''
try {
  listed = execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' })
} catch { /* treated as missing */ }
if (!/^Samantha\s/m.test(listed)) {
  console.log('silent-voice test skipped: the Samantha voice is not installed')
  process.exit(0)
}

// The plugin publishes to a fixed name in the OS temp directory; isolate it.
const sandbox = mkdtempSync(join(tmpdir(), 'dsh-voice-silence-'))
process.env.TMPDIR = sandbox
// Keep the user's ~/.dsh/voice/settings.json from forcing another voice.
process.env.HOME = sandbox
process.env.DSH_VOICE_MAC_VOICE = 'Samantha'
process.env.DSH_VOICE_MAC_ENGINE = 'say'
process.on('exit', () => rmSync(sandbox, { recursive: true, force: true }))

// Import after the env is set: the plugin reads these at module load.
const { apply } = await import('../index.js')

const routes = new Map()
const tools = new Map()
const disposers = []
const logger = { warn: () => {} }

const webServer = {
  register(route) {
    routes.set(route.path, route)
    return () => routes.delete(route.path)
  },
}

const ctx = {
  logger,
  effect(fn) {
    const dispose = fn()
    disposers.push(dispose)
    return dispose
  },
  systemPrompt: { section: () => () => {} },
  tools: {
    register(definition) {
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  },
  inject(names, callback) {
    const scope = { ...ctx }
    if (names.includes('webServer')) scope.webServer = webServer
    if (names.includes('commands')) {
      scope.commands = { register: () => () => {} }
    }
    callback(scope)
  },
}

apply(ctx)

// Claim page playback so a successful render is not played out loud.
const response = { writeHead() {}, end() {} }
await routes.get('/voice/playback').handler({ method: 'GET', url: '/voice/playback?on=1' }, response)

const speak = tools.get('speak')

for (const text of ['好的', '明白了', '这是一句正常的中文。']) {
  const result = await speak.execute({ text })
  assert.equal(result.ok, false, `silent WAV must fail: ${text}`)
  assert.match(result.reason, /Mandarin voice/, 'the failure names the fix')
}

// Non-Chinese text through the same voice still works.
const english = await speak.execute({ text: 'Hello there.' })
assert.equal(english.ok, true, 'English is not blocked by the silence guard')
assert.match(english.engine, /^say:Samantha/)

for (const dispose of disposers.reverse()) dispose()

console.log('silent-voice test passed')
