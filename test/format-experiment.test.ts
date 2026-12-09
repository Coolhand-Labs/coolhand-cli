import { experimentLines, experimentRow } from '../src/format-experiment.js';
import type { ExperimentDetail } from 'coolhand-node';
import { evaluatedExperiment, experimentDetail } from './fixtures/experiment.js';
import { redact } from '../src/logger.js';

describe('experimentRow', () => {
  test('shows id, key, status and name', () => {
    expect(experimentRow(experimentDetail)).toBe('exp_1  checkout-copy  (running)  Shorter checkout copy');
  });

  test('adds the verdict once there is one', () => {
    expect(experimentRow({ ...experimentDetail, status: 'concluded', verdict: 'winner' })).toContain(
      '(concluded, winner)'
    );
  });
});

describe('experimentLines', () => {
  test('prints the set summary fields and skips null ones', () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).toContain('ID: exp_1');
    expect(text).toContain('Key: checkout-copy');
    expect(text).toContain('Primary metric: feedback');
    expect(text).toContain('Evaluate at: 2026-12-21T00:00:00Z');
    expect(text).toContain('Hypothesis: Shorter copy gets better feedback');
    expect(text).not.toContain('Workload ID');
    expect(text).not.toContain('Verdict');
    expect(text).not.toContain('Ended');
  });

  test("names each arm's template, or the declared tag to send for a tagged arm", () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).toContain('  control (champion, template)  template tmpl_1');
    expect(text).toContain(
      '  short "Short copy" (challenger, metadata_tag)  tag its logs with declared {"experiment":{"key":"checkout-copy","arm":"short"}}'
    );
  });

  test('prints an arm with neither a template nor a tag on its own', () => {
    const arm = { ...experimentDetail.arms[0], arm_type: 'bakeoff_champion' as const, template_id: null };
    const lines = experimentLines({ ...experimentDetail, arms: [arm] });
    expect(lines).toContain('  control (champion, bakeoff_champion)');
  });

  test('omits the revisions block when there are none, and says an unevaluated result is not evaluated yet', () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).not.toContain('Revisions');
    expect(text).toContain('Result\n------\nNot evaluated yet.');
    expect(text).not.toContain('Window');
    expect(text).not.toContain('Other');
  });

  test('prints each revision, with its traffic share when known', () => {
    const text = experimentLines({
      ...experimentDetail,
      revisions: [
        { fingerprint: '3f9a1c2b4d5e', status: 'running', traffic_percent: 10, registered_at: null, ended_at: null },
        { fingerprint: 'aaaaaaaaaaaa', status: 'concluded', traffic_percent: null, registered_at: null, ended_at: null },
      ],
    }).join('\n');
    expect(text).toContain('  3f9a1c2b4d5e  (running, 10% of traffic)');
    expect(text).toContain('  aaaaaaaaaaaa  (concluded)');
  });

  test('shortens a long fingerprint so redaction cannot swallow it', () => {
    const fingerprint = 'ab'.repeat(32);
    const lines = experimentLines({
      ...experimentDetail,
      revisions: [{ fingerprint, status: 'running', traffic_percent: null, registered_at: null, ended_at: null }],
    });
    expect(lines).toContain('  abababababab…  (running)');
    expect(redact(lines.join('\n'))).not.toContain('REDACTED');
  });
});

describe('experimentLines statistical guide', () => {
  const text = experimentLines(evaluatedExperiment).join('\n');

  test('shows the window, then every metric with the primary one first', () => {
    expect(text).toContain('Result\n------\nWindow: 2026-12-04T14:02:30Z → 2026-12-09T14:02:31Z');
    const order = ['correctness_pass_rate (primary metric)', '\nfeedback\n', '\nfailures\n', '\ncorrectness_score\n', '\ncost\n', '\nlatency\n'].map(
      (label) => text.indexOf(label)
    );
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).not.toContain('Other');
  });

  test('keeps the verdict and recommended arm visible', () => {
    expect(text).toContain('Verdict: equivalent');
    expect(text).toContain('Recommended arm: challenger');
  });

  test('a rate metric shows conversions, one row per arm, with null as "-"', () => {
    expect(text).toContain(
      [
        'correctness_pass_rate (primary metric)',
        '  arm         n    value     delta      z      confidence  p_winner  conversions  note',
        '  champion    400  0.88      -          -      -           0.7879    352          -',
        '  challenger  380  0.860526  -0.019474  -0.81  -           0.2121    327          -',
      ].join('\n')
    );
  });

  test('an average metric shows mean and stddev instead of conversions', () => {
    expect(text).toContain(
      [
        'cost',
        '  arm         n    value   delta    z       confidence  p_winner  mean    stddev  note',
        '  champion    394  0.0042  -        -       -           0         0.0042  0.0011  -',
        '  challenger  375  0.0009  -0.0033  -57.35  0.99        1         0.0009  0.0003  -',
      ].join('\n')
    );
  });

  test('shows the note on an untested arm', () => {
    const metrics = evaluatedExperiment.result.metrics;
    if (metrics === undefined) {
      throw new Error('fixture has no metrics');
    }
    const untested = { n: 0, value: null, delta: null, z: null, confidence: null, p_winner: null, note: 'needs_participants', conversions: 0 };
    const result = { metrics: { ...metrics, feedback: { champion: untested } } };
    expect(experimentLines({ ...experimentDetail, result }).join('\n')).toContain(
      '  champion  0  -      -      -  -           -         0            needs_participants'
    );
  });

  test('an evaluation with a window but no metrics says so', () => {
    const result = { window: { from: '2026-11-24T19:52:05Z', to: '2026-12-08T19:52:06Z' } };
    const lines = experimentLines({ ...experimentDetail, result });
    expect(lines.join('\n')).toContain(
      'Window: 2026-11-24T19:52:05Z → 2026-12-08T19:52:06Z\nNo metric scores were returned.'
    );
  });

  test('shows fields, metrics and enum values the CLI does not know instead of dropping them', () => {
    // A raw server body: unknown enum values are typed out of the SDK's unions, as they would arrive.
    const body = {
      ...evaluatedExperiment,
      kind: null,
      primary_metric: 'agreement_rate',
      verdict: 'promote',
      assessment: { opinion: 'keep_running' },
      result: {
        ...evaluatedExperiment.result,
        checks: [{ name: 'sample_ratio', ok: true }],
        metrics: {
          ...evaluatedExperiment.result.metrics,
          agreement_rate: { challenger: { n: 12, value: 0.75, delta: null, z: null, confidence: null, p_winner: null, note: null } },
          feedback: {
            champion: { ...evaluatedExperiment.result.metrics?.feedback.champion, interval: [0.72, 0.87] },
          },
        },
      },
    } as unknown as ExperimentDetail;
    const out = experimentLines(body).join('\n');

    expect(out).toContain('Primary metric: agreement_rate');
    expect(out).toContain('Verdict: promote');
    expect(out).not.toContain('Kind:');
    expect(out).toContain('Window: 2026-12-04T14:02:30Z');
    expect(out).toContain(
      'Result\n------\nWindow: 2026-12-04T14:02:30Z → 2026-12-09T14:02:31Z\n\nagreement_rate (primary metric)\n' +
        '  arm         n   value  delta  z  confidence  p_winner  note\n' +
        '  challenger  12  0.75   -      -  -           -         -'
    );
    expect(out).toContain('\ncorrectness_pass_rate\n');
    expect(out).toContain(
      '  arm       n    value  delta  z  confidence  p_winner  conversions  interval     note\n' +
        '  champion  120  0.8    -      -  -           0.6935    96           [0.72,0.87]  -'
    );
    expect(out).toContain('Other result fields\n-------------------\n{\n  "checks": [');
    expect(out).toContain('Other fields\n------------\n{\n  "assessment": {\n    "opinion": "keep_running"\n  }\n}');
  });
});
