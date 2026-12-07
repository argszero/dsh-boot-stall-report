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
import type { Context } from '@deepseek-ai/cordis';
/** The shape this package reads off a fibre; cordis supplies the rest. */
interface FiberLike {
    uid?: number | null;
    name?: unknown;
    state?: unknown;
    inject?: Record<string, unknown>;
    entry?: {
        options?: {
            id?: unknown;
            name?: unknown;
        };
    };
}
export type ReportMode = 'report' | 'off';
/** The shape this plugin's config is normalized to. */
export interface StallReportConfig {
    /** `report` logs the summary once boot settles; `off` registers nothing. Default `report`. */
    mode?: ReportMode;
    /** Report activations at or above this many milliseconds. Default `200`. */
    stallMs?: number;
    /** Report once no plugin transitioned for this long. Default `2000`. */
    settleQuietMs?: number;
    /** Report at the latest this long after mount. Default `60000`. */
    maxWaitMs?: number;
    /** How many slow activations to name, slowest first. Default `5`. */
    top?: number;
    /** Also name plugins that never became active. Default `true`. */
    includePending?: boolean;
}
interface Settings {
    mode: ReportMode;
    stallMs: number;
    settleQuietMs: number;
    maxWaitMs: number;
    top: number;
    includePending: boolean;
}
/**
 * Normalize and validate a raw config value.
 *
 * Throws a `TypeError` naming the offending key; `Config` turns that into a
 * standard-schema issue, so a typo fails the mount instead of silently
 * reporting with defaults the operator never asked for.
 */
export declare function normalizeConfig(value: unknown): Settings;
/** The config schema, as a Standard Schema object (no runtime dependency). */
export declare const Config: {
    '~standard': {
        version: 1;
        vendor: string;
        validate(value: unknown): {
            value: Settings;
            issues?: never;
        } | {
            issues: {
                message: string;
            }[];
            value?: never;
        };
    };
};
/** One plugin, named the way the operator names it. */
export interface PluginRef {
    /** The loader row id, when the loader mounted it. */
    id?: string;
    /** The plugin package name, or the plugin's own name. */
    name: string;
}
/** One activation this report timed. */
export interface Activation extends PluginRef {
    /** Milliseconds from the plugin's creation to its ACTIVE state. */
    durationMs: number;
}
/** A plugin that has not reached ACTIVE. */
export interface PendingPlugin extends PluginRef {
    /**
     * The services the plugin declared it needs.
     *
     * Cordis does not expose which of them is still missing, so this is the
     * declared set rather than the absent one — a list to check, not an answer.
     */
    declares: string[];
}
/** Everything the report knows at the moment it is asked. */
export interface Snapshot {
    /** How many plugin fibres were created after this one mounted. */
    measured: number;
    /** Milliseconds since mount. */
    elapsedMs: number;
    /** Total activation time of every measured plugin. */
    totalActivationMs: number;
    /** Activations at or above `stallMs`, slowest first, at most `top` of them. */
    slow: Activation[];
    /** Plugins whose activation threw. */
    failed: PluginRef[];
    /** Plugins still waiting, when `includePending` is on. */
    pending: PendingPlugin[];
}
/**
 * Name a plugin from its fibre.
 *
 * The loader attaches the profile row as `fiber.entry`, which carries the id the
 * operator wrote and the package name they installed — both more useful than
 * the fibre's own name, which for a class plugin is the class name and for an
 * object plugin is whatever `name` it declared.
 */
export declare function identify(fiber: FiberLike | undefined): PluginRef;
/** A state number as the word a log line should use. */
export declare function stateName(state: unknown): string;
/**
 * Render the summary as log lines.
 *
 * The first line always states how much was measured, so a report that found
 * nothing is still a reading ("nothing above the threshold") rather than a
 * silence that could mean the package never ran.
 */
export declare function renderReport(snapshot: Snapshot, settings: Settings): string[];
/**
 * The plugin: a class so `ctx.plugin(BootStallReport, config)` constructs it
 * with the validated config, exactly as the loader mounts every other entry.
 */
export default class BootStallReport {
    private readonly ctx;
    static readonly Config: {
        '~standard': {
            version: 1;
            vendor: string;
            validate(value: unknown): {
                value: Settings;
                issues?: never;
            } | {
                issues: {
                    message: string;
                }[];
                value?: never;
            };
        };
    };
    private readonly tracked;
    private readonly startedAt;
    private quiet;
    private ceiling;
    private reported;
    constructor(ctx: Context, config?: StallReportConfig);
    private readonly settings;
    private onCreate;
    private onStatus;
    /** Restart the quiet timer, bounded by the overall ceiling. */
    private arm;
    /** Everything measured so far, without logging anything. */
    snapshot(): Snapshot;
    /** Render the summary and write it to the log, once per mount. */
    report(): string[];
}
export {};
