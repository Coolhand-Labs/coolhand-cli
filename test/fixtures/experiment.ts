import type { ExperimentArmLive, ExperimentDetail } from 'coolhand-node';

/** An arm's `live` object as the experiment detail returns it (required since coolhand-node 0.21). */
const armLive: ExperimentArmLive = {
  as_of: '2026-12-09T12:00:00Z',
  exposures: null,
  first_exposure_at: null,
  latest_exposure_at: null,
  calls: 0,
  failures: 0,
  cost: { n: 0, total: null, mean: null, coverage: null },
  latency_ms: { n: 0, total: null, mean: null, coverage: null },
};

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
      live: armLive,
    },
    {
      key: 'short',
      name: 'Short copy',
      role: 'challenger',
      arm_type: 'metadata_tag',
      template_id: null,
      declared: { experiment: { key: 'checkout-copy', arm: 'short' } },
      live: armLive,
    },
  ],
  result: {},
  revisions: [],
};
