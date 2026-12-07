# @argszero/dsh-boot-stall-report

Names the plugin that holds up boot.

A dsh window that takes eighty seconds to appear, a plugin list stuck on
"loading", a plugin that never becomes available — the common cause is one
plugin doing synchronous work on the startup path. From the outside they look
the same: the application is up and nothing says who is holding it up.

This plugin times every plugin activation, names the slow ones, names the ones
that failed, and names the ones that never became active.

```text
boot stall report: 24 plugin(s) measured over 8,412 ms (3,209 ms of activation, threshold 200 ms)
     2841 ms  @acme/dsh-index-probe  [id: probe]
      312 ms  dsh-mcp-tools
       56 ms  dsh-terminal
  3209 ms of the measured activation time is in the 3 named above
  never became active: 1
    @acme/dsh-queue — declares 1 dependency(ies): jobs
```

## Install

```sh
dsh plugin --profile <profile> add github:argszero/dsh-boot-stall-report#v0.1.0
```

`dsh plugin` forwards to pnpm in the profile directory, so the git reference is
resolved by pnpm and the package ships its built `lib/` — there is nothing to
compile on install.

Then **move the bundle to the front of `dsh.profile.bundles`** in the profile's
`cordis.yml`. `dsh plugin add` appends it, and a report can only time the
plugins that activate after it:

```yaml
dsh:
  profile:
    bundles:
      - '@argszero/dsh-boot-stall-report'
      - # … the rest, in their original order
```

## Configuration

All keys are optional. A typo fails the mount with a `ValidationError` naming
the key, rather than silently reporting with defaults you did not ask for.

| key | default | meaning |
|---|---|---|
| `stallMs` | `200` | Report activations at or above this many milliseconds. `0` reports all of them. |
| `top` | `5` | How many slow activations to name, slowest first. |
| `settleQuietMs` | `2000` | Report once no plugin has transitioned for this long. |
| `maxWaitMs` | `60000` | Report at the latest this long after mount, when transitions never settle. |
| `includePending` | `true` | Also name the plugins that never became active. |
| `mode` | `'report'` | `'report'`, or `'off'` to register no listener and start no timer. |

```yaml
- insert:
    - id: boot-stall-report
      name: '@argszero/dsh-boot-stall-report'
      config:
        stallMs: 500
        top: 3
```

## What it measures, and how

Cordis runs every plugin as a fibre and emits `internal/plugin` when the fibre
is created and `internal/status` on each lifecycle transition
(PENDING → LOADING → ACTIVE, or FAILED). A listener registered at the root sees
every fibre below it, and the loader attaches the profile row to each fibre as
`fiber.entry`, so the report names the plugin the way you wrote it in the
profile — the row id and the package name.

The gap between a fibre's creation and its ACTIVE transition is that plugin's
activation time, and the transitions are synchronous with the plugin's own
work: a plugin that blocks the event loop for thirty seconds cannot emit its
ACTIVE transition for thirty seconds, so the thirty seconds land on that
plugin's row and on nobody else's.

## Boundaries

- **It times the plugins mounted after it**, for the reason above. Mount the
  bundle first for full coverage; a plugin mounted earlier cannot be timed, and
  the report counts only what it saw.
- **It reports activation, not all boot cost.** Work a plugin starts later — a
  timer, a background request, a probe that runs after the window is up — is
  not an activation and does not appear here.
- **It changes nothing about boot.** It does not defer, reorder, skip or retry a
  plugin: it is the measurement that makes a fix possible, not the fix. In
  particular it does not make a desktop window appear sooner; it tells you which
  plugin to fix so that it does.
- **It reports once per mount.** Later transitions are not re-reported; remount
  the profile to take a second reading.
- **A plugin waiting on a service** is reported with the services it declared,
  not with the one that is missing: cordis does not expose which dependency is
  still outstanding, so the list is a starting point to check rather than an
  answer.

## Output

The report goes to the fiber's logger at `warn` level, one line per finding.
The first line always states how much was measured, so a reading that found
nothing is still a reading rather than a silence that could mean the plugin
never ran.

## Compatibility

- `@deepseek-ai/cordis` `>=4.2.0-alpha.3 <4.3.0`.
- Node `^22.19.0 || >=24`.
- No runtime dependencies. `Config` is a hand-written standard-schema object, so
  nothing is installed alongside it.

## Tests

```sh
npm test
```

27 tests: 16 on the pure functions (config normalization, naming, state words,
report rendering) and 11 against a real cordis `Context` — including a control
arm, where the report is mounted *after* a blocking plugin and must not name it.

## Licence

MIT.
