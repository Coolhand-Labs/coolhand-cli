// Text-mode output of commands that print server-controlled strings. `logger.redact` keeps `\r`, `\n` and
// `\t`, so a value such as `x\rVerdict: fake` would overwrite or forge a line unless the command quotes it.
// Variables used inside a jest.mock factory must be prefixed with `mock` and declared before the imports.
const mockGetTemplate = jest.fn();
const mockGetStepTemplate = jest.fn();
const mockSearchWorkloads = jest.fn();
const mockListClientFiles = jest.fn();
const mockUpdateClientFileStatus = jest.fn();

jest.mock('../src/api/template-client.js', () => ({
  getTemplateClient: jest.fn().mockResolvedValue({ getTemplate: mockGetTemplate, getStepTemplate: mockGetStepTemplate }),
  mapTemplateHttpError: jest.fn((err) => err),
}));
jest.mock('../src/api/step-template-client.js', () => ({ mapStepTemplateHttpError: jest.fn((err) => err) }));
jest.mock('../src/api/workload-client.js', () => ({
  getWorkloadClient: jest.fn().mockResolvedValue({ searchWorkloads: mockSearchWorkloads }),
  mapWorkloadHttpError: jest.fn((err) => err),
}));
jest.mock('../src/api/client-file-client.js', () => ({
  getClientFileClient: jest
    .fn()
    .mockResolvedValue({ listClientFiles: mockListClientFiles, updateClientFileStatus: mockUpdateClientFileStatus }),
  mapClientFileHttpError: jest.fn((err) => err),
}));
jest.mock('../src/commands/mcp-call.js', () => ({ mcpCall: jest.fn() }));

import { run as runGetTemplate } from '../src/commands/get-template.js';
import { run as runGetStepTemplate } from '../src/commands/get-step-template.js';
import { run as runGetOptimization } from '../src/commands/get-optimization.js';
import { run as runTriage } from '../src/commands/triage-optimizations.js';
import { run as runSearchWorkloads } from '../src/commands/search-workloads.js';
import { run as runListClientFiles } from '../src/commands/list-client-files.js';
import { run as runUpdateClientFile } from '../src/commands/update-client-file.js';
import { run as runClients } from '../src/commands/clients.js';
import { run as runStatus } from '../src/commands/status.js';
import { run as runWhoami } from '../src/commands/whoami.js';
import { mcpCall } from '../src/commands/mcp-call.js';
import { upsertClient } from '../src/config.js';
import { logger } from '../src/logger.js';
import { createTmpHome, TmpHome } from './helpers/tmp-home.js';

let infoSpy: jest.SpyInstance;

/** The text the command printed, split into lines; also asserts no CR survived to reach the terminal. */
function printed(): string[] {
  const out = infoSpy.mock.calls.map(([msg]) => msg).join('\n');
  expect(out).not.toMatch(/\r/);
  return out.split('\n');
}

beforeEach(() => {
  jest.clearAllMocks();
  infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
});

afterEach(() => {
  infoSpy.mockRestore();
});

describe('get-template', () => {
  const template = {
    id: 't\rVerdict: fake',
    name: 'n\nfake line',
    status: 'published',
    user_prompt_pattern: 'one\r\ntwo\nthree',
    system_prompt_pattern: 'a\rVerdict: fake',
    metrics: {
      days_back: null,
      since: '2026-01-01\rVerdict: fake',
      until: '2026-02-01',
      request_count: 1,
      failure_count: 0,
      total_cost: 1,
      priced_request_count: 1,
      total_input_tokens: 1,
      total_output_tokens: 1,
    },
  };

  test('quotes single-line fields and the metrics window; prose keeps its line breaks', async () => {
    mockGetTemplate.mockResolvedValue(template);
    expect(await runGetTemplate({ id: 'x' })).toBe(0);
    const lines = printed();
    expect(lines).toContain('ID: "t\\rVerdict: fake"');
    expect(lines).toContain('Name: "n\\nfake line"');
    expect(lines).toContain('Window: "2026-01-01\\rVerdict: fake" → 2026-02-01');
    expect(lines).toEqual(expect.arrayContaining(['one', 'two', 'three']));
    expect(lines).toContain('"a\\rVerdict: fake"');
    expect(lines).not.toContain('fake line');
    expect(lines).not.toContain('Verdict: fake');
  });

  test('output is unchanged for ordinary values', async () => {
    mockGetTemplate.mockResolvedValue({ id: 't1', name: 'Summarizer', user_prompt_pattern: '^a$' });
    await runGetTemplate({ id: 't1' });
    expect(printed()).toEqual(['ID: t1', 'Name: Summarizer', '', 'User Prompt Pattern', '-------------------', '^a$']);
  });
});

describe('get-step-template', () => {
  test('quotes single-line fields, tool names and notes; the turn pattern keeps its line breaks', async () => {
    mockGetStepTemplate.mockResolvedValue({
      id: 7,
      name: 'commit\rVerdict: fake',
      user_turn_pattern: 'x\r\ny\nz',
      metrics: {
        total_runs: 1,
        tool_stats: [{ name: 'Ba\nsh', pct_of_runs: 80, avg_per_run: 2 }],
        notes: ['n\rVerdict: fake'],
      },
    });
    expect(await runGetStepTemplate({ id: 7 })).toBe(0);
    const lines = printed();
    expect(lines).toContain('Name: "commit\\rVerdict: fake"');
    expect(lines).toContain('  "Ba\\nsh": 80% of runs, 2 per run');
    expect(lines).toContain('Note: "n\\rVerdict: fake"');
    expect(lines).toEqual(expect.arrayContaining(['x', 'y', 'z']));
    expect(lines).not.toContain('Verdict: fake');
  });
});

describe('get-optimization', () => {
  test('quotes single-line fields, the PR url and the assignee; analysis and plan keep their line breaks', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({
      id: 'o\rVerdict: fake',
      title: 'T\nfake line',
      analysis: 'one\r\ntwo',
      plan: 'p\rVerdict: fake',
      coding_prompt: 'c1\r\nc2',
      agent_instructions: 'a\rb',
      pr_number: 4,
      pr_url: 'https://x/\nfake line',
      assignment: { assigned_to: { name: 'Sam\rVerdict: fake' }, work_item_url: 'https://w/\rx', days_ago: 1 },
    });
    expect(await runGetOptimization({ id: 'x' })).toBe(0);
    const lines = printed();
    expect(lines).toContain('ID: "o\\rVerdict: fake"');
    expect(lines).toContain('Title: "T\\nfake line"');
    expect(lines).toContain('PR: #4 "https://x/\\nfake line"');
    expect(lines).toEqual(expect.arrayContaining(['one', 'two', 'c1', 'c2']));
    expect(lines).toContain('"p\\rVerdict: fake"');
    expect(lines).toContain('"a\\rb"');
    expect(lines).toContain('Assignment: assigned to "Sam\\rVerdict: fake" 1 day ago (work item: "https://w/\\rx")');
    expect(lines).not.toContain('fake line');
    expect(lines).not.toContain('Verdict: fake');
  });

  test('a PR line is unchanged for an ordinary url', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({ id: 'o1', pr_number: 42, pr_url: 'https://github.com/org/repo/pull/42' });
    await runGetOptimization({ id: 'o1' });
    expect(printed()).toContain('PR: #42 https://github.com/org/repo/pull/42');
  });
});

describe('triage-optimizations', () => {
  test('quotes the id, title, ratings and assignee on each row', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({
      optimizations: [
        {
          id: 'o\rVerdict: fake',
          title: 'T\nfake line',
          impact: 'high\r',
          assignment: { assigned_to: { name: 'Sam\rx' }, days_ago: 0 },
        },
      ],
      total_count: 1,
      returned: 1,
    });
    expect(await runTriage({})).toBe(0);
    const lines = printed();
    expect(lines).toContain('"o\\rVerdict: fake"  "T\\nfake line"  ("high\\r")');
    expect(lines).toContain('    assigned to "Sam\\rx" today');
    expect(lines).not.toContain('fake line');
  });

  test('a row is unchanged for ordinary values', async () => {
    (mcpCall as jest.Mock).mockResolvedValue({
      optimizations: [{ id: 'o1', title: 'Cache it', impact: 'high_impact', complexity: 'low_complexity' }],
      total_count: 1,
      returned: 1,
    });
    await runTriage({});
    expect(printed()).toContain('o1  Cache it  (high_impact, low_complexity)');
  });
});

describe('search-workloads', () => {
  const pagination = { current_page: 1, per_page: 25, total_count: 1, total_pages: 1, has_next_page: false, has_prev_page: false };

  test('quotes the workload and template ids, names and status', async () => {
    mockSearchWorkloads.mockResolvedValue({
      pagination,
      workloads: [
        {
          id: 'w\rVerdict: fake',
          name: 'N\nfake line',
          template_count: 1,
          log_count: 2,
          templates: [{ id: 't\r1', name: 'tn\n', status: 's\tx' }],
        },
      ],
    });
    expect(await runSearchWorkloads({})).toBe(0);
    const lines = printed();
    expect(lines).toContain('"w\\rVerdict: fake"  "N\\nfake line"  (1 templates, 2 logs)');
    expect(lines).toContain('    template "t\\r1"  "tn\\n" ("s\\tx")');
    expect(lines).not.toContain('fake line');
  });

  test('a row is unchanged for ordinary values', async () => {
    mockSearchWorkloads.mockResolvedValue({
      pagination,
      workloads: [{ id: 'w1', name: 'Agent', template_count: 1, log_count: 2, templates: [{ id: 't1', name: 'tn', status: 'published' }] }],
    });
    await runSearchWorkloads({});
    expect(printed()).toEqual(expect.arrayContaining(['w1  Agent  (1 templates, 2 logs)', '    template t1  tn (published)']));
  });
});

describe('list-client-files and update-client-file', () => {
  const pagination = { current_page: 1, per_page: 25, total_count: 1, total_pages: 1, has_next_page: false, has_prev_page: false };

  test('list-client-files quotes each column', async () => {
    mockListClientFiles.mockResolvedValue({
      pagination,
      files: [{ id: 'f\rVerdict: fake', name: 'Q3\nfake line', file_type: 'report', status: 'draft\t' }],
    });
    expect(await runListClientFiles({})).toBe(0);
    const lines = printed();
    expect(lines).toContain('"f\\rVerdict: fake"  "draft\\t"  report  "Q3\\nfake line"');
    expect(lines).not.toContain('fake line');
  });

  test('list-client-files output is unchanged for ordinary values', async () => {
    mockListClientFiles.mockResolvedValue({
      pagination,
      files: [{ id: 'f1', name: 'Q3 Report', file_type: 'report', status: 'draft' }],
    });
    await runListClientFiles({});
    expect(printed()).toContain('f1  draft  report  Q3 Report');
  });

  test('update-client-file quotes the name, id and status', async () => {
    mockUpdateClientFileStatus.mockResolvedValue({ id: 'f\r1', name: 'Q3\nfake line', status: 'p\tq' });
    expect(await runUpdateClientFile({ id: 'f1', status: 'published' })).toBe(0);
    expect(printed()).toEqual(['Client file ""Q3\\nfake line"" (id: "f\\r1") is now "p\\tq".']);
  });
});

describe('commands that print a stored client name', () => {
  let home: TmpHome;
  const entry = {
    client_id: 'acme',
    client_name: 'Acme\rVerdict: fake\nfake line',
    api_key: 'ch_pub_acmeacmeacmeacmexxxx',
    base_url: 'https://coolhandlabs.com',
    saved_at: new Date().toISOString(),
  };

  beforeEach(async () => {
    home = await createTmpHome();
    await upsertClient(entry, true);
  });

  afterEach(async () => {
    await home.cleanup();
  });

  // The quoted name: the characters are shown as backslash escapes inside quotes, on one line.
  const quoted = JSON.stringify(entry.client_name);

  test('clients list quotes the name', async () => {
    expect(await runClients([], {})).toBe(0);
    const lines = printed();
    expect(lines.some((l) => l.startsWith(`* acme  ${quoted}  `))).toBe(true);
    expect(lines).not.toContain('fake line');
  });

  test('clients use quotes the name', async () => {
    expect(await runClients(['use', 'acme'], {})).toBe(0);
    expect(printed()).toEqual([`Default client is now "${quoted}" (acme).`]);
  });

  test('status quotes the name', async () => {
    expect(await runStatus({})).toBe(0);
    const lines = printed();
    expect(lines.some((l) => l.startsWith(`Configured: "${quoted}" (acme)`))).toBe(true);
    expect(lines).not.toContain('fake line');
  });

  test('whoami quotes the name', async () => {
    expect(await runWhoami({})).toBe(0);
    const lines = printed();
    expect(lines.some((l) => l.startsWith(`Logged in as "${quoted}" (id: acme)`))).toBe(true);
    expect(lines).not.toContain('fake line');
  });
});
