import type { ExperimentArmLive, ExperimentDetail, ExperimentDetailArm, ExperimentLiveStat, ExperimentSummary } from 'coolhand-node';
import { formatCost } from './format-cost.js';
import { redact, stripAnsiEscapes } from './logger.js';

const SUMMARY_FIELDS: Array<{ key: keyof ExperimentSummary; label: string }> = [
  { key: 'id', label: 'ID' },
  { key: 'key', label: 'Key' },
  { key: 'name', label: 'Name' },
  { key: 'status', label: 'Status' },
  { key: 'kind', label: 'Kind' },
  { key: 'origin', label: 'Origin' },
  { key: 'primary_metric', label: 'Primary metric' },
  { key: 'workload_id', label: 'Workload ID' },
  { key: 'started_at', label: 'Started' },
  { key: 'evaluate_at', label: 'Evaluate at' },
  { key: 'ended_at', label: 'Ended' },
  { key: 'evaluated_at', label: 'Last evaluated' },
  { key: 'verdict', label: 'Verdict' },
  { key: 'recommended_arm_key', label: 'Recommended arm' },
  { key: 'hypothesis', label: 'Hypothesis' },
];

/** One row of `list-experiments`. */
export function experimentRow(e: ExperimentSummary): string {
  const verdict = e.verdict ? `, ${e.verdict}` : '';
  return `${e.id}  ${e.key}  (${e.status}${verdict})  ${e.name}`;
}

function armLine(a: ExperimentDetailArm): string {
  const name = a.name && a.name !== a.key ? ` "${a.name}"` : '';
  // An arm with no template is scored on the logs tagged with this value, so the user needs it verbatim.
  const source = a.template_id
    ? `template ${a.template_id}`
    : a.declared
      ? `tag its logs with declared ${JSON.stringify(a.declared)}`
      : '';
  return `  ${a.key}${name} (${a.role}, ${a.arm_type})${source ? `  ${source}` : ''}`;
}

const NOT_AVAILABLE = 'n/a';

function coverage(stat: ExperimentLiveStat): string {
  if (stat.coverage === null) { return NOT_AVAILABLE; }
  // Rounded down below 1, so 99.6% never reads as 100% and hides a gap in what was captured.
  return `${stat.coverage >= 1 ? 100 : Math.floor(stat.coverage * 100)}%`;
}

function statLine(label: string, stat: ExperimentLiveStat, money: (n: number | null) => string): string {
  return `    ${label}: ${stat.n} counted, mean ${money(stat.mean)}, total ${money(stat.total)}, coverage ${coverage(stat)}`;
}

function milliseconds(n: number | null): string {
  return n === null ? NOT_AVAILABLE : `${Math.round(n)} ms`;
}

/**
 * An arm's traffic so far. `exposures` is `null` unless Squishling reported them, and a stat is
 * `n/a` where no successful call carried the value, so a gap in what was captured stays visible.
 */
function liveLines(live: ExperimentArmLive): string[] {
  const exposures = live.exposures === null ? '' : `, ${live.exposures} exposures`;
  const seen =
    live.first_exposure_at !== null && live.latest_exposure_at !== null
      ? `, exposed ${live.first_exposure_at} to ${live.latest_exposure_at}`
      : '';
  return [
    `    Live as of ${live.as_of}: ${live.calls} calls, ${live.failures} failed${exposures}${seen}`,
    statLine('Cost', live.cost, formatCost),
    statLine('Latency', live.latency_ms, milliseconds),
  ];
}

// `logger.info` redacts any run of 40+ hex characters as a possible API key, which would hide a full-length
// fingerprint, so text mode shows a git-style prefix and `--json` carries the whole value.
const FINGERPRINT_PREFIX = 12;

function shortFingerprint(fingerprint: string): string {
  return fingerprint.length > FINGERPRINT_PREFIX ? `${fingerprint.slice(0, FINGERPRINT_PREFIX)}…` : fingerprint;
}

/** The human-readable view of one experiment, shared by the get, register and update commands. */
export function experimentLines(e: ExperimentDetail): string[] {
  const lines: string[] = [];
  for (const { key, label } of SUMMARY_FIELDS) {
    const v = e[key];
    if (typeof v === 'string' || typeof v === 'number') {
      lines.push(`${label}: ${v}`);
    }
  }
  lines.push('', 'Arms', '----');
  for (const arm of e.arms) {
    lines.push(armLine(arm));
    // A server older than the `live` field leaves it out, and the list view never has it.
    if (typeof arm.live === 'object' && arm.live !== null) {
      lines.push(...liveLines(arm.live));
    }
  }
  if (e.revisions.length > 0) {
    lines.push('', 'Revisions', '---------');
    for (const r of e.revisions) {
      const traffic = r.traffic_percent === null ? '' : `, ${r.traffic_percent}% of traffic`;
      lines.push(`  ${shortFingerprint(r.fingerprint)}  (${r.status}${traffic})`);
    }
  }
  if (Object.keys(e.result).length > 0) {
    lines.push('', 'Result', '------', JSON.stringify(e.result, null, 2));
  }
  return lines;
}

/**
 * Text output goes through `logger.info`, which masks hex runs that look like API keys. A key or `declared`
 * value made of such a run would print as REDACTED, and copying it would tag logs with the wrong value.
 */
export function redactionNote(text: string): string | undefined {
  return redact(text) === stripAnsiEscapes(text)
    ? undefined
    : 'Some values look like API keys and are shown as REDACTED; use --json for the exact values.';
}
