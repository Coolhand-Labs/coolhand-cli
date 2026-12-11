import type { ApprenticeComparisonExample, ApprenticeComparisonResponse } from 'coolhand-node';

function percent(rate: number | null): string {
  return rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`;
}

/**
 * Quotes a string whose line breaks or tabs would break a table row or, with `\r`, overwrite it. The
 * answers are model output on end users' traffic, so one could otherwise fake a line of this report.
 */
function printable(text: string): string {
  return /[\r\n\t]/.test(text) ? JSON.stringify(text) : text;
}

function cell(value: string | number | boolean | null): string {
  return value === null ? '-' : printable(String(value));
}

function exampleRow(e: ApprenticeComparisonExample): string {
  const confidence = e.apprentice_confidence === null ? '-' : e.apprentice_confidence.toFixed(2);
  return [
    cell(e.log_id),
    cell(e.category),
    e.agree ? 'agree' : 'differ',
    `apprentice=${cell(e.apprentice_answer)}`,
    `champion=${cell(e.champion_answer)}`,
    `confidence=${confidence}`,
    `human=${cell(e.human_answer)}`,
  ].join('  ');
}

/** The human-readable view of `get-apprentice-comparison`: a short summary, the examples, the pagination line. */
export function apprenticeComparisonLines(result: ApprenticeComparisonResponse): string[] {
  const { summary, examples, pagination } = result;
  const { comparison } = summary;
  const lines = [
    `Window: ${summary.window.from} → ${summary.window.to}`,
    `Answer key: ${summary.answer_key ?? 'none'}`,
    `Calls: ${summary.calls} (${summary.calls_without_answer_key} without the answer key)${summary.truncated ? ', newest only (server cap hit)' : ''}`,
    `Agreement rate: ${percent(summary.agreement_rate)} (${summary.disagreements} disagreements, ${percent(summary.label_coverage)} settled by a person's action)`,
    `Verdict: ${comparison.verdict}: apprentice right ${comparison.apprentice_right}, champion right ${comparison.champion_right} ` +
      `(${comparison.decisive} decisive, ${comparison.min_decisive} needed, p=${comparison.p_value})`,
    '',
    'Examples',
    '--------',
  ];
  if (examples.length === 0) {
    lines.push('No examples on this page.');
  } else {
    lines.push(...examples.map(exampleRow));
  }
  lines.push(
    `Page ${pagination.current_page} of ${pagination.total_pages} (${pagination.total_count} total) — use --page N to navigate`
  );
  return lines;
}
