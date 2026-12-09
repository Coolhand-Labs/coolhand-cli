import type { ApprenticeComparisonExample, ApprenticeComparisonSummary } from 'coolhand-node';

/** The `summary` of `GET /api/v2/apprentice_comparisons` for one apprentice-right call. */
export const apprenticeComparisonSummary: ApprenticeComparisonSummary = {
  answer_key: 'category_id',
  window: { from: '2026-11-09T00:00:00Z', to: '2026-12-09T00:00:00Z' },
  calls: 1,
  calls_without_answer_key: 0,
  agreement_rate: 0,
  disagreements: 1,
  label_coverage: 1,
  truncated: false,
  counts: { apprentice_right: 1 },
  comparison: {
    apprentice_right: 1,
    champion_right: 0,
    legacy_apprentice_right: 0,
    decisive: 1,
    min_decisive: 10,
    p_value: 1,
    verdict: 'insufficient_data',
  },
  by_champion_answer: {},
  by_apprentice_confidence: {},
};

export const apprenticeComparisonExample: ApprenticeComparisonExample = {
  log_id: 'log_1',
  call_id: 'call_1',
  created_at: '2026-12-08T10:00:00Z',
  category: 'apprentice_right',
  agree: false,
  apprentice_answer: 'cat_b',
  champion_answer: 'cat_a',
  apprentice_confidence: 0.91,
  human_answer: 'cat_b',
  evidence: 'structured',
  human_feedback_id: 'fb_1',
};
