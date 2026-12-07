/**
 * Boot stall report.
 *
 * A desktop window that takes eighty seconds to appear, a plugin list stuck on
 * "loading", a fibre that never becomes available — the common cause is one
 * plugin doing synchronous work on the startup path. From the outside all of
 * these look the same: the application is up, and nothing says who is holding
 * it up.
 *
 * Cordis already knows. Every plugin runs as a fibre, and the framework emits
 * `internal/plugin` when a fibre is created and `internal/status` on each
 * lifecycle transition (PENDING → LOADING → ACTIVE, or FAILED). A listener
 * mounted at the root sees every fibre below it, and the loader attaches the
 * profile row to each fibre as `fiber.entry`, so the report can name the plugin
 * the way the operator wrote it in the profile.
 *
 * Because those transitions are synchronous with the plugin's own work, a
 * plugin that blocks the event loop for thirty seconds shows up as a thirty
 * second gap between its LOADING and ACTIVE transitions — attributed to that
 * plugin and nobody else. That is the measurement this package reports.
 *
 * Boundaries, stated rather than implied:
 *
 * - It times the plugins mounted after it. A plugin mounted earlier emitted its
 *   creation before this listener existed, so its activation time is unknown.
 *   Mount this bundle first in the profile for full coverage.
 * - It reports activation, not all boot cost. Work a plugin does later (a probe
 *   started from a timer, a background request) is not an activation and does
 *   not appear here.
 * - It changes nothing about boot. It does not defer, reorder or skip a plugin;
 *   it is the measurement that makes a fix possible, not the fix.
 */
/** Cordis `FiberState`, inlined so this package imports no runtime value. */
const PENDING = 0;
const LOADING = 1;
const ACTIVE = 2;
const FAILED = 3;
const DISPOSED = 4;
const UNLOADING = 5;
const STATE_NAMES = {
    [PENDING]: 'pending',
    [LOADING]: 'loading',
    [ACTIVE]: 'active',
    [FAILED]: 'failed',
    [DISPOSED]: 'disposed',
    [UNLOADING]: 'unloading',
};
const MODES = ['report', 'off'];
const CONFIG_KEYS = [
    'mode',
    'stallMs',
    'settleQuietMs',
    'maxWaitMs',
    'top',
    'includePending',
];
const DEFAULTS = {
    mode: 'report',
    stallMs: 200,
    settleQuietMs: 2000,
    maxWaitMs: 60000,
    top: 5,
    includePending: true,
};
/**
 * Normalize and validate a raw config value.
 *
 * Throws a `TypeError` naming the offending key; `Config` turns that into a
 * standard-schema issue, so a typo fails the mount instead of silently
 * reporting with defaults the operator never asked for.
 */
export function normalizeConfig(value) {
    if (value === undefined || value === null)
        return { ...DEFAULTS };
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('config must be an object');
    }
    const raw = value;
    const unknown = Object.keys(raw).filter((key) => !CONFIG_KEYS.includes(key));
    if (unknown.length > 0)
        throw new TypeError(`unknown config key(s): ${unknown.join(', ')}`);
    const mode = raw.mode ?? DEFAULTS.mode;
    if (typeof mode !== 'string' || !MODES.includes(mode)) {
        throw new TypeError(`mode must be one of ${MODES.join(', ')}`);
    }
    const number = (key, minimum) => {
        const value = raw[key] ?? DEFAULTS[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
            throw new TypeError(`${key} must be a number >= ${minimum}`);
        }
        return value;
    };
    const includePending = raw.includePending ?? DEFAULTS.includePending;
    if (typeof includePending !== 'boolean')
        throw new TypeError('includePending must be a boolean');
    const top = number('top', 0);
    if (!Number.isInteger(top))
        throw new TypeError('top must be an integer');
    return {
        mode: mode,
        stallMs: number('stallMs', 0),
        settleQuietMs: number('settleQuietMs', 0),
        maxWaitMs: number('maxWaitMs', 0),
        top,
        includePending,
    };
}
/** The config schema, as a Standard Schema object (no runtime dependency). */
export const Config = {
    '~standard': {
        version: 1,
        vendor: 'dsh-boot-stall-report',
        validate(value) {
            try {
                return { value: normalizeConfig(value) };
            }
            catch (error) {
                return { issues: [{ message: error instanceof Error ? error.message : String(error) }] };
            }
        },
    },
};
/**
 * Name a plugin from its fibre.
 *
 * The loader attaches the profile row as `fiber.entry`, which carries the id the
 * operator wrote and the package name they installed — both more useful than
 * the fibre's own name, which for a class plugin is the class name and for an
 * object plugin is whatever `name` it declared.
 */
export function identify(fiber) {
    const options = fiber?.entry?.options;
    const id = typeof options?.id === 'string' && options.id.length > 0 ? options.id : undefined;
    const name = typeof options?.name === 'string' && options.name.length > 0
        ? options.name
        : typeof fiber?.name === 'string' && fiber.name.length > 0
            ? fiber.name
            : 'anonymous plugin';
    return id === undefined ? { name } : { id, name };
}
/** A state number as the word a log line should use. */
export function stateName(state) {
    return typeof state === 'number' ? (STATE_NAMES[state] ?? `state ${state}`) : 'unknown';
}
/** Round to whole milliseconds: a boot report is read as arithmetic, not precision. */
function ms(value) {
    return Math.round(value);
}
/**
 * Render the summary as log lines.
 *
 * The first line always states how much was measured, so a report that found
 * nothing is still a reading ("nothing above the threshold") rather than a
 * silence that could mean the package never ran.
 */
export function renderReport(snapshot, settings) {
    const lines = [];
    const head = `boot stall report: ${snapshot.measured} plugin(s) measured over ${ms(snapshot.elapsedMs)} ms` +
        ` (${ms(snapshot.totalActivationMs)} ms of activation, threshold ${ms(settings.stallMs)} ms)`;
    lines.push(head);
    if (snapshot.slow.length === 0) {
        lines.push(`  no activation reached the threshold`);
    }
    else {
        for (const entry of snapshot.slow) {
            const id = entry.id === undefined ? '' : `  [id: ${entry.id}]`;
            lines.push(`  ${String(ms(entry.durationMs)).padStart(7)} ms  ${entry.name}${id}`);
        }
        const named = snapshot.slow.reduce((sum, entry) => sum + entry.durationMs, 0);
        lines.push(`  ${ms(named)} ms of the measured activation time is in the ${snapshot.slow.length} named above`);
    }
    if (snapshot.failed.length > 0) {
        const names = snapshot.failed.map((entry) => (entry.id === undefined ? entry.name : `${entry.name} [${entry.id}]`));
        lines.push(`  failed to load: ${names.join(', ')}`);
    }
    if (snapshot.pending.length > 0) {
        lines.push(`  never became active: ${snapshot.pending.length}`);
        for (const entry of snapshot.pending) {
            const id = entry.id === undefined ? '' : `  [id: ${entry.id}]`;
            const declares = entry.declares.length === 0
                ? 'declares no dependency'
                : `declares ${entry.declares.length} dependency(ies): ${entry.declares.join(', ')}`;
            lines.push(`    ${entry.name}${id} — ${declares}`);
        }
    }
    return lines;
}
/**
 * The plugin: a class so `ctx.plugin(BootStallReport, config)` constructs it
 * with the validated config, exactly as the loader mounts every other entry.
 */
export default class BootStallReport {
    ctx;
    static Config = Config;
    tracked = new Map();
    startedAt = performance.now();
    quiet;
    ceiling;
    reported = false;
    constructor(ctx, config) {
        this.ctx = ctx;
        const settings = normalizeConfig(config);
        this.settings = settings;
        if (settings.mode === 'off')
            return;
        this.startedAt = performance.now();
        // Both events are synchronous with the plugin's own work, so the gap
        // between them is the block the operator is looking for.
        ctx.on('internal/plugin', ((fiber) => this.onCreate(fiber)));
        ctx.on('internal/status', ((fiber, oldState) => this.onStatus(fiber, oldState)));
        // A timer this plugin started must not outlive it: an unload that left one
        // running would report into a context that no longer has a logger.
        ctx.effect(() => () => {
            if (this.quiet !== undefined)
                clearTimeout(this.quiet);
            if (this.ceiling !== undefined)
                clearTimeout(this.ceiling);
            this.quiet = undefined;
            this.ceiling = undefined;
        });
        this.arm();
    }
    settings;
    onCreate(fiber) {
        const uid = fiber?.uid;
        if (typeof uid !== 'number' || uid === 0)
            return;
        this.tracked.set(uid, {
            ref: identify(fiber),
            createdAt: performance.now(),
            state: PENDING,
            failed: false,
            declares: Object.keys(fiber?.inject ?? {}),
        });
        this.arm();
    }
    onStatus(fiber, oldState) {
        const uid = fiber?.uid;
        if (typeof uid !== 'number')
            return;
        const entry = this.tracked.get(uid);
        if (entry === undefined)
            return;
        const state = typeof fiber.state === 'number' ? fiber.state : oldState;
        entry.state = state;
        if (state === ACTIVE && entry.activatedAt === undefined) {
            entry.activatedAt = performance.now();
        }
        if (state === FAILED)
            entry.failed = true;
        if (state === DISPOSED && entry.activatedAt === undefined) {
            // A fibre that never activated and is gone: keep it out of the pending
            // list, since it is no longer waiting for anything.
            this.tracked.delete(uid);
        }
        this.arm();
    }
    /** Restart the quiet timer, bounded by the overall ceiling. */
    arm() {
        if (this.reported)
            return;
        if (this.quiet !== undefined)
            clearTimeout(this.quiet);
        if (this.ceiling === undefined) {
            this.ceiling = setTimeout(() => this.report(), this.settings.maxWaitMs);
        }
        this.quiet = setTimeout(() => this.report(), this.settings.settleQuietMs);
    }
    /** Everything measured so far, without logging anything. */
    snapshot() {
        const now = performance.now();
        const activations = [];
        const failed = [];
        const pending = [];
        let total = 0;
        for (const entry of this.tracked.values()) {
            if (entry.activatedAt !== undefined) {
                const durationMs = entry.activatedAt - entry.createdAt;
                total += durationMs;
                activations.push({ ...entry.ref, durationMs });
                continue;
            }
            if (entry.failed) {
                failed.push(entry.ref);
                continue;
            }
            if (entry.state === ACTIVE || entry.state === DISPOSED || entry.state === UNLOADING)
                continue;
            pending.push({ ...entry.ref, declares: entry.declares });
        }
        const slow = activations
            .filter((entry) => entry.durationMs >= this.settings.stallMs)
            .sort((left, right) => right.durationMs - left.durationMs)
            .slice(0, this.settings.top);
        return {
            measured: this.tracked.size,
            elapsedMs: now - this.startedAt,
            totalActivationMs: total,
            slow,
            failed,
            pending: this.settings.includePending ? pending : [],
        };
    }
    /** Render the summary and write it to the log, once per mount. */
    report() {
        if (this.reported || this.settings.mode === 'off')
            return [];
        this.reported = true;
        if (this.quiet !== undefined)
            clearTimeout(this.quiet);
        if (this.ceiling !== undefined)
            clearTimeout(this.ceiling);
        this.quiet = undefined;
        this.ceiling = undefined;
        const lines = renderReport(this.snapshot(), this.settings);
        for (const line of lines)
            this.ctx.logger.warn(line);
        return lines;
    }
}
