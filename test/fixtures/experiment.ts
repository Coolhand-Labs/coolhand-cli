import type { ExperimentArmLive, ExperimentDetail } from 'coolhand-node';

/** An arm's `live` object as the experiment detail returns it. */
export const armLive: ExperimentArmLive = {
  as_of: '2026-12-09T12:00:00Z',
  exposures: null,
  first_exposure_at: null,
  latest_exposure_at: null,
  calls: 120,
  failures: 3,
  cost: { n: 117, total: 1.17, mean: 0.01, coverage: 1 },
  latency_ms: { n: 70, total: 58800, mean: 840, coverage: 0.5983 },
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
      live: {
        ...armLive,
        exposures: 0,
        calls: 0,
        failures: 0,
        cost: { n: 0, total: null, mean: null, coverage: null },
        latency_ms: { n: 0, total: null, mean: null, coverage: null },
      },
    },
  ],
  result: {},
  revisions: [],
};

/**
 * An evaluated experiment: the definition's example `result` and arms, on top of `experimentDetail`
 * (produced by the server's evaluator in its rswag spec).
 */
export const evaluatedExperiment: ExperimentDetail = {
  ...experimentDetail,
  id: 'yepkmpms9kgv',
  key: 'TicketTriage#call/haiku_is_enough',
  name: 'Haiku is enough',
  kind: 'custom',
  primary_metric: 'correctness_pass_rate',
  evaluated_at: '2026-12-09T14:02:31Z',
  verdict: 'equivalent',
  recommended_arm_key: 'challenger',
  arms: [
    { key: 'champion', name: 'Sonnet', role: 'champion', arm_type: 'template', template_id: '3ld1kyvcz94w', declared: null, live: armLive },
    {
      key: 'challenger',
      name: 'Haiku',
      role: 'challenger',
      arm_type: 'metadata_tag',
      template_id: null,
      declared: { experiment: { key: 'TicketTriage#call/haiku_is_enough', arm: 'challenger' } },
      live: armLive,
    },
  ],
  result: {
    window: { to: '2026-12-09T14:02:31Z', from: '2026-12-04T14:02:30Z' },
    metrics: {
      cost: {
        champion: { n: 394, z: null, mean: 0.0042, note: null, delta: null, value: 0.0042, stddev: 0.0011, p_winner: 0.0, confidence: null },
        challenger: { n: 375, z: -57.35, mean: 0.0009, note: null, delta: -0.0033, value: 0.0009, stddev: 0.0003, p_winner: 1.0, confidence: 0.99 },
      },
      latency: {
        champion: { n: 394, z: null, mean: 1850.0, note: null, delta: null, value: 1850.0, stddev: 420.0, p_winner: 0.0, confidence: null },
        challenger: { n: 375, z: -37.511, mean: 910.0, note: null, delta: -940.0, value: 910.0, stddev: 260.0, p_winner: 1.0, confidence: 0.99 },
      },
      failures: {
        champion: { n: 400, z: null, note: null, delta: null, value: 0.015, p_winner: 0.419, confidence: null, conversions: 6 },
        challenger: { n: 380, z: -0.218, note: null, delta: -0.001842, value: 0.013158, p_winner: 0.581, confidence: null, conversions: 5 },
      },
      feedback: {
        champion: { n: 120, z: null, note: null, delta: null, value: 0.8, p_winner: 0.6935, confidence: null, conversions: 96 },
        challenger: { n: 110, z: -0.505, note: null, delta: -0.027273, value: 0.772727, p_winner: 0.3065, confidence: null, conversions: 85 },
      },
      correctness_score: {
        champion: { n: 400, z: null, mean: 4.4, note: null, delta: null, value: 4.4, stddev: 0.7, p_winner: 0.9676, confidence: null },
        challenger: { n: 380, z: -1.854, mean: 4.3, note: null, delta: -0.1, value: 4.3, stddev: 0.8, p_winner: 0.0324, confidence: 0.9 },
      },
      correctness_pass_rate: {
        champion: { n: 400, z: null, note: null, delta: null, value: 0.88, p_winner: 0.7879, confidence: null, conversions: 352 },
        challenger: { n: 380, z: -0.81, note: null, delta: -0.019474, value: 0.860526, p_winner: 0.2121, confidence: null, conversions: 327 },
      },
    },
  },
};
