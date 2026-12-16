/**
 * Host-half smoke test for the macOS voice plugin.
 *
 * Runs `apply()` against a minimal fake Cordis context, then exercises the
 * pieces that do not need a browser: the registered tool, the HTTP routes, the
 * `/voice` command, the prompt section and a real `say` rendering. Playback is
 * suppressed by marking a live call, so the test does not make noise.
 *
 *   node test/host-smoke.mjs
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The plugin publishes to a fixed name in the OS temp directory, which a
// running instance may already own. Give this process its own TMPDIR so the
// test neither clobbers nor deletes the live plugin's audio.
const sandbox = mkdtempSync(join(tmpdir(), 'dsh-voice-smoke-'))
process.env.TMPDIR = sandbox
// Keep the user's ~/.dsh/voice/settings.json out of the test.
process.env.HOME = sandbox
process.on('exit', () => rmSync(sandbox, { recursive: true, force: true }))

import { apply } from '../index.js'

const routes = new Map()
const tools = new Map()
const commands = new Map()
const disposers = []
let promptSection

const webServer = {
  register(route) {
    routes.set(route.path, route)
    return () => routes.delete(route.path)
  },
}

const commandService = {
  register(definition) {
    commands.set(definition.name, definition)
    return () => commands.delete(definition.name)
  },
}

const logger = { warn: (...args) => console.warn('[warn]', ...args) }

const ctx = {
  logger,
  effect(fn) {
    const dispose = fn()
    assert.equal(typeof dispose, 'function', 'an effect must return a disposer')
    disposers.push(dispose)
    return dispose
  },
  systemPrompt: {
    section(section) {
      promptSection = section
      return () => {}
    },
  },
  tools: {
    register(definition) {
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  },
  inject(names, callback) {
    const scope = { ...ctx }
    if (names.includes('webServer')) scope.webServer = webServer
    if (names.includes('commands')) scope.commands = commandService
    callback(scope)
  },
}

apply(ctx)

assert.ok(routes.has('/voice/playback'), 'playback route registered')
assert.ok(routes.has('/voice/utterance'), 'utterance route registered')
assert.ok(routes.has('/voice/settings'), 'settings route registered')
assert.ok(tools.has('speak'), 'speak tool registered')
assert.ok(commands.has('voice'), '/voice command registered')
assert.ok(promptSection !== undefined, 'prompt section registered')

// Settings route answers the documented defaults.
const settings = await (await routes.get('/voice/settings').resource()).json()
assert.equal(settings.silenceMs, 1500)
assert.equal(settings.bargeActiveMs, 500)

// The command reports success and stops playback on "off".
assert.equal(commands.get('voice').handler({ rawInput: '' }).kind, 'success')
assert.equal(commands.get('voice').handler({ rawInput: 'off' }).kind, 'success')

// The prompt section follows the session's last /voice decision.
const onSession = {
  seq: 1,
  ownEvents: () => [{ type: 'command/run', data: { name: 'voice', args: '' } }],
}
const offSession = {
  seq: 1,
  ownEvents: () => [{ type: 'command/run', data: { name: 'voice', args: 'off' } }],
}
assert.match(promptSection.text({ session: onSession }), /语音模式/)
assert.equal(promptSection.text({ session: offSession }), '')
// DSH 0.2.2 passed the Session through context.agent; 0.3 passes context.session.
assert.match(promptSection.text({ agent: { session: onSession } }), /语音模式/)
assert.equal(promptSection.text({}), '')

// Mark a live call active so speak renders and publishes without playing.
const response = {
  statusCode: 0,
  body: '',
  writeHead(code, headers) {
    this.statusCode = code
    this.headers = headers
  },
  end(body) {
    this.body = body
  },
}
await routes.get('/voice/playback').handler({ method: 'GET', url: '/voice/playback?on=1' }, response)
assert.equal(JSON.parse(response.body).callActive, true)

const tool = tools.get('speak')
const result = await tool.execute({
  text: '# 标题\n这是 **macOS** 语音测试，[链接](https://example.com)。\n\n```\ncode\n```',
})
assert.equal(result.ok, true, `speak should succeed: ${result.reason ?? ''}`)
assert.ok(result.characters > 0)
assert.ok(result.engine === 'say' || result.engine.startsWith('say:'), `engine was ${result.engine}`)

// A Chinese passage picks an installed Mandarin voice when one exists.
let listed = ''
try {
  listed = execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' })
} catch { /* not macOS: skip the voice-name assertion */ }
if (!process.env.DSH_VOICE_MAC_ENGINE && process.env.DSH_VOICE_MAC_VOICE === undefined) {
  // Auto mode prefers a downloaded Premium voice, then falls back to Tingting.
  const premium = listed.split('\n').find(line => /zh_CN/.test(line)
    && /\(Premium\)/i.test(line) && !/Eddy|Flo|Grandma|Grandpa/.test(line))
  if (premium !== undefined) {
    assert.equal(result.engine, `say:${premium.split(/\s{2,}/)[0].trim()}`)
  } else {
    const tingting = listed.split('\n').find(line => /^Tingting\s/.test(line) && /zh_CN/.test(line))
    if (tingting !== undefined) {
      assert.equal(result.engine, `say:${tingting.split(/\s{2,}/)[0].trim()}`)
    }
  }
}

// The page-facing audio route serves the freshly rendered WAV.
const utterance = await routes.get('/voice/utterance').resource()
assert.equal(utterance.status, 200)
assert.equal(utterance.headers.get('content-type'), 'audio/wav')
const bytes = Buffer.from(await utterance.arrayBuffer())
assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF', 'published audio is a WAV')
const rev = utterance.headers.get('x-voice-rev')
assert.ok(rev !== null && rev !== '', 'audio revision header present')

// A second utterance gets a new revision, so the page plays it again.
const second = await tool.execute({ text: '第二句测试。' })
assert.equal(second.ok, true)
const utterance2 = await routes.get('/voice/utterance').resource()
assert.notEqual(utterance2.headers.get('x-voice-rev'), rev)

// Empty input is refused rather than played.
const empty = await tool.execute({ text: ' \n ' })
assert.equal(empty.ok, false)

// The tool's renderer mentions the engine for the transcript row.
const rendered = tool.output.render({}, { ok: true, characters: 12, engine: 'say:Tingting' })
assert.match(rendered[0].text, /say:Tingting/)

// Disposal removes the registrations this plugin owns explicitly; the tools and
// prompt sections are registered through effectful Cordis services.
for (const dispose of disposers.reverse()) dispose()
assert.equal(routes.size, 0)
assert.equal(commands.size, 0)

console.log('host smoke test passed')
