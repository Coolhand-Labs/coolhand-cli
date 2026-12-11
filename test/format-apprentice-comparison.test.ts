import { apprenticeComparisonLines } from '../src/format-apprentice-comparison.js';
import { apprenticeComparisonExample, apprenticeComparisonSummary } from './fixtures/apprentice-comparison.js';

const pagination = { current_page: 1, per_page: 10, total_count: 1, total_pages: 1, has_next_page: false, has_prev_page: false };

function rows(example: Partial<typeof apprenticeComparisonExample>): string[] {
  const lines = apprenticeComparisonLines({
    summary: apprenticeComparisonSummary,
    examples: [{ ...apprenticeComparisonExample, ...example }],
    pagination,
  });
  return lines.slice(lines.indexOf('--------') + 1, -1);
}

describe('apprenticeComparisonLines', () => {
  test('prints one row per example', () => {
    const [row] = rows({});
    expect(row).toContain(apprenticeComparisonExample.log_id);
  });

  test('keeps an answer with line breaks on its own row, quoted, so it cannot fake a line', () => {
    const out = rows({ champion_answer: 'x\nVerdict: apprentice wins', apprentice_answer: 'a\rb', human_answer: 'h\tt' });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('champion="x\\nVerdict: apprentice wins"');
    expect(out[0]).toContain('apprentice="a\\rb"');
    expect(out[0]).toContain('human="h\\tt"');
    expect(out[0]).not.toMatch(/[\r\n\t]/);
  });
});
