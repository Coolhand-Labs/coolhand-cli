import type {
  ExperimentArm,
  ExperimentArmScore,
  ExperimentDetail,
  ExperimentPrimaryMetric,
  ExperimentRevision,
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
  const verdict = e.verdict ? `, ${field(e.verdict)}` : '';
  return `${field(e.id)}  ${field(e.key)}  (${field(e.status)}${verdict})  ${field(e.name)}`;
}

/** The rows of `list-experiments`, with any item that isn't an experiment object under "Other fields". */
export function experimentListLines(experiments: readonly ExperimentSummary[] | undefined): string[] {
  const other: Record<string, unknown> = {};
  const rows = recordsOnly(experiments, 'experiments', other).map(experimentRow);
  return [...rows, ...otherFields('Other fields', other)];
}

function armLine(a: ExperimentArm): string {
  const name = a.name && a.name !== a.key ? ` ${JSON.stringify(a.name)}` : '';
  // An arm with no template is scored on the logs tagged with this value, so the user needs it verbatim.
  const source = a.template_id
    ? `template ${printable(a.template_id)}`
    : a.declared
      ? `tag its logs with declared ${JSON.stringify(a.declared)}`
      : '';
  const extra = unknownFields(a, KNOWN_ARM_FIELDS);
  const other = Object.keys(extra).length > 0 ? `  ${JSON.stringify(extra)}` : '';
  return `  ${field(a.key)}${name} (${field(a.role)}, ${field(a.arm_type)})${source ? `  ${source}` : ''}${other}`;
}

const KNOWN_ARM_FIELDS: ReadonlySet<string> = new Set(['key', 'name', 'role', 'arm_type', 'template_id', 'declared']);

// `logger.info` redacts any run of 40+ hex characters as a possible API key, which would hide a full-length
// fingerprint, so text mode shows a git-style prefix and `--json` carries the whole value.
const FINGERPRINT_PREFIX = 12;

function shortFingerprint(fingerprint: string): string {
  return fingerprint.length > FINGERPRINT_PREFIX ? `${fingerprint.slice(0, FINGERPRINT_PREFIX)}…` : fingerprint;
}

function revisionLine(r: ExperimentRevision): string {
  const traffic = typeof r.traffic_percent === 'number' ? `, ${r.traffic_percent}% of traffic` : '';
  const registered = typeof r.registered_at === 'string' ? `, registered ${printable(r.registered_at)}` : '';
  const ended = typeof r.ended_at === 'string' ? `, ended ${printable(r.ended_at)}` : '';
  const extra = unknownFields(r, KNOWN_REVISION_FIELDS);
  const other = Object.keys(extra).length > 0 ? `  ${JSON.stringify(extra)}` : '';
  const fingerprint = typeof r.fingerprint === 'string' ? printable(shortFingerprint(r.fingerprint)) : '?';
  return `  ${fingerprint}  (${field(r.status)}${traffic}${registered}${ended})${other}`;
}

const KNOWN_REVISION_FIELDS: ReadonlySet<string> = new Set([
  'fingerprint',
  'status',
  'traffic_percent',
  'registered_at',
  'ended_at',
]);

/** The human-readable view of one experiment, shared by the get, register and update commands. */
export function experimentLines(e: ExperimentDetail): string[] {
  const lines: string[] = [];
  const other = unknownFields(e, KNOWN_EXPERIMENT_FIELDS);
  for (const { key, label } of SUMMARY_FIELDS) {
    const v: unknown = e[key];
    if (typeof v === 'string' || typeof v === 'number') {
      // A hypothesis is prose and may span lines; every other field is a single value.
      lines.push(`${label}: ${key === 'hypothesis' ? v : field(v)}`);
    } else if (v !== null && v !== undefined) {
      other[key] = v;
    }
  }
  const arms = recordsOnly(e.arms, 'arms', other);
  lines.push('', 'Arms', '----', ...arms.map(armLine));
  const revisions = recordsOnly(e.revisions, 'revisions', other);
  if (revisions.length > 0) {
    lines.push('', 'Revisions', '---------', ...revisions.map(revisionLine));
  }
  lines.push('', 'Result', '------', ...resultLines(e, arms));
  lines.push(...otherFields('Other fields', other));
  return lines;
}

const KNOWN_EXPERIMENT_FIELDS: ReadonlySet<string> = new Set([
  ...SUMMARY_FIELDS.map(({ key }) => String(key)),
  'arms',
  'revisions',
  'result',
]);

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const WINDOW_FIELDS: ReadonlySet<string> = new Set(['from', 'to']);

function resultLines(e: ExperimentDetail, arms: ExperimentArm[]): string[] {
  const result: unknown = e.result;
  if (result === undefined || result === null || (isRecord(result) && Object.keys(result).length === 0)) {
    // Concluding queues a final evaluation; only a cancelled test is never scored.
    return [e.status === 'cancelled' ? 'Not evaluated.' : 'Not evaluated yet.'];
  }
  if (!isRecord(result)) {
    return ['No metric scores were returned.', ...otherFields('Other result fields', { result })];
  }
  const { window: scoredWindow, metrics, ...rest } = result;
  const unshown: Record<string, unknown> = { ...rest };
  const lines: string[] = [];
  if (isRecord(scoredWindow) && typeof scoredWindow.from === 'string' && typeof scoredWindow.to === 'string') {
    lines.push(`Window: ${printable(scoredWindow.from)} → ${printable(scoredWindow.to)}`);
    const windowExtra = unknownFields(scoredWindow, WINDOW_FIELDS);
    if (Object.keys(windowExtra).length > 0) {
      unshown.window = windowExtra;
    }
  } else if (scoredWindow !== undefined) {
    unshown.window = scoredWindow;
  }
  const { tables, untabled } = splitMetrics(metrics);
  if (tables.size === 0) {
    lines.push('No metric scores were returned.');
  }
  for (const metric of metricOrder([...tables.keys()], e.primary_metric)) {
    const label = `${printable(metric)}${metric === e.primary_metric ? ' (primary metric)' : ''}`;
    lines.push('', label, ...scoreTable(tables.get(metric) ?? {}, arms));
  }
  if (untabled !== undefined) {
    unshown.metrics = untabled;
  }
  lines.push(...otherFields('Other result fields', unshown));
  return lines;
}

function splitMetrics(metrics: unknown): {
  tables: Map<string, Record<string, ExperimentArmScore>>;
  untabled: unknown;
} {
  const tables = new Map<string, Record<string, ExperimentArmScore>>();
  if (!isRecord(metrics)) {
    return { tables, untabled: metrics };
  }
  const untabled: Record<string, unknown> = {};
  for (const [metric, scores] of Object.entries(metrics)) {
    if (!isRecord(scores)) {
      untabled[metric] = scores;
      continue;
    }
    const entries = Object.entries(scores);
    const scored = entries.filter((entry): entry is [string, ExperimentArmScore] => isRecord(entry[1]));
    if (scored.length < entries.length) {
      untabled[metric] = Object.fromEntries(entries.filter(([, score]) => !isRecord(score)));
    }
    if (scored.length > 0 || entries.length === 0) {
      tables.set(metric, Object.fromEntries(scored));
    }
  }
  return { tables, untabled: Object.keys(untabled).length > 0 ? untabled : undefined };
}

function metricOrder(present: string[], primary: string): string[] {
  return [...new Set([primary, ...METRICS, ...present])].filter((m) => present.includes(m));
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
    ['arm', ...columns.map(printable)],
    ...ordered.map((k) => [printable(k), ...columns.map((c) => cell((scores[k] ?? {})[c]))]),
  ];
  // Measured as `logger.info` will print them; the cells stay unredacted so `redactionNote` still sees them.
  const width = (v: string): number => redact(v).length;
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => width(r[i]))));
  return rows.map((r) => `  ${r.map((v, i) => v + ' '.repeat(widths[i] - width(v))).join('  ')}`.trimEnd());
}

function cell(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  if (value === null) {
    return '-';
  }
  if (typeof value === 'string') {
    return printable(value);
  }
  return typeof value === 'number' ? String(value) : JSON.stringify(value);
}

/** A server value printed inline: `?` when it is missing or not a string or number. */
function field(value: unknown): string {
  if (typeof value === 'string') {
    return printable(value);
  }
  return typeof value === 'number' ? String(value) : '?';
}

/** Quotes a string whose control characters would break a table row or, with `\r`, overwrite it. */
function printable(text: string): string {
  return /[\r\n\t]/.test(text) ? JSON.stringify(text) : text;
}

/** The list's object items; anything else in it (or a non-list) is kept in `other` so text mode doesn't drop it. */
function recordsOnly<T extends object>(list: readonly T[] | undefined, key: string, other: Record<string, unknown>): T[] {
  if (!Array.isArray(list)) {
    if (list !== undefined && list !== null) {
      other[key] = list;
    }
    return [];
  }
  const rest = list.filter((item: unknown) => !isRecord(item));
  if (rest.length > 0) {
    other[key] = rest;
  }
  return list.filter((item): boolean => isRecord(item));
}

function unknownFields(source: object, known: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(source).filter(([k]) => !known.has(k)));
}

/** Fields the server returns that the CLI doesn't show otherwise, so text mode doesn't drop them. */
function otherFields(heading: string, extra: Record<string, unknown>): string[] {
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
