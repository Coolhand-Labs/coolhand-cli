import type {
  ExperimentArm,
  ExperimentArmScore,
  ExperimentDetail,
  ExperimentPrimaryMetric,
  ExperimentResult,
  ExperimentSummary,
} from 'coolhand-node';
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

function armLine(a: ExperimentArm): string {
  const name = a.name && a.name !== a.key ? ` "${a.name}"` : '';
  // An arm with no template is scored on the logs tagged with this value, so the user needs it verbatim.
  const source = a.template_id
    ? `template ${a.template_id}`
    : a.declared
      ? `tag its logs with declared ${JSON.stringify(a.declared)}`
      : '';
  return `  ${a.key}${name} (${a.role}, ${a.arm_type})${source ? `  ${source}` : ''}`;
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
  lines.push('', 'Arms', '----', ...e.arms.map(armLine));
  if (e.revisions.length > 0) {
    lines.push('', 'Revisions', '---------');
    for (const r of e.revisions) {
      const traffic = r.traffic_percent === null ? '' : `, ${r.traffic_percent}% of traffic`;
      lines.push(`  ${shortFingerprint(r.fingerprint)}  (${r.status}${traffic})`);
    }
  }
  lines.push('', 'Result', '------', ...resultLines(e));
  lines.push(...otherFields('Other fields', e, KNOWN_EXPERIMENT_FIELDS));
  return lines;
}

const KNOWN_EXPERIMENT_FIELDS: ReadonlySet<string> = new Set([
  ...SUMMARY_FIELDS.map(({ key }) => String(key)),
  'arms',
  'revisions',
  'result',
]);
const KNOWN_RESULT_FIELDS: ReadonlySet<string> = new Set(['window', 'metrics']);

/** The definition's order; the experiment's primary metric is moved to the front. */
const METRICS: readonly ExperimentPrimaryMetric[] = [
  'correctness_pass_rate',
  'feedback',
  'failures',
  'correctness_score',
  'cost',
  'latency',
];

const BASE_SCORE_COLUMNS = ['n', 'value', 'delta', 'z', 'confidence', 'p_winner'];
// Rate metrics add `conversions`, average ones `mean` and `stddev`. A field the CLI doesn't know gets a
// column after these, so a server addition shows up without a release.
const METRIC_SCORE_COLUMNS = ['conversions', 'mean', 'stddev'];
const NOTE_COLUMN = 'note';

function resultLines(e: ExperimentDetail): string[] {
  const { result } = e;
  if (Object.keys(result).length === 0) {
    return ['Not evaluated yet.'];
  }
  const lines: string[] = [];
  if (result.window) {
    lines.push(`Window: ${result.window.from} → ${result.window.to}`);
  }
  if (result.metrics) {
    for (const metric of metricOrder(result, e.primary_metric)) {
      const scores = result.metrics[metric];
      if (scores !== undefined) {
        const label = metric === e.primary_metric ? `${metric} (primary metric)` : metric;
        lines.push('', label, ...scoreTable(scores, e.arms));
      }
    }
  } else {
    lines.push('No metric scores were returned.');
  }
  lines.push(...otherFields('Other result fields', result, KNOWN_RESULT_FIELDS));
  return lines;
}

function metricOrder(result: ExperimentResult, primary: string): string[] {
  const present = Object.keys(result.metrics ?? {});
  const known = [...METRICS, ...present.filter((m) => !(METRICS as readonly string[]).includes(m))];
  return [primary, ...known.filter((m) => m !== primary)].filter((m) => present.includes(m));
}

function scoreTable(scores: Record<string, ExperimentArmScore>, arms: ExperimentArm[]): string[] {
  const armKeys = Object.keys(scores);
  if (armKeys.length === 0) {
    return ['  (no arm scores)'];
  }
  const ordered = [
    ...arms.map((a) => a.key).filter((k) => armKeys.includes(k)),
    ...armKeys.filter((k) => !arms.some((a) => a.key === k)),
  ];
  const fields = new Set(ordered.flatMap((k) => Object.keys(scores[k] ?? {})));
  const fixed = [...BASE_SCORE_COLUMNS, ...METRIC_SCORE_COLUMNS, NOTE_COLUMN];
  const columns = [
    ...BASE_SCORE_COLUMNS,
    ...METRIC_SCORE_COLUMNS.filter((c) => fields.has(c)),
    ...[...fields].filter((f) => !fixed.includes(f)),
    NOTE_COLUMN,
  ];
  const rows = [
    ['arm', ...columns],
    ...ordered.map((k) => [k, ...columns.map((c) => cell((scores[k] ?? {})[c]))]),
  ];
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => `  ${r.map((v, i) => v.padEnd(widths[i])).join('  ')}`.trimEnd());
}

function cell(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  if (value === null) {
    return '-';
  }
  return typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value);
}

/** Fields the server returns that the CLI doesn't know yet, so text mode doesn't drop them. */
function otherFields(heading: string, source: object, known: ReadonlySet<string>): string[] {
  const extra = Object.fromEntries(Object.entries(source).filter(([k]) => !known.has(k)));
  if (Object.keys(extra).length === 0) {
    return [];
  }
  return ['', heading, '-'.repeat(heading.length), JSON.stringify(extra, null, 2)];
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
