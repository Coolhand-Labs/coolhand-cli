import { experimentLines, experimentRow } from '../src/format-experiment.js';
import { experimentDetail } from './fixtures/experiment.js';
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

  test('omits the revisions and result blocks when they are empty', () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).not.toContain('Revisions');
    expect(text).not.toContain('Result');
  });

  test('prints each revision, with its traffic share when known, and the result as JSON', () => {
    const text = experimentLines({
      ...experimentDetail,
      revisions: [
        { fingerprint: '3f9a1c2b4d5e', status: 'running', traffic_percent: 10, registered_at: null, ended_at: null },
        { fingerprint: 'aaaaaaaaaaaa', status: 'concluded', traffic_percent: null, registered_at: null, ended_at: null },
      ],
      result: { window: { from: '2026-12-01', to: '2026-12-08' } },
    }).join('\n');
    expect(text).toContain('  3f9a1c2b4d5e  (running, 10% of traffic)');
    expect(text).toContain('  aaaaaaaaaaaa  (concluded)');
    expect(text).toContain('Result\n------\n{\n  "window": {\n    "from": "2026-12-01",\n    "to": "2026-12-08"\n  }\n}');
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
