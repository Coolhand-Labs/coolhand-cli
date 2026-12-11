import { experimentLines, experimentListLines, experimentRow } from '../src/format-experiment.js';
import type { ExperimentDetail } from 'coolhand-node';
import { armLive, evaluatedExperiment, experimentDetail } from './fixtures/experiment.js';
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

  test('quotes a value whose carriage return would overwrite the row', () => {
    expect(experimentRow({ ...experimentDetail, name: 'Shorter\rEVIL' })).toBe(
      'exp_1  checkout-copy  (running)  "Shorter\\rEVIL"'
    );
  });

  test('prints "?" for a field the server left out instead of "undefined"', () => {
    const body = { ...experimentDetail, key: undefined, status: undefined } as unknown as ExperimentDetail;
    expect(experimentRow(body)).toBe('exp_1  ?  (?)  Shorter checkout copy');
  });
});

describe('experimentListLines', () => {
  test('one row per experiment and nothing else when every item is an object', () => {
    expect(experimentListLines([experimentDetail])).toEqual(['exp_1  checkout-copy  (running)  Shorter checkout copy']);
  });

  test('keeps a non-list `experiments` under "Other fields" instead of crashing', () => {
    const experiments = { exp_1: experimentDetail } as unknown as ExperimentDetail[];
    expect(experimentListLines(experiments).join('\n')).toBe(
      `\nOther fields\n------------\n${JSON.stringify({ experiments }, null, 2)}`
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

  test('prints "?" for a template id that is not a string or number, and keeps its value as JSON', () => {
    const arm = { ...experimentDetail.arms[0], template_id: { id: 'tmpl_1' } } as unknown as ExperimentDetail['arms'][number];
    expect(experimentLines({ ...experimentDetail, arms: [arm] })).toContain(
      '  control (champion, template)  template ?  {"template_id":{"id":"tmpl_1"}}'
    );
  });

  test('keeps a revision field of a type the line cannot show as JSON at the end of the line', () => {
    const revision = { fingerprint: 'abc', status: 'running', traffic_percent: '50', ended_at: null } as unknown as ExperimentDetail['revisions'][number];
    expect(experimentLines({ ...experimentDetail, revisions: [revision] })).toContain('  abc  (running)  {"traffic_percent":"50"}');
  });

  test('appends arm fields the CLI does not know to that arm\'s line as JSON', () => {
    const arm = { ...experimentDetail.arms[0], weight: 3, notes: 'a\nb' } as unknown as ExperimentDetail['arms'][number];
    const lines = experimentLines({ ...experimentDetail, arms: [arm, experimentDetail.arms[1]] });
    expect(lines).toContain('  control (champion, template)  template tmpl_1  {"weight":3,"notes":"a\\nb"}');
    expect(lines.some((l) => l.startsWith('  short "Short copy"') && l.endsWith('"arm":"short"}}'))).toBe(true);
  });

  test("prints each arm's live traffic under it, with null stats as n/a", () => {
    const lines = experimentLines(experimentDetail);
    const control = lines.indexOf('  control (champion, template)  template tmpl_1');
    expect(lines.slice(control + 1, control + 4)).toEqual([
      '    Live as of 2026-12-09T12:00:00Z: 120 calls, 3 failed',
      '    Cost: 117 counted, mean $0.0100, total $1.1700, coverage 100%',
      '    Latency: 70 counted, mean 840 ms, total 58800 ms, coverage 59%',
    ]);
    const short = lines.findIndex((l) => l.startsWith('  short'));
    expect(lines.slice(short + 1, short + 4)).toEqual([
      '    Live as of 2026-12-09T12:00:00Z: 0 calls, 0 failed, 0 exposures',
      '    Cost: 0 counted, mean n/a, total n/a, coverage n/a',
      '    Latency: 0 counted, mean n/a, total n/a, coverage n/a',
    ]);
  });

  test('never rounds a coverage gap up to 100% or down to 0%', () => {
    const live = {
      ...armLive,
      cost: { ...armLive.cost, coverage: 0.996 },
      latency_ms: { ...armLive.latency_ms, coverage: 0.004 },
    };
    const text = experimentLines({ ...experimentDetail, arms: [{ ...experimentDetail.arms[0], live }] }).join('\n');
    expect(text).toMatch(/Cost: .*coverage 99%/);
    expect(text).toMatch(/Latency: .*coverage 0%/);
  });

  test('shows the exposure window when Squishling reported one', () => {
    const live = {
      ...armLive,
      exposures: 1500,
      first_exposure_at: '2026-12-01T00:00:00Z',
      latest_exposure_at: '2026-12-09T00:00:00Z',
    };
    const text = experimentLines({
      ...experimentDetail,
      arms: [{ ...experimentDetail.arms[0], live }],
    }).join('\n');
    expect(text).toContain('120 calls, 3 failed, 1500 exposures, exposed 2026-12-01T00:00:00Z to 2026-12-09T00:00:00Z');
  });

  test('prints an arm without live (an older server) on its own', () => {
    const bare = { ...experimentDetail.arms[0], live: undefined } as unknown as (typeof experimentDetail.arms)[0];
    const lines = experimentLines({ ...experimentDetail, arms: [bare] });
    expect(lines).toContain('  control (champion, template)  template tmpl_1');
    expect(lines.join('\n')).not.toContain('Live as of');
  });

  test('does not dump a `live` it prints under the arm into the arm line or "Other fields"', () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).not.toContain('"live"');
    expect(text).not.toContain('Other');
  });

  test('keeps a `live` that is not an object with both stats as JSON on the arm line instead of crashing', () => {
    const bad = { ...experimentDetail.arms[0], live: { as_of: 'now', calls: 1 } } as unknown as ExperimentDetail['arms'][number];
    const lines = experimentLines({ ...experimentDetail, arms: [bad, { ...experimentDetail.arms[1], live: 'later' as never }] });
    expect(lines).toContain('  control (champion, template)  template tmpl_1  {"live":{"as_of":"now","calls":1}}');
    expect(lines.join('\n')).toContain('{"live":"later"}');
    expect(lines.join('\n')).not.toContain('Live as of');
  });

  test('quotes a live value holding a line break so the arm block stays intact', () => {
    const live = { ...armLive, as_of: 'x\ny' };
    const lines = experimentLines({ ...experimentDetail, arms: [{ ...experimentDetail.arms[0], live }] });
    expect(lines).toContain('    Live as of "x\\ny": 120 calls, 3 failed');
  });

  test('omits the revisions block when there are none, and says an unevaluated result is not evaluated yet', () => {
    const text = experimentLines(experimentDetail).join('\n');
    expect(text).not.toContain('Revisions');
    expect(text).toContain('Result\n------\nNot evaluated yet.');
    expect(text).not.toContain('Window');
    expect(text).not.toContain('Other');
  });

  test('shows a summary field of an unexpected type under "Other fields" instead of dropping it', () => {
    const body = {
      ...experimentDetail,
      verdict: { label: 'winner' },
      hypothesis: ['shorter', 'copy'],
    } as unknown as ExperimentDetail;
    const out = experimentLines(body).join('\n');
    expect(out).not.toContain('Verdict:');
    expect(out).not.toContain('Hypothesis:');
    expect(out).toContain(
      `Other fields\n------------\n${JSON.stringify({ verdict: { label: 'winner' }, hypothesis: ['shorter', 'copy'] }, null, 2)}`
    );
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

  test('prints when a revision was registered and ended, and its fields the CLI does not know as JSON', () => {
    const revision = {
      fingerprint: '3f9a1c2b4d5e',
      status: 'concluded',
      traffic_percent: 10,
      registered_at: '2026-12-01T00:00:00Z',
      ended_at: '2026-12-08T00:00:00Z',
      model: 'gemini',
    } as unknown as ExperimentDetail['revisions'][number];
    expect(experimentLines({ ...experimentDetail, revisions: [revision] })).toContain(
      '  3f9a1c2b4d5e  (concluded, 10% of traffic, registered 2026-12-01T00:00:00Z, ended 2026-12-08T00:00:00Z)  {"model":"gemini"}'
    );
  });

  test('omits the revisions block when the server sends no revisions array', () => {
    const body = { ...experimentDetail, revisions: undefined } as unknown as ExperimentDetail;
    const text = experimentLines(body).join('\n');
    expect(text).not.toContain('Revisions');
    expect(text).toContain('Result\n------\nNot evaluated yet.');
  });

  test('quotes an arm key, name or role holding a line break so the Arms block stays intact', () => {
    const arm = { ...experimentDetail.arms[0], key: 'a\nb', name: 'x\ry', role: 'champion\t' } as unknown as ExperimentDetail['arms'][number];
    const lines = experimentLines({ ...experimentDetail, arms: [arm] });
    expect(lines.some((l) => l.startsWith('  "a\\nb" "x\\ry" ("champion\\t", '))).toBe(true);
    expect(lines.some((l) => /[\r\n\t]/.test(l))).toBe(false);
  });

  test('quotes a summary value holding a line break, but prints a multi-line hypothesis as written', () => {
    const lines = experimentLines({ ...experimentDetail, key: 'a\rb', hypothesis: 'Shorter copy\nconverts better' });
    expect(lines).toContain('Key: "a\\rb"');
    expect(lines).toContain('Hypothesis: Shorter copy\nconverts better');
  });

  test('prints a CRLF hypothesis with plain line breaks, and quotes one holding a lone carriage return', () => {
    expect(experimentLines({ ...experimentDetail, hypothesis: 'a\r\nb' })).toContain('Hypothesis: a\nb');
    expect(experimentLines({ ...experimentDetail, hypothesis: 'a\rb\nc' })).toContain('Hypothesis: "a\\rb\\nc"');
  });

  test('prints "?" for an arm or revision field the server left out', () => {
    const arm = { ...experimentDetail.arms[0], role: undefined, arm_type: undefined } as unknown as ExperimentDetail['arms'][number];
    const revision = { fingerprint: '3f9a1c2b4d5e' } as unknown as ExperimentDetail['revisions'][number];
    const text = experimentLines({ ...experimentDetail, arms: [arm], revisions: [revision] }).join('\n');
    expect(text).toContain(`  ${arm.key}`);
    expect(text).toContain(' (?, ?)');
    expect(text).toContain('  3f9a1c2b4d5e  (?)');
    expect(text).not.toContain('undefined');
  });

  test('keeps arm and revision items that are not objects under "Other fields" instead of crashing', () => {
    const body = {
      ...experimentDetail,
      arms: [experimentDetail.arms[0], null],
      revisions: [{ status: 'running' }, 'oops'],
    } as unknown as ExperimentDetail;
    const out = experimentLines(body).join('\n');
    expect(out).toContain('  ?  (running)');
    expect(out).not.toContain('undefined');
    expect(out).toContain(`Other fields\n------------\n${JSON.stringify({ arms: [null], revisions: ['oops'] }, null, 2)}`);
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
    const order = [
      'correctness_pass_rate (primary metric, higher is better)',
      '\nfeedback (higher is better)\n',
      '\nfailures (lower is better)\n',
      '\ncorrectness_score (higher is better)\n',
      '\ncost (lower is better)\n',
      '\nlatency (lower is better)\n',
    ].map((label) => text.indexOf(label));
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
        'correctness_pass_rate (primary metric, higher is better)',
        '  arm         n    value     delta      z      confidence  p_winner  conversions  note',
        '  champion    400  0.88      -          -      -           0.7879    352          -',
        '  challenger  380  0.860526  -0.019474  -0.81  -           0.2121    327          -',
      ].join('\n')
    );
  });

  test('an average metric shows mean and stddev instead of conversions', () => {
    expect(text).toContain(
      [
        'cost (lower is better)',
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
    expect(out).toContain('\ncorrectness_pass_rate (higher is better)\n');
    expect(out).toContain(
      '  arm       n    value  delta  z  confidence  p_winner  conversions  interval     note\n' +
        '  champion  120  0.8    -      -  -           0.6935    96           [0.72,0.87]  -'
    );
    expect(out).toContain('Other result fields\n-------------------\n{\n  "checks": [');
    expect(out).toContain('Other fields\n------------\n{\n  "assessment": {\n    "opinion": "keep_running"\n  }\n}');
  });

  const score = { n: 10, value: 0.5, delta: null, z: null, confidence: null, p_winner: null, note: null };
  // A raw server body, so a shape the SDK's types rule out can be tried.
  const withResult = (result: unknown): ExperimentDetail => ({ ...experimentDetail, result }) as ExperimentDetail;

  test('shows a metric value that is not a score map under "Other result fields" instead of crashing', () => {
    const body = {
      ...evaluatedExperiment,
      result: { ...evaluatedExperiment.result, metrics: { ...evaluatedExperiment.result.metrics, feedback: null, cost: 'pending' } },
    } as unknown as ExperimentDetail;
    const out = experimentLines(body).join('\n');
    expect(out).toContain('correctness_pass_rate (primary metric, higher is better)');
    expect(out).not.toContain('\nfeedback (');
    expect(out).not.toContain('\ncost (');
    expect(out).toContain(
      'Other result fields\n-------------------\n{\n  "metrics": {\n    "cost": "pending",\n    "feedback": null\n  }\n}'
    );
  });

  test.each([{ start: '2026-12-04T14:02:30Z' }, 'last 7 days', null])(
    'shows a window of unexpected shape (%p) under "Other result fields" instead of a Window line',
    (window) => {
      const out = experimentLines(withResult({ window, metrics: { feedback: { control: score } } })).join('\n');
      expect(out).not.toContain('Window:');
      expect(out).toContain(`Other result fields\n-------------------\n${JSON.stringify({ window }, null, 2)}`);
    }
  );

  test('says so when a metric has no arm scores', () => {
    expect(experimentLines(withResult({ metrics: { feedback: {} } })).join('\n')).toContain(
      'feedback (primary metric, higher is better)\n  (no arm scores)'
    );
  });

  test('appends scored arms the experiment does not list after its own arms, in the order received', () => {
    const result = { metrics: { feedback: { zeta: score, short: score, alpha: score, control: score } } };
    const lines = experimentLines(withResult(result));
    const table = lines.slice(lines.indexOf('feedback (primary metric, higher is better)') + 2);
    expect(table.map((r) => r.trim().split(' ')[0])).toEqual(['control', 'short', 'zeta', 'alpha']);
  });

  test('prints one score row for an arm key the arms list repeats', () => {
    const arms = [experimentDetail.arms[0], experimentDetail.arms[0]];
    const lines = experimentLines({ ...withResult({ metrics: { feedback: { control: score } } }), arms });
    const table = lines.slice(lines.indexOf('feedback (primary metric, higher is better)') + 2);
    expect(table.map((r) => r.trim().split(' ')[0])).toEqual(['control']);
  });

  test('leaves a cell blank for a field the server did not send, and prints "-" for null', () => {
    const partial = { n: 10, value: 0.5, delta: null, confidence: null, p_winner: null };
    expect(experimentLines(withResult({ metrics: { feedback: { control: partial } } })).join('\n')).toContain(
      '  arm      n   value  delta  z  confidence  p_winner  note\n  control  10  0.5    -         -           -'
    );
  });

  test('quotes an empty-string score value so it does not read as a field the server left out', () => {
    const lines = experimentLines(withResult({ metrics: { feedback: { control: { ...score, note: '' } } } }));
    expect(lines).toContain('  control  10  0.5    -      -  -           -         ""');
  });

  test('an unknown score field named like an Object method is a column, blank for the arms without it', () => {
    const lines = experimentLines(withResult({ metrics: { feedback: { control: { ...score, constructor: 2 }, short: score } } }));
    const heading = lines.indexOf('feedback (primary metric, higher is better)');
    expect(lines.slice(heading + 1, heading + 4)).toEqual([
      '  arm      n   value  delta  z  confidence  p_winner  constructor  note',
      '  control  10  0.5    -      -  -           -         2            -',
      '  short    10  0.5    -      -  -           -                      -',
    ]);
  });

  test('says no metric scores were returned when there are none', () => {
    const out = experimentLines(withResult({ metrics: {} })).join('\n');
    expect(out).toContain('Result\n------\nNo metric scores were returned.');
    expect(out).not.toContain('(primary metric');
  });

  test('keeps a metric with no tables under "Other result fields"', () => {
    const out = experimentLines(withResult({ metrics: { feedback: null } })).join('\n');
    expect(out).toContain('Result\n------\nNo metric scores were returned.');
    expect(out).not.toContain('(primary metric');
    expect(out).toContain('Other result fields\n-------------------\n{\n  "metrics": {\n    "feedback": null\n  }\n}');
  });

  test('keeps a metric named __proto__ under "Other result fields" instead of dropping it', () => {
    const out = experimentLines(withResult(JSON.parse('{"metrics":{"__proto__":[1,2],"feedback":{"control":{"n":1}}}}'))).join('\n');
    expect(out).toContain('Other result fields\n-------------------\n{\n  "metrics": {\n    "__proto__": [');
  });

  test('keeps a null `metrics` under "Other result fields", as it does a null window', () => {
    expect(experimentLines(withResult({ metrics: null })).join('\n')).toContain(
      'Other result fields\n-------------------\n{\n  "metrics": null\n}'
    );
  });

  test('tabulates only arms whose score is a record and shows the rest under "Other result fields"', () => {
    const result = { metrics: { feedback: { control: score, short: 'pending', alpha: null, beta: [1] } } };
    const lines = experimentLines(withResult(result));
    const heading = lines.indexOf('feedback (primary metric, higher is better)');
    const table = lines.slice(heading + 1, heading + 3);
    expect(table).toEqual([
      '  arm      n   value  delta  z  confidence  p_winner  note',
      '  control  10  0.5    -      -  -           -         -',
    ]);
    expect(lines.join('\n')).toContain(
      `Other result fields\n-------------------\n${JSON.stringify(
        { metrics: { feedback: { short: 'pending', alpha: null, beta: [1] } } },
        null,
        2
      )}`
    );
  });

  test('a metric whose arm scores are all non-records is not tabled', () => {
    const out = experimentLines(withResult({ metrics: { feedback: { champion: 'pending' } } })).join('\n');
    expect(out).toContain('No metric scores were returned.');
    expect(out).not.toContain('feedback (primary metric, higher is better)');
    expect(out).toContain('"feedback": {\n      "champion": "pending"\n    }');
  });

  test.each([undefined, null])('says a result of %p is not evaluated yet', (result) => {
    expect(experimentLines(withResult(result)).join('\n')).toContain('Result\n------\nNot evaluated yet.');
  });

  test('says a cancelled experiment with no result is not evaluated', () => {
    const out = experimentLines({ ...experimentDetail, status: 'cancelled' }).join('\n');
    expect(out).toContain('Result\n------\nNot evaluated.');
    expect(out).not.toContain('Not evaluated yet.');
  });

  test('says a concluded experiment with no result is not evaluated yet, since concluding queues a final evaluation', () => {
    const out = experimentLines({ ...experimentDetail, status: 'concluded' }).join('\n');
    expect(out).toContain('Result\n------\nNot evaluated yet.');
  });

  test('says a result is not evaluated yet for a status the CLI does not know', () => {
    const body = { ...experimentDetail, status: 'paused' } as unknown as ExperimentDetail;
    expect(experimentLines(body).join('\n')).toContain('Result\n------\nNot evaluated yet.');
  });

  test('shows window keys besides from and to under "Other result fields"', () => {
    const window = { from: '2026-12-04T14:02:30Z', to: '2026-12-09T14:02:31Z', excluded_hours: 3 };
    const out = experimentLines(withResult({ window, metrics: { feedback: { control: score } } })).join('\n');
    expect(out).toContain('Window: 2026-12-04T14:02:30Z → 2026-12-09T14:02:31Z');
    expect(out).toContain(`Other result fields\n-------------------\n${JSON.stringify({ window: { excluded_hours: 3 } }, null, 2)}`);
  });

  test('quotes a window bound, metric name or score field holding a line break', () => {
    const result = {
      window: { from: 'a\nb', to: '2026-12-09T14:02:31Z' },
      metrics: { 'x\ty': { control: score }, feedback: { control: { ...score, 'a\nb': 1 } } },
    };
    const lines = experimentLines(withResult(result));
    expect(lines).toContain('Window: "a\\nb" → 2026-12-09T14:02:31Z');
    expect(lines).toContain('"x\\ty"');
    expect(lines).toContain('  arm      n   value  delta  z  confidence  p_winner  "a\\nb"  note');
    expect(lines).toContain('  control  10  0.5    -      -  -           -         1       -');
    expect(lines.some((l) => /[\r\n\t]/.test(l))).toBe(false);
  });

  test('marks a quoted primary metric name as primary', () => {
    const body = { ...experimentDetail, primary_metric: 'a\nb', result: { metrics: { 'a\nb': { control: score } } } };
    expect(experimentLines(body as unknown as ExperimentDetail)).toContain('"a\\nb" (primary metric)');
  });

  test.each(['pending', [1, 2], 3])('shows a result that is not an object (%p) under "Other result fields"', (result) => {
    const out = experimentLines(withResult(result)).join('\n');
    expect(out).toContain('Result\n------\nNo metric scores were returned.');
    expect(out).toContain(`Other result fields\n-------------------\n${JSON.stringify({ result }, null, 2)}`);
  });

  test('quotes an arm key or cell holding a line break, tab or carriage return so the table stays intact', () => {
    const result = { metrics: { feedback: { 'a\rb': { ...score, note: 'line\nbreak' }, 'c\td': score } } };
    const lines = experimentLines(withResult(result));
    expect(lines.join('\n')).toContain('  "a\\rb"  10  0.5    -      -  -           -         "line\\nbreak"');
    expect(lines.join('\n')).toContain('  "c\\td"  10  0.5');
    expect(lines.some((l) => /[\r\t]/.test(l))).toBe(false);
    expect(lines.filter((l) => l.includes('\n'))).toEqual([]);
  });

  test('aligns a table whose cell logger redaction will replace', () => {
    const key = 'a'.repeat(40);
    const lines = experimentLines(withResult({ metrics: { feedback: { [key]: score } } })).map(redact);
    const header = lines.find((l) => l.startsWith('  arm '));
    const row = lines.find((l) => l.startsWith('  REDACTED '));
    expect(header?.indexOf(' n ')).toBe(row?.indexOf(' 10 '));
    expect(lines.join('\n')).toContain('  arm       n   value');
  });

  test('tabulates the scores of an evaluated experiment whose arms list holds a non-object item', () => {
    const body = { ...evaluatedExperiment, arms: [evaluatedExperiment.arms[0], null] } as unknown as ExperimentDetail;
    let lines: string[] = [];
    expect(() => {
      lines = experimentLines(body);
    }).not.toThrow();
    const out = lines.join('\n');
    expect(out).toContain(
      [
        'correctness_pass_rate (primary metric, higher is better)',
        '  arm         n    value     delta      z      confidence  p_winner  conversions  note',
        '  champion    400  0.88      -          -      -           0.7879    352          -',
        '  challenger  380  0.860526  -0.019474  -0.81  -           0.2121    327          -',
      ].join('\n')
    );
    expect(out).toContain(`Other fields\n------------\n${JSON.stringify({ arms: [null] }, null, 2)}`);
  });
});
