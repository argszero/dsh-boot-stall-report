import test from 'node:test'
import assert from 'node:assert/strict'

import { Config, identify, normalizeConfig, renderReport, stateName } from '../lib/index.js'

const DEFAULTS = {
  mode: 'report',
  stallMs: 200,
  settleQuietMs: 2000,
  maxWaitMs: 60000,
  top: 5,
  includePending: true,
}

test('normalizeConfig returns the documented defaults for an absent config', () => {
  assert.deepEqual(normalizeConfig(undefined), DEFAULTS)
  assert.deepEqual(normalizeConfig(null), DEFAULTS)
})

test('normalizeConfig merges a partial config over the defaults', () => {
  assert.deepEqual(normalizeConfig({ stallMs: 5 }), { ...DEFAULTS, stallMs: 5 })
})

test('normalizeConfig keeps a zero threshold, so "report everything" is expressible', () => {
  assert.equal(normalizeConfig({ stallMs: 0 }).stallMs, 0)
  assert.equal(normalizeConfig({ top: 0 }).top, 0)
})

test('normalizeConfig rejects an unknown key instead of ignoring it', () => {
  assert.throws(() => normalizeConfig({ stallMS: 100 }), /unknown config key\(s\): stallMS/)
})

test('normalizeConfig rejects a mode outside the two it implements', () => {
  assert.throws(() => normalizeConfig({ mode: 'quiet' }), /mode must be one of report, off/)
})

test('normalizeConfig rejects a non-object config', () => {
  assert.throws(() => normalizeConfig('slow'), /config must be an object/)
  assert.throws(() => normalizeConfig([1, 2]), /config must be an object/)
})

test('normalizeConfig rejects a number that cannot be a duration', () => {
  assert.throws(() => normalizeConfig({ stallMs: -1 }), /stallMs must be a number >= 0/)
  assert.throws(() => normalizeConfig({ maxWaitMs: Number.NaN }), /maxWaitMs must be a number >= 0/)
  assert.throws(() => normalizeConfig({ settleQuietMs: Number.POSITIVE_INFINITY }), /settleQuietMs must be a number >= 0/)
})

test('normalizeConfig rejects a non-integer top and a non-boolean includePending', () => {
  assert.throws(() => normalizeConfig({ top: 1.5 }), /top must be an integer/)
  assert.throws(() => normalizeConfig({ includePending: 'yes' }), /includePending must be a boolean/)
})

test('the Config schema is a standard-schema object that reports the same rules', () => {
  assert.equal(Config['~standard'].version, 1)
  assert.deepEqual(Config['~standard'].validate({ stallMs: 10 }).value, { ...DEFAULTS, stallMs: 10 })

  const issues = Config['~standard'].validate({ stallMs: -1 }).issues
  assert.equal(issues.length, 1)
  assert.match(issues[0].message, /stallMs must be a number >= 0/)
})

test('identify prefers the loader row, then the plugin name, then says anonymous', () => {
  assert.deepEqual(
    identify({ entry: { options: { id: 'probe-row', name: '@scope/probe' } }, name: 'ProbeClass' }),
    { id: 'probe-row', name: '@scope/probe' },
  )
  assert.deepEqual(identify({ entry: { options: { name: '@scope/probe' } }, name: 'ProbeClass' }), {
    name: '@scope/probe',
  })
  assert.deepEqual(identify({ name: 'ProbeClass' }), { name: 'ProbeClass' })
  assert.deepEqual(identify({}), { name: 'anonymous plugin' })
  assert.deepEqual(identify(undefined), { name: 'anonymous plugin' })
})

test('identify ignores empty strings rather than reporting a blank name', () => {
  assert.deepEqual(identify({ entry: { options: { id: '', name: '' } }, name: 'ProbeClass' }), {
    name: 'ProbeClass',
  })
})

test('stateName spells the six fibre states and labels anything else as unknown', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map(stateName),
    ['pending', 'loading', 'active', 'failed', 'disposed', 'unloading'],
  )
  assert.equal(stateName(9), 'state 9')
  assert.equal(stateName(undefined), 'unknown')
})

const settings = { ...DEFAULTS, stallMs: 100, top: 5 }

test('renderReport states how much was measured even when nothing was slow', () => {
  const lines = renderReport(
    { measured: 3, elapsedMs: 41.4, totalActivationMs: 12.2, slow: [], failed: [], pending: [] },
    settings,
  )
  assert.equal(lines.length, 2)
  assert.equal(
    lines[0],
    'boot stall report: 3 plugin(s) measured over 41 ms (12 ms of activation, threshold 100 ms)',
  )
  assert.equal(lines[1], '  no activation reached the threshold')
})

test('renderReport lists slow activations slowest first with their row id', () => {
  const lines = renderReport(
    {
      measured: 2,
      elapsedMs: 900,
      totalActivationMs: 750,
      slow: [
        { id: 'probe-row', name: '@scope/probe', durationMs: 600.4 },
        { name: 'other-probe', durationMs: 150 },
      ],
      failed: [],
      pending: [],
    },
    settings,
  )
  assert.equal(lines[1], '      600 ms  @scope/probe  [id: probe-row]')
  assert.equal(lines[2], '      150 ms  other-probe')
  assert.equal(lines[3], '  750 ms of the measured activation time is in the 2 named above')
})

test('renderReport names failures and the dependencies of plugins that never activated', () => {
  const lines = renderReport(
    {
      measured: 3,
      elapsedMs: 2000,
      totalActivationMs: 0,
      slow: [],
      failed: [{ id: 'boom-row', name: '@scope/boom' }],
      pending: [
        { name: 'needs-service', declares: ['registry', 'settings'] },
        { name: 'needs-nothing' , declares: [] },
      ],
    },
    settings,
  )
  assert.ok(lines.includes('  failed to load: @scope/boom [boom-row]'))
  assert.ok(lines.includes('  never became active: 2'))
  assert.ok(lines.includes('    needs-service — declares 2 dependency(ies): registry, settings'))
  assert.ok(lines.includes('    needs-nothing — declares no dependency'))
})

test('renderReport omits the failure and pending sections when there is nothing to say', () => {
  const lines = renderReport(
    { measured: 1, elapsedMs: 10, totalActivationMs: 1, slow: [], failed: [], pending: [] },
    settings,
  )
  assert.ok(!lines.some((line) => line.includes('failed to load')))
  assert.ok(!lines.some((line) => line.includes('never became active')))
})
