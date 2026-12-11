import type {
  ExperimentArm,
  ExperimentArmLive,
  ExperimentArmScore,
  ExperimentDetail,
  ExperimentDetailArm,
  ExperimentLiveStat,
  ExperimentPrimaryMetric,
  ExperimentRevision,
  ExperimentSummary,
} from 'coolhand-node';
import { formatCost } from './format-cost.js';
import { isRecord } from './is-record.js';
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

function armLine(a: ExperimentDetailArm): string {
  const name = a.name && a.name !== a.key ? ` ${JSON.stringify(a.name)}` : '';
  // An arm with no template is scored on the logs tagged with this value, so the user needs it verbatim.
  const source = a.template_id
    ? `template ${field(a.template_id)}`
    : a.declared
      ? `tag its logs with declared ${JSON.stringify(a.declared)}`
      : '';
  const other = unshownFieldsSuffix(a, ARM_FIELDS);
  return `  ${field(a.key)}${name} (${field(a.role)}, ${field(a.arm_type)})${source ? `  ${source}` : ''}${other}`;
}

const isScalar = (v: unknown): boolean => typeof v === 'string' || typeof v === 'number';
const anyValue = (): boolean => true;

/** The arm fields the line prints, each with the check its value must pass to be printed there. */
const ARM_FIELDS: FieldChecks = new Map([
  ['key', isScalar],
  ['name', anyValue],
  ['role', isScalar],
  ['arm_type', isScalar],
  ['template_id', (v: unknown) => Boolean(v) && isScalar(v)],
  ['declared', anyValue],
  // Printed on the lines under the arm, so a `live` that isn't an object with both stats goes to the JSON suffix.
  ['live', isLive],
]);

const NOT_AVAILABLE = 'n/a';

function coverage(stat: ExperimentLiveStat): string {
  if (typeof stat.coverage !== 'number') {
    return NOT_AVAILABLE;
  }
  // Rounded down below 1, so 99.6% never reads as 100% and hides a gap in what was captured.
  return `${stat.coverage >= 1 ? 100 : Math.floor(stat.coverage * 100)}%`;
}

function statLine(label: string, stat: ExperimentLiveStat, money: (n: number | null) => string): string {
  return `    ${label}: ${field(stat.n)} counted, mean ${money(stat.mean)}, total ${money(stat.total)}, coverage ${coverage(stat)}`;
}

function milliseconds(n: number | null): string {
  return typeof n !== 'number' ? NOT_AVAILABLE : `${Math.round(n)} ms`;
}

/**
 * An arm's traffic so far. `exposures` is `null` unless Squishling reported them, and a stat is
 * `n/a` where no successful call carried the value, so a gap in what was captured stays visible.
 */
function liveLines(live: ExperimentArmLive): string[] {
  const exposures = live.exposures === null || live.exposures === undefined ? '' : `, ${field(live.exposures)} exposures`;
  const seen =
    typeof live.first_exposure_at === 'string' && typeof live.latest_exposure_at === 'string'
      ? `, exposed ${printable(live.first_exposure_at)} to ${printable(live.latest_exposure_at)}`
      : '';
  return [
    `    Live as of ${field(live.as_of)}: ${field(live.calls)} calls, ${field(live.failures)} failed${exposures}${seen}`,
    statLine('Cost', live.cost, formatCost),
    statLine('Latency', live.latency_ms, milliseconds),
  ];
}

function isLive(value: unknown): boolean {
  return isRecord(value) && isRecord(value.cost) && isRecord(value.latency_ms);
}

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
  const other = unshownFieldsSuffix(r, REVISION_FIELDS);
  const fingerprint = typeof r.fingerprint === 'string' ? printable(shortFingerprint(r.fingerprint)) : '?';
  return `  ${fingerprint}  (${field(r.status)}${traffic}${registered}${ended})${other}`;
}

const REVISION_FIELDS: FieldChecks = new Map([
  ['fingerprint', (v: unknown) => typeof v === 'string'],
  ['status', isScalar],
  ['traffic_percent', (v: unknown) => typeof v === 'number'],
  ['registered_at', (v: unknown) => typeof v === 'string'],
  ['ended_at', (v: unknown) => typeof v === 'string'],
]);

/** The human-readable view of one experiment, shared by the get, register and update commands. */
export function experimentLines(e: ExperimentDetail): string[] {
  const lines: string[] = [];
  const other = unknownFields(e, KNOWN_EXPERIMENT_FIELDS);
  for (const { key, label } of SUMMARY_FIELDS) {
    const v: unknown = e[key];
    if (typeof v === 'string' || typeof v === 'number') {
      lines.push(`${label}: ${key === 'hypothesis' ? prose(v) : field(v)}`);
    } else if (v !== null && v !== undefined) {
      other[key] = v;
    }
  }
  const arms = recordsOnly(e.arms, 'arms', other);
  lines.push('', 'Arms', '----');
  for (const arm of arms) {
    lines.push(armLine(arm));
    // A server older than the `live` field leaves it out, and the list view never has it.
    if (isLive(arm.live)) {
      lines.push(...liveLines(arm.live));
    }
  }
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
    lines.push('', metricHeading(metric, e.primary_metric), ...scoreTable(tables.get(metric) ?? {}, arms));
  }
  if (untabled !== undefined) {
    unshown.metrics = untabled;
  }
  lines.push(...otherFields('Other result fields', unshown));
  return lines;
}

const LOWER_IS_BETTER: ReadonlySet<string> = new Set(['cost', 'latency', 'failures']);

/** The metric's name, whether it is the primary one, and which way is better (unknown metrics have none). */
function metricHeading(metric: string, primary: string): string {
  const notes: string[] = [];
  if (metric === primary) {
    notes.push('primary metric');
  }
  if (LOWER_IS_BETTER.has(metric)) {
    notes.push('lower is better');
  } else if ((METRICS as readonly string[]).includes(metric)) {
    notes.push('higher is better');
  }
  return notes.length > 0 ? `${printable(metric)} (${notes.join(', ')})` : printable(metric);
}

function splitMetrics(metrics: unknown): {
  tables: Map<string, Record<string, ExperimentArmScore>>;
  untabled: unknown;
} {
  const tables = new Map<string, Record<string, ExperimentArmScore>>();
  if (!isRecord(metrics)) {
    return { tables, untabled: metrics };
  }
  // Pairs, not assignments: `untabled.__proto__ = x` would set the prototype and drop that metric from the output.
  const untabled: Array<[string, unknown]> = [];
  for (const [metric, scores] of Object.entries(metrics)) {
    if (!isRecord(scores)) {
      untabled.push([metric, scores]);
      continue;
    }
    const entries = Object.entries(scores);
    const scored = entries.filter((entry): entry is [string, ExperimentArmScore] => isRecord(entry[1]));
    if (scored.length < entries.length) {
      untabled.push([metric, Object.fromEntries(entries.filter(([, score]) => !isRecord(score)))]);
    }
    if (scored.length > 0 || entries.length === 0) {
      tables.set(metric, Object.fromEntries(scored));
    }
  }
  return { tables, untabled: untabled.length > 0 ? Object.fromEntries(untabled) : undefined };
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
    ...new Set(arms.map((a) => a.key).filter((k) => armKeys.includes(k))),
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
    ...ordered.map((k) => [printable(k), ...columns.map((c) => cell(ownField(scores[k], c)))]),
  ];
  // Measured as `logger.info` will print them; the cells stay unredacted so `redactionNote` still sees them.
  const width = (v: string): number => redact(v).length;
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => width(r[i]))));
  return rows.map((r) => `  ${r.map((v, i) => v + ' '.repeat(widths[i] - width(v))).join('  ')}`.trimEnd());
}

// A column comes from some arm's own fields, so another arm must not pick up an inherited `constructor` or `toString`.
function ownField(score: ExperimentArmScore | undefined, column: string): unknown {
  return score !== undefined && Object.prototype.hasOwnProperty.call(score, column) ? (score as Record<string, unknown>)[column] : undefined;
}

function cell(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  if (value === null) {
    return '-';
  }
  if (typeof value === 'string') {
    // An empty cell means the server didn't send the field, so an empty string is shown quoted.
    return value === '' ? '""' : printable(value);
  }
  return typeof value === 'number' ? String(value) : (JSON.stringify(value) ?? String(value));
}

/** A server value printed inline: `?` when it is missing or not a string or number. */
function field(value: unknown): string {
  if (typeof value === 'string') {
    return printable(value);
  }
  return typeof value === 'number' ? String(value) : '?';
}

/**
 * A hypothesis is prose and keeps its line breaks, but a lone `\r` would send the cursor back and let the
 * rest overwrite the line, so a value that still holds one after `\r\n` becomes `\n` is JSON-quoted.
 */
function prose(value: string | number): string {
  const text = String(value).replace(/\r\n/g, '\n');
  return text.includes('\r') ? JSON.stringify(text) : text;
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

type FieldChecks = ReadonlyMap<string, (value: unknown) => boolean>;

/**
 * An arm or revision line's fields it doesn't print, as JSON after two spaces (nothing when there are none):
 * unknown fields, and known ones whose value is of a type the line can't show.
 */
function unshownFieldsSuffix(source: object, fields: FieldChecks): string {
  const unshown = Object.entries(source).filter(([key, value]) => {
    const check = fields.get(key);
    return check === undefined || (value !== null && value !== undefined && !check(value));
  });
  return unshown.length > 0 ? `  ${JSON.stringify(Object.fromEntries(unshown))}` : '';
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
