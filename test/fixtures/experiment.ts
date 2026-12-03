import type { ExperimentDetail } from 'coolhand-node';

/** A registered experiment as `GET /api/v2/experiments/{id}` returns it. */
export const experimentDetail: ExperimentDetail = {
  id: 'exp_1',
  key: 'checkout-copy',
  name: 'Shorter checkout copy',
  hypothesis: 'Shorter copy gets better feedback',
  kind: 'prompt',
  origin: 'api',
  status: 'running',
  primary_metric: 'feedback',
  workload_id: null,
  started_at: '2026-12-01T00:00:00Z',
  evaluate_at: '2026-12-21T00:00:00Z',
  ended_at: null,
  evaluated_at: null,
  verdict: null,
  recommended_arm_key: null,
  arms: [
    {
      key: 'control',
      name: 'control',
      role: 'champion',
      arm_type: 'template',
      template_id: 'tmpl_1',
      declared: null,
    },
    {
      key: 'short',
      name: 'Short copy',
      role: 'challenger',
      arm_type: 'metadata_tag',
      template_id: null,
      declared: { experiment: { key: 'checkout-copy', arm: 'short' } },
    },
  ],
  result: {},
  revisions: [],
};
