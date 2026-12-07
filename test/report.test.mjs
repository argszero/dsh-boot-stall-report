import test from 'node:test'
import assert from 'node:assert/strict'

import { Context } from '@deepseek-ai/cordis'
import * as mod from '../lib/index.js'

const BootStallReport = mod.default ?? mod

/** Mount the report, then run `fixtures`, and return the lines it logged. */
async function run(config, fixtures, waitMs = 400) {
  const ctx = new Context()
  const lines = []
  ctx.logger.warn = (...args) => lines.push(args.join(' '))
  await ctx.plugin(BootStallReport, config)
  const states = await fixtures(ctx)
  await new Promise((resolve) => setTimeout(resolve, waitMs))
  await ctx.fiber.dispose()
  return { lines, states }
}

/** A plugin that blocks the event loop for `ms` before it activates. */
function blocker(name, ms) {
  return {
    name,
    apply() {
      const startedAt = performance.now()
      while (performance.now() - startedAt < ms) {
        // deliberate synchronous block on the activation path
      }
    },
  }
}

/** The `  <n> ms  <name>` rows of a report, as numbers. */
function slowRows(lines) {
  return lines
    .map((line) => /^ {2,}(\d+) ms {2}(\S+)/.exec(line))
    .filter((match) => match !== null)
    .map((match) => ({ durationMs: Number(match[1]), name: match[2] }))
}

test('it attributes a synchronous block to the plugin that caused it', async () => {
  const { lines } = await run({ stallMs: 50, settleQuietMs: 200 }, async (ctx) => {
    await ctx.plugin(blocker('slow-probe', 200))
  })

  const rows = slowRows(lines)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'slow-probe')
  assert.ok(rows[0].durationMs >= 150, `measured ${rows[0].durationMs} ms, expected around 200`)
  assert.ok(rows[0].durationMs < 600, `measured ${rows[0].durationMs} ms, expected around 200`)
})

test('it does not name a plugin that activated below the threshold', async () => {
  const { lines } = await run({ stallMs: 100, settleQuietMs: 200 }, async (ctx) => {
    await ctx.plugin({ name: 'quick-probe', apply() {} })
    await ctx.plugin(blocker('slow-probe', 200))
  })

  const names = slowRows(lines).map((row) => row.name)
  assert.deepEqual(names, ['slow-probe'])
  assert.ok(!lines.some((line) => line.includes('quick-probe')))
})

test('a report mounted after a plugin cannot time it — the control arm', async () => {
  const ctx = new Context()
  const lines = []
  ctx.logger.warn = (...args) => lines.push(args.join(' '))

  // The slow plugin goes first, so its creation predates the listener.
  await ctx.plugin(blocker('slow-probe', 200))
  await ctx.plugin(BootStallReport, { stallMs: 50, settleQuietMs: 200 })
  await new Promise((resolve) => setTimeout(resolve, 400))
  await ctx.fiber.dispose()

  assert.ok(
    !lines.some((line) => line.includes('slow-probe')),
    `a plugin mounted before the report must not appear: ${JSON.stringify(lines)}`,
  )
  assert.match(lines[0], /^boot stall report: 0 plugin\(s\) measured over \d+ ms/)
})

test('it orders the named activations slowest first', async () => {
  const { lines } = await run({ stallMs: 50, settleQuietMs: 250 }, async (ctx) => {
    await ctx.plugin(blocker('medium-probe', 80))
    await ctx.plugin(blocker('slowest-probe', 220))
    await ctx.plugin(blocker('small-probe', 20))
  })

  const names = slowRows(lines).map((row) => row.name)
  assert.deepEqual(names, ['slowest-probe', 'medium-probe'])
})

test('it names a plugin whose activation threw as failed, not as pending', async () => {
  const { lines } = await run({ stallMs: 50, settleQuietMs: 200 }, async (ctx) => {
    try {
      await ctx.plugin({ name: 'boom-probe', apply() { throw new Error('kaboom') } })
    } catch {
      // the activation failure is the fixture; the report is what is under test
    }
  })

  assert.ok(lines.includes('  failed to load: boom-probe'), JSON.stringify(lines))
  assert.ok(!lines.some((line) => line.includes('never became active')))
})

test('it names a plugin that never activated and the services it declares', async () => {
  const { lines } = await run({ stallMs: 50, settleQuietMs: 200 }, async (ctx) => {
    ctx.plugin({ name: 'waiting-probe', inject: ['nobodyProvidesThis'], apply() {} })
  })

  assert.ok(lines.includes('  never became active: 1'), JSON.stringify(lines))
  assert.ok(
    lines.includes('    waiting-probe — declares 1 dependency(ies): nobodyProvidesThis'),
    JSON.stringify(lines),
  )
})

test('includePending: false drops the never-activated section', async () => {
  const { lines } = await run({ stallMs: 50, settleQuietMs: 200, includePending: false }, async (ctx) => {
    ctx.plugin({ name: 'waiting-probe', inject: ['nobodyProvidesThis'], apply() {} })
  })

  assert.ok(!lines.some((line) => line.includes('never became active')), JSON.stringify(lines))
})

test('mode off logs nothing and leaves the boot untouched', async () => {
  const { lines, states } = await run({ mode: 'off' }, async (ctx) => {
    await ctx.plugin(blocker('slow-probe', 120))
    return { root: ctx.fiber.state }
  }, 300)

  assert.deepEqual(lines, [])
  assert.equal(states.root, 2, 'the context still activated')
})

test('mode off starts no timer, so nothing is logged however long it waits', async () => {
  const ctx = new Context()
  const lines = []
  ctx.logger.warn = (...args) => lines.push(args.join(' '))
  await ctx.plugin(BootStallReport, { mode: 'off' })
  await new Promise((resolve) => setTimeout(resolve, 600))
  await ctx.fiber.dispose()
  assert.deepEqual(lines, [])
})

test('the report is written once per mount, however often the timer fires', async () => {
  const ctx = new Context()
  const lines = []
  ctx.logger.warn = (...args) => lines.push(args.join(' '))
  await ctx.plugin(BootStallReport, { stallMs: 0, settleQuietMs: 100 })
  await ctx.plugin(blocker('slow-probe', 20))
  await new Promise((resolve) => setTimeout(resolve, 600))
  assert.equal(lines.filter((line) => line.startsWith('boot stall report:')).length, 1)
  await ctx.fiber.dispose()
})

test('a config typo fails the mount instead of reporting with defaults', async () => {
  const ctx = new Context()
  await assert.rejects(
    async () => {
      await ctx.plugin(BootStallReport, { stallMS: 100 })
    },
    (error) => error.name === 'ValidationError' && /stallMS/.test(error.message),
  )
  await ctx.fiber.dispose()
})
