jest.mock('../src/proxy/proxy.js', () => ({
  startProxy: jest.fn(),
}));
jest.mock('../src/proxy/certs.js', () => ({
  getOrCreateCA: jest.fn(),
  getCertPath: jest.fn(),
}));
jest.mock('../src/commands/claude.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/monitor.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/search-optimizations.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/close-optimization.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/triage-optimizations.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/claim-optimization.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/complete-optimization.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/search-feedback.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/get-feedback.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/fetch-log.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/search-logs.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/link-feedback.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/search-templates.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/get-template.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/list-step-templates.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/get-step-template.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/list-experiments.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/get-apprentice-comparison.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/get-experiment.js', () => ({
  run: jest.fn().mockResolvedValue(0),
  runByKey: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/register-experiment.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/update-experiment.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/search-help-articles.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/get-help-article.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/list-help-categories.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/search-workloads.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/get-realized-savings.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/search-referenced-files.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/list-referenced-file-sessions.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/upload-client-file.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/list-client-files.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/download-client-file.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/update-client-file.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/map-claude-projects.js', () => ({
  run: jest.fn(),
}));
jest.mock('../src/commands/analyze-claude-sessions.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/capture-turn.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/commands/flush-pending.js', () => ({
  run: jest.fn().mockResolvedValue(0),
  spawnBackgroundFlush: jest.fn(),
}));
jest.mock('../src/prompt.js', () => ({ confirm: jest.fn().mockResolvedValue(false) }));

import { promises as fs } from 'fs';
import * as path from 'path';
import { parseArgs, peelClientId, run } from '../src/cli.js';
import { CliError } from '../src/errors.js';
import { logger } from '../src/logger.js';
import { run as runFlushPending, spawnBackgroundFlush } from '../src/commands/flush-pending.js';
import { confirm } from '../src/prompt.js';
import { markFlushFailed, savePendingRecord } from '../src/pending-store.js';
import { createTmpHome, TmpHome } from './helpers/tmp-home.js';
import { run as runClaudeCommand } from '../src/commands/claude.js';
import { run as runMonitorCommand } from '../src/commands/monitor.js';
import { run as runSearchOptimizationsCommand } from '../src/commands/search-optimizations.js';
import { run as runCloseOptimizationCommand } from '../src/commands/close-optimization.js';
import { run as runTriageOptimizationsCommand } from '../src/commands/triage-optimizations.js';
import { run as runClaimOptimizationCommand } from '../src/commands/claim-optimization.js';
import { run as runCompleteOptimizationCommand } from '../src/commands/complete-optimization.js';
import { run as runSearchFeedbackCommand } from '../src/commands/search-feedback.js';
import { run as runGetFeedbackCommand } from '../src/commands/get-feedback.js';
import { run as runFetchLogCommand } from '../src/commands/fetch-log.js';
import { run as runSearchLogsCommand } from '../src/commands/search-logs.js';
import { run as runLinkFeedbackCommand } from '../src/commands/link-feedback.js';
import { run as runSearchTemplatesCommand } from '../src/commands/search-templates.js';
import { run as runGetTemplateCommand } from '../src/commands/get-template.js';
import { run as runListStepTemplatesCommand } from '../src/commands/list-step-templates.js';
import { run as runGetStepTemplateCommand } from '../src/commands/get-step-template.js';
import { run as runListExperimentsCommand } from '../src/commands/list-experiments.js';
import { run as runGetApprenticeComparisonCommand } from '../src/commands/get-apprentice-comparison.js';
import {
  run as runGetExperimentCommand,
  runByKey as runGetExperimentByKeyCommand,
} from '../src/commands/get-experiment.js';
import { run as runRegisterExperimentCommand } from '../src/commands/register-experiment.js';
import { run as runUpdateExperimentCommand } from '../src/commands/update-experiment.js';
import { run as runSearchHelpArticlesCommand } from '../src/commands/search-help-articles.js';
import { run as runGetHelpArticleCommand } from '../src/commands/get-help-article.js';
import { run as runListHelpCategoriesCommand } from '../src/commands/list-help-categories.js';
import { run as runSearchWorkloadsCommand } from '../src/commands/search-workloads.js';
import { run as runGetRealizedSavingsCommand } from '../src/commands/get-realized-savings.js';
import { run as runSearchReferencedFilesCommand } from '../src/commands/search-referenced-files.js';
import { run as runListReferencedFileSessionsCommand } from '../src/commands/list-referenced-file-sessions.js';
import { run as runUploadClientFileCommand } from '../src/commands/upload-client-file.js';
import { run as runListClientFilesCommand } from '../src/commands/list-client-files.js';
import { run as runDownloadClientFileCommand } from '../src/commands/download-client-file.js';
import { run as runUpdateClientFileCommand } from '../src/commands/update-client-file.js';
import { run as runMapClaudeProjectsCommand } from '../src/commands/map-claude-projects.js';
import { run as runAnalyzeClaudeSessions } from '../src/commands/analyze-claude-sessions.js';
import { run as runCaptureTurnCommand } from '../src/commands/capture-turn.js';

function makePending() {
  return savePendingRecord({
    command: 'report-blocker',
    kind: 'feedback' as const,
    payload: { explanation: 'x', creator_type: 'agent' as const },
    savedAt: '2026-06-29T12:00:00.000Z',
  });
}

describe('parseArgs', () => {
  test('extracts subcommand and flags', () => {
    const parsed = parseArgs(['login', '--base-url', 'https://x', '--json']);
    expect(parsed.command).toBe('login');
    expect(parsed.flags['base-url']).toBe('https://x');
    expect(parsed.flags.json).toBe(true);
  });

  test('supports = syntax', () => {
    const parsed = parseArgs(['login', '--base-url=https://x']);
    expect(parsed.flags['base-url']).toBe('https://x');
  });

  test('captures positional arguments', () => {
    const parsed = parseArgs(['clients', 'use', 'acme']);
    expect(parsed.command).toBe('clients');
    expect(parsed.positional).toEqual(['use', 'acme']);
  });

  test('treats short flag as boolean', () => {
    const parsed = parseArgs(['--version']);
    expect(parsed.flags.version).toBe(true);
  });

  test('does not consume positional id after boolean flag', () => {
    const parsed = parseArgs(['get-optimization', '--json', 'opt-1']);
    expect(parsed.command).toBe('get-optimization');
    expect(parsed.flags.json).toBe(true);
    expect(parsed.positional).toEqual(['opt-1']);
  });

  test('preserves multi-word positional text', () => {
    const parsed = parseArgs(['close-optimization', 'opt-1', 'looks', 'good']);
    expect(parsed.command).toBe('close-optimization');
    expect(parsed.positional).toEqual(['opt-1', 'looks', 'good']);
  });

  test('space-separated flag value starting with a dash is NOT consumed (use --flag=value instead)', () => {
    const parsed = parseArgs(['update-workload', '--description', '-1 fix']);
    expect(parsed.flags.description).toBe(true);
  });

  test('--flag=value syntax correctly captures a value starting with a dash', () => {
    const parsed = parseArgs(['update-workload', '--description=-1 fix']);
    expect(parsed.flags.description).toBe('-1 fix');
  });

  test.each(['--dry-run=true', '--dry-run=1', '--dry-run=false', '--json=yes', '--uninstall='])(
    'rejects %s on a boolean flag instead of dropping it',
    (arg) => {
      expect(() => parseArgs(['paperclip', 'install', arg])).toThrow(expect.objectContaining({ code: 'INVALID_ARGS' }));
    }
  );

  test('--anonymous keeps accepting =value', () => {
    expect(parseArgs(['capture-turn', '--anonymous=false']).flags.anonymous).toBe('false');
    expect(parseArgs(['capture-turn', '--anonymous=1']).flags.anonymous).toBe('1');
  });

  test('allowBooleanValues keeps the old lenient parse', () => {
    expect(parseArgs(['capture-turn', '--json=1'], { allowBooleanValues: true }).flags.json).toBe('1');
  });

  test('a value flag still takes =value', () => {
    expect(parseArgs(['paperclip', 'install', '--lead-agent=CEO']).flags['lead-agent']).toBe('CEO');
  });

  test('a single repeatable flag occurrence stays a string', () => {
    const parsed = parseArgs(['analyze-claude-sessions', '--project', 'coolhand-cli']);
    expect(parsed.flags.project).toBe('coolhand-cli');
  });

  test('repeated --project flags accumulate into an array in order', () => {
    const parsed = parseArgs(['analyze-claude-sessions', '--project', 'p1', '--project', 'p2', '--project', 'p3']);
    expect(parsed.flags.project).toEqual(['p1', 'p2', 'p3']);
  });

  test('repeatable flags accumulate across = and space syntaxes', () => {
    const parsed = parseArgs(['analyze-claude-sessions', '--exclude-project=p1', '--exclude-project', 'p2']);
    expect(parsed.flags['exclude-project']).toEqual(['p1', 'p2']);
  });

  test('a repeated non-repeatable flag still keeps only the last value', () => {
    const parsed = parseArgs(['login', '--base-url', 'https://a', '--base-url', 'https://b']);
    expect(parsed.flags['base-url']).toBe('https://b');
  });

  test('analyze-claude-sessions filter flags are mapped into command options', async () => {
    (runAnalyzeClaudeSessions as jest.Mock).mockClear();
    await run([
      'analyze-claude-sessions',
      '--dry-run',
      '--since', '7d',
      '--until', '2026-06-30',
      '--projects-dir', 'C:/tmp/projects',
      '--project', 'alpha',
      '--project', 'beta,gamma',
      '--exclude-project', 'secret',
    ]);
    expect(runAnalyzeClaudeSessions).toHaveBeenCalledWith(
      expect.objectContaining({
        dryRun: true,
        since: '7d',
        until: '2026-06-30',
        projectsDir: 'C:/tmp/projects',
        projects: ['alpha', 'beta', 'gamma'],
        excludeProjects: ['secret'],
      })
    );
  });
});

describe('run', () => {
  let home: TmpHome;
  let warnSpy: jest.SpyInstance;
  beforeEach(async () => {
    home = await createTmpHome();
    (runClaudeCommand as jest.Mock).mockResolvedValue(0);
    (runMonitorCommand as jest.Mock).mockResolvedValue(0);
    (runSearchOptimizationsCommand as jest.Mock).mockResolvedValue(0);
    (runCloseOptimizationCommand as jest.Mock).mockResolvedValue(0);
    (runTriageOptimizationsCommand as jest.Mock).mockResolvedValue(0);
    (runClaimOptimizationCommand as jest.Mock).mockResolvedValue(0);
    (runCompleteOptimizationCommand as jest.Mock).mockResolvedValue(0);
    (runSearchFeedbackCommand as jest.Mock).mockResolvedValue(0);
    (runGetFeedbackCommand as jest.Mock).mockResolvedValue(0);
    (runLinkFeedbackCommand as jest.Mock).mockResolvedValue(0);
    (runSearchTemplatesCommand as jest.Mock).mockResolvedValue(0);
    (runGetTemplateCommand as jest.Mock).mockResolvedValue(0);
    (runSearchHelpArticlesCommand as jest.Mock).mockResolvedValue(0);
    (runGetHelpArticleCommand as jest.Mock).mockResolvedValue(0);
    (runListHelpCategoriesCommand as jest.Mock).mockResolvedValue(0);
    (runSearchWorkloadsCommand as jest.Mock).mockResolvedValue(0);
    (runSearchLogsCommand as jest.Mock).mockResolvedValue(0);
    (runSearchReferencedFilesCommand as jest.Mock).mockResolvedValue(0);
    (runListReferencedFileSessionsCommand as jest.Mock).mockResolvedValue(0);
    (runUploadClientFileCommand as jest.Mock).mockResolvedValue(0);
    (runMapClaudeProjectsCommand as jest.Mock).mockResolvedValue(0);
    (runFlushPending as jest.Mock).mockClear().mockResolvedValue(0);
    (spawnBackgroundFlush as jest.Mock).mockClear();
    (confirm as jest.Mock).mockReset().mockResolvedValue(false);
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    await home.cleanup();
    (runClaudeCommand as jest.Mock).mockReset();
    (runMonitorCommand as jest.Mock).mockReset();
    (runSearchOptimizationsCommand as jest.Mock).mockReset();
    (runCloseOptimizationCommand as jest.Mock).mockReset();
    (runTriageOptimizationsCommand as jest.Mock).mockReset();
    (runClaimOptimizationCommand as jest.Mock).mockReset();
    (runCompleteOptimizationCommand as jest.Mock).mockReset();
    (runSearchFeedbackCommand as jest.Mock).mockReset();
    (runGetFeedbackCommand as jest.Mock).mockReset();
    (runLinkFeedbackCommand as jest.Mock).mockReset();
    (runSearchTemplatesCommand as jest.Mock).mockReset();
    (runGetTemplateCommand as jest.Mock).mockReset();
    (runSearchHelpArticlesCommand as jest.Mock).mockReset();
    (runGetHelpArticleCommand as jest.Mock).mockReset();
    (runListHelpCategoriesCommand as jest.Mock).mockReset();
    (runSearchWorkloadsCommand as jest.Mock).mockReset();
    (runSearchLogsCommand as jest.Mock).mockReset();
    (runSearchReferencedFilesCommand as jest.Mock).mockReset();
    (runListReferencedFileSessionsCommand as jest.Mock).mockReset();
    (runUploadClientFileCommand as jest.Mock).mockReset();
    (runMapClaudeProjectsCommand as jest.Mock).mockReset();
    warnSpy.mockRestore();
  });

  test('--version exits 0', async () => {
    const code = await run(['--version']);
    expect(code).toBe(0);
  });

  test('unknown command exits with USER_ERROR', async () => {
    const code = await run(['frobnicate']);
    expect(code).toBe(1);
  });

  test('status with no config exits 1', async () => {
    const code = await run(['status', '--json']);
    expect(code).toBe(1);
  });

  test('help exits 0', async () => {
    const code = await run(['help']);
    expect(code).toBe(0);
  });

  test('login --write-env without path returns INVALID_ARGS', async () => {
    const code = await run(['login', '--write-env']);
    expect(code).toBe(1);
  });

  test('get-optimization without id returns exit 1', async () => {
    const code = await run(['get-optimization']);
    expect(code).toBe(1);
  });

  test('search-optimizations with non-numeric --page returns exit 1', async () => {
    const code = await run(['search-optimizations', '--page', 'abc']);
    expect(code).toBe(1);
  });

  test('search-optimizations with --per-page over 50 returns exit 1', async () => {
    const code = await run(['search-optimizations', '--per-page', '51']);
    expect(code).toBe(1);
  });

  test('search-optimizations no longer reads --from or --to', async () => {
    const code = await run(['search-optimizations', '--from', '2024-01-01', '--to', '2024-02-01', '--days-back', '7']);
    expect(code).toBe(0);
    expect(runSearchOptimizationsCommand).toHaveBeenLastCalledWith({ daysBack: 7 });
  });

  test('close-optimization without id returns exit 1', async () => {
    const code = await run(['close-optimization']);
    expect(code).toBe(1);
  });

  test('close-optimization with id but no --reason-code returns exit 1', async () => {
    const code = await run(['close-optimization', 'abc-123', 'shipped it']);
    expect(code).toBe(1);
    expect(runCloseOptimizationCommand).not.toHaveBeenCalled();
  });

  test('close-optimization without --reason-code names the codes in --json mode', async () => {
    const { logger } = await import('../src/logger.js');
    const spy = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const code = await run(['close-optimization', 'abc-123', '--json']);
    expect(code).toBe(1);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'INVALID_ARGS', message: expect.stringContaining('too_risky') }));
    spy.mockRestore();
  });

  test('close-optimization dispatches the reason code and the positional note', async () => {
    const code = await run(['close-optimization', 'abc-123', '--reason-code', 'not_now', 'later', 'this', 'quarter', '--json']);
    expect(code).toBe(0);
    expect(runCloseOptimizationCommand).toHaveBeenCalledWith({
      id: 'abc-123', reasonCode: 'not_now', reason: 'later this quarter', json: true,
    });
  });

  test('close-optimization dispatches with only a reason code', async () => {
    await run(['close-optimization', 'abc-123', '--reason-code=other']);
    expect(runCloseOptimizationCommand).toHaveBeenCalledWith({ id: 'abc-123', reasonCode: 'other' });
  });

  test('triage-optimizations dispatches with defaults', async () => {
    const code = await run(['triage-optimizations']);
    expect(code).toBe(0);
    expect(runTriageOptimizationsCommand).toHaveBeenCalledWith({});
  });

  test('triage-optimizations dispatches --repo, --limit, --json and --client-id', async () => {
    await run(['triage-optimizations', '--repo', 'git@github.com:acme/app.git', '--limit', '5', '--json', '--client-id', 'acme']);
    expect(runTriageOptimizationsCommand).toHaveBeenCalledWith({
      repo: 'git@github.com:acme/app.git', limit: 5, json: true, clientId: 'acme',
    });
  });

  test('triage-optimizations --repo-auto does not swallow the next flag', async () => {
    await run(['triage-optimizations', '--repo-auto', '--json']);
    expect(runTriageOptimizationsCommand).toHaveBeenCalledWith({ repoAuto: true, json: true });
  });

  test('triage-optimizations rejects --repo with --repo-auto', async () => {
    const code = await run(['triage-optimizations', '--repo', 'x', '--repo-auto']);
    expect(code).toBe(1);
    expect(runTriageOptimizationsCommand).not.toHaveBeenCalled();
  });

  test.each(['abc', '0', '51', '-1'])('triage-optimizations rejects --limit %s', async (limit) => {
    const code = await run(['triage-optimizations', `--limit=${limit}`]);
    expect(code).toBe(1);
    expect(runTriageOptimizationsCommand).not.toHaveBeenCalled();
  });

  test('claim-optimization requires an <id>', async () => {
    const code = await run(['claim-optimization']);
    expect(code).toBe(1);
    expect(runClaimOptimizationCommand).not.toHaveBeenCalled();
  });

  test('claim-optimization dispatches the work item url', async () => {
    await run(['claim-optimization', 'opt-1', '--work-item-url', 'https://example.com/issues/1', '--json']);
    expect(runClaimOptimizationCommand).toHaveBeenCalledWith({
      id: 'opt-1', workItemUrl: 'https://example.com/issues/1', json: true,
    });
  });

  test('claim-optimization rejects a bare --work-item-url', async () => {
    const code = await run(['claim-optimization', 'opt-1', '--work-item-url']);
    expect(code).toBe(1);
    expect(runClaimOptimizationCommand).not.toHaveBeenCalled();
  });

  test('complete-optimization requires an <id> and a --note', async () => {
    expect(await run(['complete-optimization'])).toBe(1);
    expect(await run(['complete-optimization', 'opt-1'])).toBe(1);
    expect(await run(['complete-optimization', 'opt-1', '--note', '  '])).toBe(1);
    expect(runCompleteOptimizationCommand).not.toHaveBeenCalled();
  });

  test('complete-optimization dispatches the note and PR url', async () => {
    await run(['complete-optimization', 'opt-1', '--note', 'Added the index', '--pr-url', 'https://example.com/pull/2']);
    expect(runCompleteOptimizationCommand).toHaveBeenCalledWith({
      id: 'opt-1', note: 'Added the index', prUrl: 'https://example.com/pull/2',
    });
  });

  test.each([
    ['claim-optimization', runClaimOptimizationCommand, ['opt-1'], { id: 'opt-1' }],
    ['complete-optimization', runCompleteOptimizationCommand, ['opt-1', '--note', 'n'], { id: 'opt-1', note: 'n' }],
    ['close-optimization', runCloseOptimizationCommand, ['opt-1', '--reason-code', 'not_relevant'], { id: 'opt-1', reasonCode: 'not_relevant' }],
  ])('%s dispatches --repo and --repo-auto, and rejects both together', async (command, runner, argv, base) => {
    await run([command, ...argv, '--repo', 'git@github.com:acme/app.git']);
    expect(runner).toHaveBeenLastCalledWith({ ...base, repo: 'git@github.com:acme/app.git' });
    await run([command, ...argv, '--repo-auto', '--json']);
    expect(runner).toHaveBeenLastCalledWith({ ...base, repoAuto: true, json: true });
    await run([command, ...argv]);
    expect(runner).toHaveBeenLastCalledWith(base);
    (runner as jest.Mock).mockClear();
    expect(await run([command, ...argv, '--repo', 'x', '--repo-auto'])).toBe(1);
    expect(await run([command, ...argv, '--repo'])).toBe(1);
    expect(runner).not.toHaveBeenCalled();
  });

  test('triage-optimizations rejects a bare --repo', async () => {
    expect(await run(['triage-optimizations', '--repo'])).toBe(1);
    expect(runTriageOptimizationsCommand).not.toHaveBeenCalled();
  });

  test('close-optimization --repo-auto does not swallow the positional note', async () => {
    await run(['close-optimization', 'opt-1', '--reason-code', 'not_relevant', '--repo-auto', 'wrong', 'stack']);
    expect(runCloseOptimizationCommand).toHaveBeenCalledWith({
      id: 'opt-1', reasonCode: 'not_relevant', repoAuto: true, reason: 'wrong stack',
    });
  });

  test('command help for the triage commands tells agents to review stale assignments first', async () => {
    const { logger } = await import('../src/logger.js');
    for (const command of ['triage-optimizations', 'claim-optimization', 'get-optimization']) {
      const spy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
      expect(await run([command, '--help'])).toBe(0);
      const help = spy.mock.calls.map(([msg]) => msg as string).join('\n');
      expect(help).toMatch(/review them first/i);
      expect(help).toContain('complete-optimization');
      spy.mockRestore();
    }
  });

  test('update-optimization without id returns exit 1', async () => {
    const code = await run(['update-optimization']);
    expect(code).toBe(1);
  });

  test('get-workload without --id returns exit 1', async () => {
    const code = await run(['get-workload']);
    expect(code).toBe(1);
  });

  test('update-workload without --id returns exit 1', async () => {
    const code = await run(['update-workload', '--name', 'New name']);
    expect(code).toBe(1);
  });

  test('update-workload with --id but no --name/--description returns exit 1', async () => {
    const code = await run(['update-workload', '--id', 'wl-1']);
    expect(code).toBe(1);
  });

  test('update-workload with trailing --name (no value) returns exit 1 with a specific error', async () => {
    const spy = jest.spyOn(logger, 'info');
    const code = await run(['update-workload', '--id', 'wl-1', '--name']);
    expect(code).toBe(1);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('--name requires a value'));
    spy.mockRestore();
  });

  test('update-workload with --description value starting with a dash uses --description=VALUE, not silent drop', async () => {
    const spy = jest.spyOn(logger, 'info');
    const code = await run(['update-workload', '--id', 'wl-1', '--description', '-1 fix']);
    expect(code).toBe(1);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('--description requires a value'));
    spy.mockRestore();
  });

  test('update-workload with empty --name returns exit 1', async () => {
    const code = await run(['update-workload', '--id', 'wl-1', '--name', '']);
    expect(code).toBe(1);
  });

  test('fetch-log without <log-id> returns exit 1', async () => {
    const code = await run(['fetch-log']);
    expect(code).toBe(1);
  });

  test('fetch-log with invalid --section returns exit 1', async () => {
    const code = await run(['fetch-log', 'log-1', '--section', 'middle']);
    expect(code).toBe(1);
  });

  test('fetch-log with non-numeric --max-chars returns exit 1', async () => {
    const code = await run(['fetch-log', 'log-1', '--max-chars', 'lots']);
    expect(code).toBe(1);
  });

  test('fetch-log with --search-query and --section returns exit 1', async () => {
    const code = await run(['fetch-log', 'log-1', '--search-query', 'error', '--section', 'beginning']);
    expect(code).toBe(1);
  });

  test('fetch-log with --search-query and --max-chars returns exit 1', async () => {
    const code = await run(['fetch-log', 'log-1', '--search-query', 'error', '--max-chars', '500']);
    expect(code).toBe(1);
  });

  test('search-logs with non-numeric --page returns exit 1', async () => {
    const code = await run(['search-logs', '--page', 'abc']);
    expect(code).toBe(1);
  });

  test('search-logs with --per-page over 100 returns exit 1', async () => {
    const code = await run(['search-logs', '--per-page', '101']);
    expect(code).toBe(1);
  });

  test('search-logs with non-numeric --days-back returns exit 1', async () => {
    const code = await run(['search-logs', '--days-back', 'abc']);
    expect(code).toBe(1);
  });

  test('search-logs --include-total is boolean and does not swallow a following token', async () => {
    (runSearchLogsCommand as jest.Mock).mockClear();
    await run(['search-logs', '--include-total', '--per-page', '5']);
    expect(runSearchLogsCommand).toHaveBeenCalledWith(expect.objectContaining({ includeTotal: true, perPage: 5 }));
  });

  test('search-logs omits includeTotal by default', async () => {
    (runSearchLogsCommand as jest.Mock).mockClear();
    await run(['search-logs']);
    expect(runSearchLogsCommand).toHaveBeenCalledWith(expect.not.objectContaining({ includeTotal: true }));
  });

  test('search-templates with an invalid --status returns exit 1', async () => {
    const code = await run(['search-templates', '--status', 'archived']);
    expect(code).toBe(1);
  });

  test('search-templates with --per-page over 100 returns exit 1', async () => {
    const code = await run(['search-templates', '--per-page', '101']);
    expect(code).toBe(1);
  });

  test('search-templates with non-numeric --page returns exit 1', async () => {
    const code = await run(['search-templates', '--page', 'abc']);
    expect(code).toBe(1);
  });

  test('search-templates forwards its filter flags to the command', async () => {
    const code = await run([
      'search-templates',
      '--search', 'summar',
      '--workload-id', 'wl-1',
      '--status', 'published',
      '--include-deprecated',
      '--include-system',
      '--page', '2',
      '--per-page', '50',
    ]);
    expect(code).toBe(0);
    expect(runSearchTemplatesCommand).toHaveBeenCalledWith({
      search: 'summar',
      workloadId: 'wl-1',
      status: 'published',
      includeDeprecated: true,
      includeSystem: true,
      page: 2,
      perPage: 50,
    });
  });

  test('--include-deprecated and --include-system parse as booleans, not value flags', async () => {
    await run(['search-templates', '--include-deprecated', '--include-system']);
    expect(runSearchTemplatesCommand).toHaveBeenCalledWith({
      includeDeprecated: true,
      includeSystem: true,
    });
  });

  test('get-realized-savings forwards --client-id and --json to the command', async () => {
    const code = await run(['get-realized-savings', '--client-id', 'acme', '--json']);
    expect(code).toBe(0);
    expect(runGetRealizedSavingsCommand).toHaveBeenCalledWith({ clientId: 'acme', json: true });
  });

  test('get-realized-savings passes empty options when no flags are given', async () => {
    await run(['get-realized-savings']);
    expect(runGetRealizedSavingsCommand).toHaveBeenCalledWith({});
  });

  test('search-workloads forwards its flags to the command', async () => {
    const code = await run([
      'search-workloads',
      '--search', 'agent',
      '--include-archived',
      '--include-system',
      '--include-templates',
      '--include-metrics',
      '--days-back', '7',
      '--since', '2026-09-01T00:00:00+02:00',
      '--until', '2026-10-01',
      '--page', '2',
      '--per-page', '50',
      '--client-id', 'acme',
      '--json',
    ]);
    expect(code).toBe(0);
    expect(runSearchWorkloadsCommand).toHaveBeenCalledWith({
      search: 'agent',
      includeArchived: true,
      includeSystem: true,
      includeTemplates: true,
      includeMetrics: true,
      daysBack: 7,
      since: '2026-09-01T00:00:00+02:00',
      until: '2026-10-01',
      page: 2,
      perPage: 50,
      clientId: 'acme',
      json: true,
    });
  });

  test('--include-metrics parses as a boolean, not a value flag', async () => {
    await run(['search-workloads', '--include-metrics', '--days-back', '3']);
    expect(runSearchWorkloadsCommand).toHaveBeenCalledWith({ includeMetrics: true, daysBack: 3 });
  });

  test.each([
    ['--days-back', '0'],
    ['--days-back', '1.5'],
    ['--days-back', 'abc'],
    ['--page', '0'],
    ['--per-page', '101'],
  ])('search-workloads rejects %s %s with exit 1', async (flag, value) => {
    const code = await run(['search-workloads', flag, value]);
    expect(code).toBe(1);
    expect(runSearchWorkloadsCommand).not.toHaveBeenCalled();
  });

  test('search-workloads rejects --since with no value', async () => {
    const code = await run(['search-workloads', '--since']);
    expect(code).toBe(1);
  });

  test('search-templates forwards metrics flags', async () => {
    await run(['search-templates', '--include-metrics', '--days-back', '7', '--since', '2026-09-01', '--until', '2026-10-01']);
    expect(runSearchTemplatesCommand).toHaveBeenCalledWith({
      includeMetrics: true,
      daysBack: 7,
      since: '2026-09-01',
      until: '2026-10-01',
    });
  });

  test('search-templates rejects a non-positive --days-back', async () => {
    expect(await run(['search-templates', '--days-back', '0'])).toBe(1);
  });

  test('get-template --no-metrics and window flags are forwarded', async () => {
    await run(['get-template', 'tmpl-1', '--no-metrics', '--days-back', '14', '--since', '2026-09-01', '--until', '2026-10-01']);
    expect(runGetTemplateCommand).toHaveBeenCalledWith({
      id: 'tmpl-1',
      noMetrics: true,
      daysBack: 14,
      since: '2026-09-01',
      until: '2026-10-01',
    });
  });

  test('search-logs forwards the cost flags, sending --min-cost 0', async () => {
    await run([
      'search-logs',
      '--since', '2026-09-01T00:00:00+02:00',
      '--until', '2026-10-01',
      '--min-cost', '0',
      '--order', 'cost_desc',
      '--project-path', '/work/app',
      '--source-application', 'claude-code',
    ]);
    expect(runSearchLogsCommand).toHaveBeenCalledWith({
      since: '2026-09-01T00:00:00+02:00',
      until: '2026-10-01',
      minCost: 0,
      order: 'cost_desc',
      projectPath: '/work/app',
      sourceApplication: 'claude-code',
    });
  });

  test('search-logs forwards --experiment-key and --experiment-arm', async () => {
    await run(['search-logs', '--experiment-key', 'TicketTriage#call', '--experiment-arm', 'haiku']);
    expect(runSearchLogsCommand).toHaveBeenLastCalledWith({ experimentKey: 'TicketTriage#call', experimentArm: 'haiku' });
  });

  test.each(['--experiment-key', '--experiment-arm', '--search'])('%s without a value returns exit 1', async (flag) => {
    (runSearchLogsCommand as jest.Mock).mockClear();
    (runListExperimentsCommand as jest.Mock).mockClear();
    const command = flag === '--search' ? 'list-experiments' : 'search-logs';
    expect(await run([command, flag])).toBe(1);
    expect(runSearchLogsCommand).not.toHaveBeenCalled();
    expect(runListExperimentsCommand).not.toHaveBeenCalled();
  });

  test('search-logs parses a decimal --min-cost', async () => {
    await run(['search-logs', '--min-cost', '0.25']);
    expect(runSearchLogsCommand).toHaveBeenCalledWith({ minCost: 0.25 });
  });

  test.each(['abc', '-1', '1e3', '.5', ''])('search-logs rejects --min-cost %p with exit 1', async (value) => {
    const code = await run(['search-logs', `--min-cost=${value}`]);
    expect(code).toBe(1);
    expect(runSearchLogsCommand).not.toHaveBeenCalled();
  });

  test('search-logs does not allowlist --order client-side', async () => {
    await run(['search-logs', '--order', 'bogus']);
    expect(runSearchLogsCommand).toHaveBeenCalledWith({ order: 'bogus' });
  });

  test('get-template without <template-id> returns exit 1', async () => {
    const code = await run(['get-template']);
    expect(code).toBe(1);
  });

  test('get-template forwards the positional id to the command', async () => {
    const code = await run(['get-template', 'tmpl-1', '--json']);
    expect(code).toBe(0);
    expect(runGetTemplateCommand).toHaveBeenCalledWith({ id: 'tmpl-1', json: true });
  });

  test('fetch-log --include-turn-metrics parses as a boolean and is forwarded', async () => {
    await run(['fetch-log', 'log-1', '--include-turn-metrics']);
    expect(runFetchLogCommand).toHaveBeenCalledWith({ logId: 'log-1', includeTurnMetrics: true });
  });

  test('fetch-log --include-turn-metrics does not swallow a following positional', async () => {
    await run(['fetch-log', '--include-turn-metrics', 'log-1']);
    expect(runFetchLogCommand).toHaveBeenLastCalledWith({ logId: 'log-1', includeTurnMetrics: true });
  });

  test('list-step-templates forwards its flags to the command', async () => {
    const code = await run([
      'list-step-templates',
      '--search', 'comm',
      '--step-type', 'tool_step',
      '--include-metrics',
      '--page', '2',
      '--per-page', '10',
      '--client-id', 'c1',
      '--json',
    ]);
    expect(code).toBe(0);
    expect(runListStepTemplatesCommand).toHaveBeenCalledWith({
      search: 'comm',
      stepType: 'tool_step',
      includeMetrics: true,
      page: 2,
      perPage: 10,
      clientId: 'c1',
      json: true,
    });
  });

  test('list-step-templates with no flags sends no options', async () => {
    await run(['list-step-templates']);
    expect(runListStepTemplatesCommand).toHaveBeenCalledWith({});
  });

  test.each([
    ['--step-type', 'skill'],
    ['--per-page', '101'],
    ['--page', '0'],
  ])('list-step-templates rejects %s %s with exit 1', async (flag, value) => {
    (runListStepTemplatesCommand as jest.Mock).mockClear();
    expect(await run(['list-step-templates', flag, value])).toBe(1);
    expect(runListStepTemplatesCommand).not.toHaveBeenCalled();
  });

  test('get-step-template parses the id as an integer and forwards --no-metrics', async () => {
    await run(['get-step-template', '42', '--no-metrics', '--json']);
    expect(runGetStepTemplateCommand).toHaveBeenCalledWith({ id: 42, noMetrics: true, json: true });
  });

  test('get-step-template without an id returns exit 1', async () => {
    expect(await run(['get-step-template'])).toBe(1);
  });

  test.each(['abc', '0', '-3', '1.5', '1e3', '9007199254740993'])(
    'get-step-template rejects id %p with exit 1 before calling the command',
    async (id) => {
      (runGetStepTemplateCommand as jest.Mock).mockClear();
      expect(await run(['get-step-template', `${id}`])).toBe(1);
      expect(runGetStepTemplateCommand).not.toHaveBeenCalled();
    }
  );

  test('list-experiments forwards its flags to the command', async () => {
    const code = await run([
      'list-experiments',
      '--status', 'running',
      '--origin', 'api',
      '--kind', 'bakeoff',
      '--workload-id', 'wl_1',
      '--search', 'checkout copy',
      '--page', '2',
      '--per-page', '50',
      '--client-id', 'c1',
      '--json',
    ]);
    expect(code).toBe(0);
    expect(runListExperimentsCommand).toHaveBeenCalledWith({
      status: 'running',
      origin: 'api',
      kind: 'bakeoff',
      workloadId: 'wl_1',
      search: 'checkout copy',
      page: 2,
      perPage: 50,
      clientId: 'c1',
      json: true,
    });
  });

  test('list-experiments rejects a stray argument with exit 1', async () => {
    (runListExperimentsCommand as jest.Mock).mockClear();
    expect(await run(['list-experiments', '--status', 'running', 'extra'])).toBe(1);
    expect(runListExperimentsCommand).not.toHaveBeenCalled();
  });

  test('list-experiments with no flags sends no options', async () => {
    await run(['list-experiments']);
    expect(runListExperimentsCommand).toHaveBeenLastCalledWith({});
  });

  test.each([
    ['--status', 'paused'],
    ['--origin', 'manual'],
    ['--kind', 'other'],
    ['--per-page', '101'],
    ['--page', '0'],
  ])('list-experiments rejects %s %s with exit 1', async (flag, value) => {
    (runListExperimentsCommand as jest.Mock).mockClear();
    expect(await run(['list-experiments', flag, value])).toBe(1);
    expect(runListExperimentsCommand).not.toHaveBeenCalled();
  });

  test('get-apprentice-comparison forwards its flags to the command, --per as `per`', async () => {
    const code = await run([
      'get-apprentice-comparison',
      '--workload-id', 'wl_1',
      '--since', '2026-12-01T00:00:00+02:00',
      '--until', '2026-12-08T00:00:00Z',
      '--category', 'both_wrong',
      '--answer-key', 'category_id',
      '--page', '2',
      '--per', '50',
      '--client-id', 'c1',
      '--json',
    ]);
    expect(code).toBe(0);
    expect(runGetApprenticeComparisonCommand).toHaveBeenCalledWith({
      workloadId: 'wl_1',
      since: '2026-12-01T00:00:00+02:00',
      until: '2026-12-08T00:00:00Z',
      category: 'both_wrong',
      answerKey: 'category_id',
      page: 2,
      per: 50,
      clientId: 'c1',
      json: true,
    });
  });

  test('get-apprentice-comparison with no flags sends no options', async () => {
    await run(['get-apprentice-comparison']);
    expect(runGetApprenticeComparisonCommand).toHaveBeenLastCalledWith({});
  });

  test.each([
    [['extra']],
    [['--category', 'bogus']],
    [['--per', '101']],
    [['--per', '0']],
    [['--page', '0']],
    [['--per-page', '10']],
    [['--since']],
  ])('get-apprentice-comparison rejects %j with exit 1', async (args) => {
    (runGetApprenticeComparisonCommand as jest.Mock).mockClear();
    expect(await run(['get-apprentice-comparison', ...args])).toBe(1);
    expect(runGetApprenticeComparisonCommand).not.toHaveBeenCalled();
  });

  test('get-experiment forwards the id', async () => {
    await run(['get-experiment', 'exp_1', '--client-id', 'c1', '--json']);
    expect(runGetExperimentCommand).toHaveBeenCalledWith({ id: 'exp_1', clientId: 'c1', json: true });
  });

  test('get-experiment-by-key forwards the key untouched', async () => {
    await run(['get-experiment-by-key', 'TicketTriage#call/haiku_is_enough']);
    expect(runGetExperimentByKeyCommand).toHaveBeenCalledWith({ key: 'TicketTriage#call/haiku_is_enough' });
  });

  test('get-experiment-by-key takes flags before -- and the key after it', async () => {
    await run(['get-experiment-by-key', '--json', '--client-id', 'acme', '--', 'abc']);
    expect(runGetExperimentByKeyCommand).toHaveBeenLastCalledWith({ key: 'abc', clientId: 'acme', json: true });
  });

  test.each([
    [['get-experiment-by-key', '--', 'abc', '--json', '--client-id', 'acme'], '--json'],
    [['get-experiment-by-key', 'k1', 'k2'], 'k2'],
    [['get-experiment', '--', 'exp_1', '--client-id', 'acme'], '--client-id'],
    [['get-experiment', 'exp_1', 'exp_2'], 'exp_2'],
    [['update-experiment', '--name', 'x', '--', 'exp_1', '--status', 'cancelled'], '--status'],
    [['update-experiment', 'exp_1', '--name', 'New', 'Name'], 'Name'],
  ])('%j rejects the extra argument as INVALID_ARGS before calling the command', async (argv, extra) => {
    (runGetExperimentCommand as jest.Mock).mockClear();
    (runGetExperimentByKeyCommand as jest.Mock).mockClear();
    (runUpdateExperimentCommand as jest.Mock).mockClear();
    const spy = jest.spyOn(logger, 'json');
    expect(await run([argv[0], '--json', ...argv.slice(1)])).toBe(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: false,
        error: 'INVALID_ARGS',
        message: expect.stringMatching(new RegExp(`also got "${extra}"; quote a flag value that contains spaces, and put any flags before --`)),
      })
    );
    spy.mockRestore();
    expect(runGetExperimentCommand).not.toHaveBeenCalled();
    expect(runGetExperimentByKeyCommand).not.toHaveBeenCalled();
    expect(runUpdateExperimentCommand).not.toHaveBeenCalled();
  });

  test.each(['get-experiment', 'get-experiment-by-key', 'update-experiment'])(
    '%s without its positional argument returns exit 1',
    async (command) => {
      expect(await run([command, '--name', 'x'])).toBe(1);
    }
  );

  test.each([
    [['get-experiment', '.']],
    [['get-experiment', '..']],
    [['get-experiment', ' ']],
    [['update-experiment', '..', '--name', 'x']],
  ])('%j rejects the id as INVALID_ARGS before calling the command', async (argv) => {
    (runGetExperimentCommand as jest.Mock).mockClear();
    (runUpdateExperimentCommand as jest.Mock).mockClear();
    const spy = jest.spyOn(logger, 'json');
    expect(await run([...argv, '--json'])).toBe(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, error: 'INVALID_ARGS', message: expect.stringContaining('is not an experiment ID') })
    );
    spy.mockRestore();
    expect(runGetExperimentCommand).not.toHaveBeenCalled();
    expect(runUpdateExperimentCommand).not.toHaveBeenCalled();
  });

  test('register-experiment builds the experiment, one arm per --arm', async () => {
    const code = await run([
      'register-experiment',
      '--key', 'checkout-copy',
      '--name', 'Shorter checkout copy',
      '--evaluate-at', '2026-12-21T00:00:00Z',
      '--arm', 'key=control,role=champion,template_id=tmpl_1',
      '--arm', 'key=short, role=challenger, name=Short copy, template_external_key=ext-2',
      '--hypothesis', 'Shorter copy gets better feedback',
      '--kind', 'prompt',
      '--primary-metric', 'feedback',
      '--started-at', '2026-12-01T00:00:00Z',
      '--workload-id', 'wl_1',
      '--json',
    ]);
    expect(code).toBe(0);
    expect(runRegisterExperimentCommand).toHaveBeenCalledWith({
      experiment: {
        key: 'checkout-copy',
        name: 'Shorter checkout copy',
        evaluate_at: '2026-12-21T00:00:00Z',
        arms: [
          { key: 'control', role: 'champion', template_id: 'tmpl_1' },
          { key: 'short', role: 'challenger', name: 'Short copy', template_external_key: 'ext-2' },
        ],
        hypothesis: 'Shorter copy gets better feedback',
        kind: 'prompt',
        primary_metric: 'feedback',
        started_at: '2026-12-01T00:00:00Z',
        workload_id: 'wl_1',
      },
      json: true,
    });
  });

  test('register-experiment leaves the arm-count and champion rules to the server', async () => {
    (runRegisterExperimentCommand as jest.Mock).mockClear();
    const code = await run([
      'register-experiment', '--key', 'k', '--name', 'n', '--evaluate-at', '2026-12-21',
      '--arm', 'key=a,role=challenger',
    ]);
    expect(code).toBe(0);
    expect(runRegisterExperimentCommand).toHaveBeenCalledWith({
      experiment: { key: 'k', name: 'n', evaluate_at: '2026-12-21', arms: [{ key: 'a', role: 'challenger' }] },
    });
  });

  const registerBase = ['register-experiment', '--key', 'k', '--name', 'n', '--evaluate-at', '2026-12-21'];

  test.each([
    [['register-experiment', '--name', 'n', '--evaluate-at', 'T', '--arm', 'key=a,role=champion']],
    [['register-experiment', '--key', 'k', '--evaluate-at', 'T', '--arm', 'key=a,role=champion']],
    [['register-experiment', '--key', 'k', '--name', 'n', '--arm', 'key=a,role=champion']],
    [registerBase],
    [[...registerBase, '--arm']],
    [[...registerBase, '--arm', 'key=a']],
    [[...registerBase, '--arm', 'key=a,role=leader']],
    [[...registerBase, '--arm', 'role=champion']],
    [[...registerBase, '--arm', 'key=a,role=champion,weight=5']],
    [[...registerBase, '--arm', 'key=a,role=champion,name=']],
    [[...registerBase, '--arm', 'key=a,role=champion,key=b']],
    [[...registerBase, '--arm', 'key=a,role=champion,template_id=t1,template_external_key=ext']],
    [[...registerBase, '--arm', 'key=a,role=champion', 'checkout', 'copy']],
    [[...registerBase, '--arm', 'key=a,role=champion', '--started_at', '2026-12-01']],
    [[...registerBase, '--arm', 'key=a,role=champion,']],
    [[...registerBase, '--arm', 'key=a,role=champion', '--kind', 'bakeoff']],
    [[...registerBase, '--arm', 'key=a,role=champion', '--primary-metric', 'speed']],
    [[...registerBase, '--arm', 'key=a,role=champion', '--hypothesis']],
  ])('register-experiment rejects %j with exit 1 before calling the command', async (argv) => {
    (runRegisterExperimentCommand as jest.Mock).mockClear();
    expect(await run(argv)).toBe(1);
    expect(runRegisterExperimentCommand).not.toHaveBeenCalled();
  });

  test.each([
    ['key=a,role=champion,template_id=t1,template_external_key=ext', 'give template_id or template_external_key, not both'],
    ['key=a,role=champion,', 'empty part (stray comma?)'],
    ['key=a,role=champion,name=', 'name needs a value'],
    ['key=a,role=champion,key=b', 'key is given more than once'],
    ['key=a,role=champion,weight=5', 'each part must be FIELD=VALUE'],
    ['', '--arm requires a value'],
  ])('register-experiment explains what is wrong with --arm %j', async (spec, message) => {
    (runRegisterExperimentCommand as jest.Mock).mockClear();
    const spy = jest.spyOn(logger, 'json');
    expect(await run([...registerBase, '--json', '--arm', spec])).toBe(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, error: 'INVALID_ARGS', message: expect.stringContaining(message) })
    );
    spy.mockRestore();
    expect(runRegisterExperimentCommand).not.toHaveBeenCalled();
  });

  test.each([
    [[...registerBase, '--arm', 'key=a,role=champion', '--started_at', '2026-12-01'], 'register-experiment has no --started_at flag'],
    [['update-experiment', 'exp_1', '--name', 'x', '--evaluate_at', '2026-12-30'], 'update-experiment has no --evaluate_at flag'],
  ])('%j names the unknown flag', async (argv, message) => {
    (runRegisterExperimentCommand as jest.Mock).mockClear();
    (runUpdateExperimentCommand as jest.Mock).mockClear();
    const spy = jest.spyOn(logger, 'json');
    expect(await run([...argv, '--json'])).toBe(1);
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, error: 'INVALID_ARGS', message: expect.stringContaining(message) })
    );
    spy.mockRestore();
    expect(runRegisterExperimentCommand).not.toHaveBeenCalled();
    expect(runUpdateExperimentCommand).not.toHaveBeenCalled();
  });

  test.each([
    [[...registerBase, '--arm', 'key=a,role=champion', '--arm', 'key=b,role=challenger', '--arm']],
    [[...registerBase, '--arm', '--arm', 'key=a,role=champion', '--arm', 'key=b,role=challenger']],
  ])('register-experiment reports a bare --arm in %j as missing its value', async (argv) => {
    (runRegisterExperimentCommand as jest.Mock).mockClear();
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => {});
    try {
      expect(await run(argv)).toBe(1);
      const text = infoSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(text).toContain('--arm requires a value (key=K,role=champion|challenger[,...])');
      expect(text).toContain('[INVALID_ARGS]');
    } finally {
      infoSpy.mockRestore();
    }
    expect(runRegisterExperimentCommand).not.toHaveBeenCalled();
  });

  test('update-experiment sends only the changes given', async () => {
    await run([
      'update-experiment', 'exp_1',
      '--name', 'Renamed',
      '--hypothesis', 'New idea',
      '--primary-metric', 'cost',
      '--evaluate-at', '2027-01-01T00:00:00Z',
      '--status', 'concluded',
      '--client-id', 'c1',
    ]);
    expect(runUpdateExperimentCommand).toHaveBeenCalledWith({
      id: 'exp_1',
      changes: {
        name: 'Renamed',
        hypothesis: 'New idea',
        primary_metric: 'cost',
        evaluate_at: '2027-01-01T00:00:00Z',
        status: 'concluded',
      },
      clientId: 'c1',
    });
  });

  test.each([
    [['update-experiment', 'exp_1']],
    [['update-experiment', 'exp_1', '--status', 'running']],
    [['update-experiment', 'exp_1', '--primary-metric', 'speed']],
    [['update-experiment', 'exp_1', '--name']],
    [['update-experiment', 'exp_1', '--name', 'x', '--evaluate_at', '2026-12-30']],
  ])('update-experiment rejects %j with exit 1 before calling the command', async (argv) => {
    (runUpdateExperimentCommand as jest.Mock).mockClear();
    expect(await run(argv)).toBe(1);
    expect(runUpdateExperimentCommand).not.toHaveBeenCalled();
  });

  test('search-help-articles with no args lists everything (no query sent)', async () => {
    const code = await run(['search-help-articles']);
    expect(code).toBe(0);
    expect(runSearchHelpArticlesCommand).toHaveBeenCalledWith({});
  });

  test('search-help-articles takes positional text as the query', async () => {
    await run(['search-help-articles', 'prompt', 'caching']);
    expect(runSearchHelpArticlesCommand).toHaveBeenCalledWith({ query: 'prompt caching' });
  });

  test('search-help-articles rejects --query combined with positional text', async () => {
    const code = await run(['search-help-articles', '--query', 'a', 'b']);
    expect(code).not.toBe(0);
    expect(runSearchHelpArticlesCommand).not.toHaveBeenCalled();
  });

  test('search-help-articles rejects a --query with no value (e.g. a leading-dash query)', async () => {
    const code = await run(['search-help-articles', '--query', '-openai']);
    expect(code).not.toBe(0);
    expect(runSearchHelpArticlesCommand).not.toHaveBeenCalled();
  });

  test('search-help-articles forwards --query, --category, paging, --base-url and --json', async () => {
    await run([
      'search-help-articles',
      '--query', 'anthropic',
      '--category', 'providers',
      '--page', '2',
      '--per-page', '10',
      '--base-url', 'http://127.0.0.1:3111',
      '--json',
    ]);
    expect(runSearchHelpArticlesCommand).toHaveBeenCalledWith({
      query: 'anthropic',
      category: 'providers',
      page: 2,
      perPage: 10,
      baseUrl: 'http://127.0.0.1:3111',
      json: true,
    });
  });

  test('search-help-articles treats a blank --query as omitted', async () => {
    await run(['search-help-articles', '--query', '  ']);
    expect(runSearchHelpArticlesCommand).toHaveBeenCalledWith({});
  });

  test('search-help-articles with --per-page over 100 returns exit 1', async () => {
    const code = await run(['search-help-articles', '--per-page', '101']);
    expect(code).toBe(1);
    expect(runSearchHelpArticlesCommand).not.toHaveBeenCalled();
  });

  test('search-help-articles with non-numeric --page returns exit 1', async () => {
    const code = await run(['search-help-articles', '--page', 'abc']);
    expect(code).toBe(1);
    expect(runSearchHelpArticlesCommand).not.toHaveBeenCalled();
  });

  test('get-help-article without <slug> returns exit 1', async () => {
    const code = await run(['get-help-article']);
    expect(code).toBe(1);
    expect(runGetHelpArticleCommand).not.toHaveBeenCalled();
  });

  test('get-help-article forwards the positional slug to the command', async () => {
    const code = await run(['get-help-article', 'what-is-feedback-match-rate', '--json']);
    expect(code).toBe(0);
    expect(runGetHelpArticleCommand).toHaveBeenCalledWith({ slug: 'what-is-feedback-match-rate', json: true });
  });

  test('list-help-categories forwards --client-id and --json', async () => {
    await run(['list-help-categories', '--client-id', 'acme', '--json']);
    expect(runListHelpCategoriesCommand).toHaveBeenCalledWith({ clientId: 'acme', json: true });
  });

  test('global --client-id with no value returns exit 1', async () => {
    const code = await run(['--client-id']);
    expect(code).toBe(1);
  });

  test('global --client-id= with empty value returns exit 1', async () => {
    const code = await run(['--client-id=', 'status']);
    expect(code).toBe(1);
  });

  test('global --client-id is merged and forwarded to the dispatched command', async () => {
    const code = await run(['--client-id', 'acme', 'search-optimizations']);
    expect(code).toBe(0);
    expect(runSearchOptimizationsCommand).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'acme' })
    );
  });

  test('global --client-id is forwarded to the claude passthrough', async () => {
    const code = await run(['--client-id', 'acme', 'claude', '--resume']);
    expect(code).toBe(0);
    expect(runClaudeCommand).toHaveBeenCalledWith({ args: ['--resume'], clientId: 'acme' });
  });

  test('global --client-id is forwarded to the monitor passthrough', async () => {
    const code = await run(['--client-id', 'acme', 'monitor', 'kimi', '--resume']);
    expect(code).toBe(0);
    expect(runMonitorCommand).toHaveBeenCalledWith({ command: 'kimi', args: ['--resume'], clientId: 'acme' });
  });

  test('monitor strips a leading -- before the wrapped command', async () => {
    const code = await run(['monitor', '--', 'kimi', '--resume']);
    expect(code).toBe(0);
    expect(runMonitorCommand).toHaveBeenCalledWith({ command: 'kimi', args: ['--resume'], clientId: undefined });
  });

  test('monitor with no command exits with USER_ERROR', async () => {
    const code = await run(['monitor']);
    expect(code).toBe(1);
    expect(runMonitorCommand).not.toHaveBeenCalled();
  });

  test('monitor with only -- and no command exits with USER_ERROR', async () => {
    const code = await run(['monitor', '--']);
    expect(code).toBe(1);
    expect(runMonitorCommand).not.toHaveBeenCalled();
  });

  test('warns when both global and per-command --client-id are supplied (per-command wins)', async () => {
    const code = await run(['--client-id', 'global', 'search-optimizations', '--client-id', 'per']);
    expect(code).toBe(0);
    expect(runSearchOptimizationsCommand).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'per' })
    );
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('ignored'));
  });

  test('suppresses duplicate --client-id warning in JSON mode to protect machine consumers', async () => {
    const code = await run(['--client-id', 'global', 'search-optimizations', '--client-id', 'per', '--json']);
    expect(code).toBe(0);
    expect(runSearchOptimizationsCommand).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'per' })
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('suppresses duplicate --client-id warning when both flags carry the same value', async () => {
    const code = await run(['--client-id', 'acme', 'search-optimizations', '--client-id', 'acme']);
    expect(code).toBe(0);
    expect(runSearchOptimizationsCommand).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'acme' })
    );
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('hidden __flush-pending command dispatches to the flush worker', async () => {
    const code = await run(['__flush-pending']);
    expect(code).toBe(0);
    expect(runFlushPending).toHaveBeenCalled();
  });

  test('failed-flush reminder offers retry and launches background flush on yes', async () => {
    await makePending();
    await markFlushFailed();
    (confirm as jest.Mock).mockResolvedValue(true);

    await run(['status']);

    expect(confirm).toHaveBeenCalled();
    expect(spawnBackgroundFlush).toHaveBeenCalled();
  });

  test('failed-flush reminder does not launch flush when the user declines', async () => {
    await makePending();
    await markFlushFailed();
    (confirm as jest.Mock).mockResolvedValue(false);

    await run(['status']);

    expect(confirm).toHaveBeenCalled();
    expect(spawnBackgroundFlush).not.toHaveBeenCalled();
  });

  test('no failed-flush reminder when there was no prior failure', async () => {
    await makePending(); // records exist, but no failed marker
    (confirm as jest.Mock).mockResolvedValue(true);

    await run(['status']);

    expect(confirm).not.toHaveBeenCalled();
    expect(spawnBackgroundFlush).not.toHaveBeenCalled();
  });

  test('failed-flush reminder is skipped in --json mode', async () => {
    await makePending();
    await markFlushFailed();
    (confirm as jest.Mock).mockResolvedValue(true);

    await run(['status', '--json']);

    expect(confirm).not.toHaveBeenCalled();
    expect(spawnBackgroundFlush).not.toHaveBeenCalled();
  });

  test('failed-flush reminder is skipped for --version', async () => {
    await makePending();
    await markFlushFailed();
    (confirm as jest.Mock).mockResolvedValue(true);

    await run(['--version']);

    expect(confirm).not.toHaveBeenCalled();
    expect(spawnBackgroundFlush).not.toHaveBeenCalled();
  });

  test('search-feedback dispatches with parsed flags', async () => {
    const code = await run([
      'search-feedback',
      '--sentiment', 'positive',
      '--matched',
      '--sort-by', 'created_at',
      '--page', '2',
      '--per-page', '10',
      '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runSearchFeedbackCommand).toHaveBeenCalledWith({
      sentiment: 'positive',
      matched: true,
      sortBy: 'created_at',
      page: 2,
      perPage: 10,
      clientId: 'acme',
    });
  });

  test('search-feedback rejects an invalid --sentiment value', async () => {
    const code = await run(['search-feedback', '--sentiment', 'bogus']);
    expect(code).toBe(1);
    expect(runSearchFeedbackCommand).not.toHaveBeenCalled();
  });

  test('search-feedback rejects --matched combined with --unmatched', async () => {
    const code = await run(['search-feedback', '--matched', '--unmatched']);
    expect(code).toBe(1);
    expect(runSearchFeedbackCommand).not.toHaveBeenCalled();
  });

  test('search-feedback rejects an out-of-range --per-page', async () => {
    const code = await run(['search-feedback', '--per-page', '101']);
    expect(code).toBe(1);
    expect(runSearchFeedbackCommand).not.toHaveBeenCalled();
  });

  test('get-feedback requires a positional <feedback-id>', async () => {
    const code = await run(['get-feedback']);
    expect(code).toBe(1);
    expect(runGetFeedbackCommand).not.toHaveBeenCalled();
  });

  test('get-feedback dispatches with the id and flags', async () => {
    const code = await run(['get-feedback', 'fb-123', '--json', '--client-id', 'acme']);
    expect(code).toBe(0);
    expect(runGetFeedbackCommand).toHaveBeenCalledWith({ id: 'fb-123', json: true, clientId: 'acme' });
  });

  test('link-feedback requires an <optimization-id>', async () => {
    const code = await run(['link-feedback']);
    expect(code).toBe(1);
    expect(runLinkFeedbackCommand).not.toHaveBeenCalled();
  });

  test('link-feedback dispatches with ids, --file=- and --note', async () => {
    const code = await run(['link-feedback', 'opt-1', 'fb-1', 'fb-2', '--file=-', '--note', 'why', '--json', '--client-id', 'acme']);
    expect(code).toBe(0);
    expect(runLinkFeedbackCommand).toHaveBeenCalledWith({
      optimizationId: 'opt-1', feedbackIds: ['fb-1', 'fb-2'], file: '-', note: 'why', json: true, clientId: 'acme',
    });
  });

  test('link-feedback rejects a bare --file with no path', async () => {
    const code = await run(['link-feedback', 'opt-1', '--file']);
    expect(code).toBe(1);
    expect(runLinkFeedbackCommand).not.toHaveBeenCalled();
  });

  test('search-referenced-files dispatches with parsed flags', async () => {
    const code = await run([
      'search-referenced-files',
      '--file-path-contains', 'routes',
      '--created-at-gteq', '2026-01-01T00:00:00Z',
      '--created-at-lteq', '2026-09-01T00:00:00Z',
      '--page', '2',
      '--per-page', '10',
      '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runSearchReferencedFilesCommand).toHaveBeenCalledWith({
      filePathContains: 'routes',
      createdAtGteq: '2026-01-01T00:00:00Z',
      createdAtLteq: '2026-09-01T00:00:00Z',
      page: 2,
      perPage: 10,
      clientId: 'acme',
    });
  });

  test('search-referenced-files with non-numeric --page returns exit 1', async () => {
    const code = await run(['search-referenced-files', '--page', 'abc']);
    expect(code).toBe(1);
    expect(runSearchReferencedFilesCommand).not.toHaveBeenCalled();
  });

  test('search-referenced-files rejects an out-of-range --per-page', async () => {
    const code = await run(['search-referenced-files', '--per-page', '101']);
    expect(code).toBe(1);
    expect(runSearchReferencedFilesCommand).not.toHaveBeenCalled();
  });

  test('list-referenced-file-sessions requires --file-path', async () => {
    const code = await run(['list-referenced-file-sessions']);
    expect(code).toBe(1);
    expect(runListReferencedFileSessionsCommand).not.toHaveBeenCalled();
  });

  test('list-referenced-file-sessions dispatches with the file path and flags', async () => {
    const code = await run([
      'list-referenced-file-sessions',
      '--file-path', 'config/routes.rb',
      '--page', '2',
      '--per-page', '10',
      '--json', '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runListReferencedFileSessionsCommand).toHaveBeenCalledWith({
      filePath: 'config/routes.rb',
      page: 2,
      perPage: 10,
      json: true,
      clientId: 'acme',
    });
  });

  test('list-referenced-file-sessions rejects an out-of-range --per-page', async () => {
    const code = await run(['list-referenced-file-sessions', '--file-path', 'x.rb', '--per-page', '101']);
    expect(code).toBe(1);
    expect(runListReferencedFileSessionsCommand).not.toHaveBeenCalled();
  });

  test('upload-client-file requires a positional <file-path>', async () => {
    const code = await run(['upload-client-file']);
    expect(code).toBe(1);
    expect(runUploadClientFileCommand).not.toHaveBeenCalled();
  });

  test('upload-client-file rejects an invalid --file-type value', async () => {
    const code = await run(['upload-client-file', 'report.pdf', '--file-type', 'bogus']);
    expect(code).toBe(1);
    expect(runUploadClientFileCommand).not.toHaveBeenCalled();
  });

  test('upload-client-file dispatches with the file path and flags', async () => {
    const code = await run([
      'upload-client-file', 'report.pdf',
      '--name', 'My Report',
      '--file-type', 'report',
      '--description', 'desc',
      '--json', '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runUploadClientFileCommand).toHaveBeenCalledWith({
      filePath: 'report.pdf',
      name: 'My Report',
      fileType: 'report',
      description: 'desc',
      json: true,
      clientId: 'acme',
    });
  });

  test('list-client-files rejects an invalid --status value', async () => {
    const code = await run(['list-client-files', '--status', 'failure']);
    expect(code).toBe(1);
    expect(runListClientFilesCommand).not.toHaveBeenCalled();
  });

  test('list-client-files rejects an invalid --file-type value', async () => {
    const code = await run(['list-client-files', '--file-type', 'bogus']);
    expect(code).toBe(1);
    expect(runListClientFilesCommand).not.toHaveBeenCalled();
  });

  test('list-client-files rejects a non-numeric --page and an out-of-range --per-page', async () => {
    expect(await run(['list-client-files', '--page', 'abc'])).toBe(1);
    expect(await run(['list-client-files', '--per-page', '101'])).toBe(1);
    expect(runListClientFilesCommand).not.toHaveBeenCalled();
  });

  test('list-client-files dispatches with its filter flags', async () => {
    const code = await run([
      'list-client-files', '--status', 'draft', '--file-type', 'report',
      '--page', '2', '--per-page', '10', '--json', '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runListClientFilesCommand).toHaveBeenCalledWith({
      status: 'draft', fileType: 'report', page: 2, perPage: 10, json: true, clientId: 'acme',
    });
  });

  test('download-client-file requires a positional <file-id>', async () => {
    const code = await run(['download-client-file']);
    expect(code).toBe(1);
    expect(runDownloadClientFileCommand).not.toHaveBeenCalled();
  });

  test('download-client-file dispatches with the id, --output and --force', async () => {
    const code = await run(['download-client-file', 'abc123', '--output', '/tmp/x.bin', '--force', '--json', '--client-id', 'acme']);
    expect(code).toBe(0);
    expect(runDownloadClientFileCommand).toHaveBeenCalledWith({
      id: 'abc123', output: '/tmp/x.bin', force: true, json: true, clientId: 'acme',
    });
  });

  test.each([[['--output']], [['--output', '']]])('download-client-file rejects a missing --output value %j', async (...[flagArgs]) => {
    (runDownloadClientFileCommand as jest.Mock).mockClear();
    const code = await run(['download-client-file', 'abc123', ...flagArgs]);
    expect(code).toBe(1);
    expect(runDownloadClientFileCommand).not.toHaveBeenCalled();
  });

  test('update-client-file requires a positional <file-id>', async () => {
    const code = await run(['update-client-file', '--status', 'draft']);
    expect(code).toBe(1);
    expect(runUpdateClientFileCommand).not.toHaveBeenCalled();
  });

  test('update-client-file requires --status', async () => {
    const code = await run(['update-client-file', 'abc123']);
    expect(code).toBe(1);
    expect(runUpdateClientFileCommand).not.toHaveBeenCalled();
  });

  test('update-client-file rejects an invalid --status value', async () => {
    const code = await run(['update-client-file', 'abc123', '--status', 'deleted']);
    expect(code).toBe(1);
    expect(runUpdateClientFileCommand).not.toHaveBeenCalled();
  });

  test('update-client-file dispatches with the id and status', async () => {
    const code = await run(['update-client-file', 'abc123', '--status', 'archived', '--json', '--client-id', 'acme']);
    expect(code).toBe(0);
    expect(runUpdateClientFileCommand).toHaveBeenCalledWith({
      id: 'abc123', status: 'archived', json: true, clientId: 'acme',
    });
  });

  test('map-claude-projects dispatches with flags', async () => {
    const code = await run([
      'map-claude-projects',
      '--root', '/tmp/x',
      '--output', '/tmp/report.md',
      '--force',
      '--dry-run',
      '--json',
      '--client-id', 'acme',
    ]);
    expect(code).toBe(0);
    expect(runMapClaudeProjectsCommand).toHaveBeenCalledWith({
      root: '/tmp/x',
      output: '/tmp/report.md',
      force: true,
      dryRun: true,
      json: true,
      clientId: 'acme',
    });
  });

  test('capture-turn dispatches with its flags', async () => {
    const code = await run([
      'capture-turn',
      '--agent', 'claude',
      '--skill', 'qa-login',
      '--api-key', 'pk_test_123',
      '--base-url', 'http://127.0.0.1:9',
      '--anonymous',
    ]);
    expect(code).toBe(0);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith({
      agent: 'claude',
      skill: 'qa-login',
      apiKey: 'pk_test_123',
      baseUrl: 'http://127.0.0.1:9',
      anonymous: true,
    });
  });

  test('capture-turn accepts --agent cursor', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    expect(await run(['capture-turn', '--agent', 'cursor', '--skill', 'qa-login'])).toBe(0);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith(expect.objectContaining({ agent: 'cursor', skill: 'qa-login' }));
  });

  test('capture-turn ignores --client-id and treats an empty --base-url as unset', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    await run(['--client-id', 'acme', 'capture-turn', '--agent', 'claude', '--base-url=']);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude' });
  });

  describe('first-run skills note', () => {
    let stderr: jest.SpyInstance;
    beforeEach(() => {
      delete process.env.COOLHAND_NO_NOTICE;
      delete process.env.CI;
      stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    });
    afterEach(() => {
      stderr.mockRestore();
      process.env.COOLHAND_NO_NOTICE = '1';
    });

    const noticeWritten = () => stderr.mock.calls.some(([chunk]) => String(chunk).includes('USAGE NOTE FOR AGENTS'));

    test('capture-turn stays silent and leaves no marker', async () => {
      await run(['capture-turn', '--agent', 'claude']);
      expect(noticeWritten()).toBe(false);
      await expect(fs.access(path.join(home.dir, '.skill-notice-shown'))).rejects.toThrow();
    });

    test('an interactive command prints it once', async () => {
      await run(['search-templates']);
      expect(noticeWritten()).toBe(true);
    });
  });

  test.each([['--anonymous', true], ['--anonymous=true', true], ['--anonymous=1', true], ['--anonymous=weird', true]])(
    'capture-turn treats %s as anonymous',
    async (flag) => {
      (runCaptureTurnCommand as jest.Mock).mockClear();
      await run(['capture-turn', '--agent', 'claude', flag as string]);
      expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude', anonymous: true });
    }
  );

  test.each(['--anonymous=false', '--anonymous=0', '--anonymous=no'])('capture-turn treats %s as not anonymous', async (flag) => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    await run(['capture-turn', '--agent', 'claude', flag]);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude' });
  });

  test('capture-turn --no-declare turns off the workload declaration', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    await run(['capture-turn', '--agent', 'claude', '--skill', 'qa-login', '--no-declare']);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude', skill: 'qa-login', declare: false });
  });

  test('capture-turn keeps the last --skill when the flag is repeated', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    await run(['capture-turn', '--agent', 'claude', '--skill', 'first', '--skill', 'second']);
    expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude', skill: 'second' });
  });

  test('capture-turn with a bad --agent stays silent and exits 0 when run by an agent (no TTY)', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const originalTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      expect(await run(['capture-turn'])).toBe(0);
      expect(await run(['capture-turn', '--agent', 'vim'])).toBe(0);
      expect(info).not.toHaveBeenCalled();
      expect(runCaptureTurnCommand).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalTty, configurable: true });
      info.mockRestore();
    }
  });

  test('capture-turn keeps running silently on =value for a boolean flag (unattended commands are not strict)', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const originalTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    try {
      expect(await run(['capture-turn', '--agent', 'claude', '--no-declare=1', '--json=true'])).toBe(0);
      expect(info).not.toHaveBeenCalled();
      expect(runCaptureTurnCommand).toHaveBeenCalledWith({ agent: 'claude' });
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalTty, configurable: true });
      info.mockRestore();
    }
  });

  test('capture-turn with COOLHAND_CAPTURE_DISABLED does nothing at all, even on bad flags', async () => {
    const originalTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    process.env.COOLHAND_CAPTURE_DISABLED = '1';
    try {
      expect(await run(['capture-turn', '--agent', 'vim'])).toBe(0);
      const { existsSync } = await import('fs');
      expect(existsSync(`${home.dir}/capture-turns/hook.log`)).toBe(false);
    } finally {
      delete process.env.COOLHAND_CAPTURE_DISABLED;
      Object.defineProperty(process.stdin, 'isTTY', { value: originalTty, configurable: true });
    }
  });

  test('capture-turn with a bad --agent reports the error to a human at a terminal', async () => {
    (runCaptureTurnCommand as jest.Mock).mockClear();
    const originalTty = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    try {
      expect(await run(['capture-turn', '--agent', 'vim'])).not.toBe(0);
      expect(runCaptureTurnCommand).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalTty, configurable: true });
    }
  });

});

describe('peelClientId', () => {
  test('strips --client-id VALUE before a positional command', () => {
    expect(peelClientId(['--client-id', 'acme', 'list-workloads'])).toEqual({
      clientId: 'acme',
      rest: ['list-workloads'],
    });
  });

  test('strips --client-id=VALUE before a positional command', () => {
    expect(peelClientId(['--client-id=acme', 'list-workloads'])).toEqual({
      clientId: 'acme',
      rest: ['list-workloads'],
    });
  });

  test('leaves argv unchanged when no --client-id is present', () => {
    expect(peelClientId(['list-workloads', '--json'])).toEqual({
      clientId: undefined,
      rest: ['list-workloads', '--json'],
    });
  });

  test('stops peeling at the first positional (command name)', () => {
    expect(peelClientId(['list-workloads', '--client-id', 'acme'])).toEqual({
      clientId: undefined,
      rest: ['list-workloads', '--client-id', 'acme'],
    });
  });

  test('preserves other leading flags', () => {
    expect(peelClientId(['--json', '--client-id', 'acme', 'status'])).toEqual({
      clientId: 'acme',
      rest: ['--json', 'status'],
    });
  });

  test('throws INVALID_ARGS when --client-id appears with no following value', () => {
    expect(() => peelClientId(['--client-id'])).toThrow(CliError);
    expect(() => peelClientId(['--client-id'])).toThrow('--client-id requires a value');
  });

  test('throws INVALID_ARGS when --client-id= has an empty value', () => {
    expect(() => peelClientId(['--client-id='])).toThrow(CliError);
    expect(() => peelClientId(['--client-id='])).toThrow('non-empty');
  });

  test('throws INVALID_ARGS when --client-id value looks like a flag', () => {
    expect(() => peelClientId(['--client-id', '--json', 'status'])).toThrow(CliError);
    expect(() => peelClientId(['--client-id', '--json', 'status'])).toThrow('--json');
  });

  test('throws INVALID_ARGS when --client-id=VALUE uses a flag-like value', () => {
    expect(() => peelClientId(['--client-id=--json', 'status'])).toThrow(CliError);
    expect(() => peelClientId(['--client-id=--json', 'status'])).toThrow('--json');
  });

  test('throws INVALID_ARGS when --client-id appears twice before the command', () => {
    expect(() => peelClientId(['--client-id', 'foo', '--client-id', 'bar', 'status'])).toThrow(CliError);
    expect(() => peelClientId(['--client-id', 'foo', '--client-id', 'bar', 'status'])).toThrow('more than once');
  });

  test('stops at -- and passes everything from -- onward to rest unchanged', () => {
    expect(peelClientId(['--', 'list-workloads'])).toEqual({
      clientId: undefined,
      rest: ['--', 'list-workloads'],
    });
  });

  test('stops at -- even when --client-id appears after it (not peeled)', () => {
    expect(peelClientId(['--', '--client-id', 'acme', 'list-workloads'])).toEqual({
      clientId: undefined,
      rest: ['--', '--client-id', 'acme', 'list-workloads'],
    });
  });

  test('passes -- and trailing args to rest when -- follows --client-id', () => {
    expect(peelClientId(['--client-id', 'acme', '--'])).toEqual({
      clientId: 'acme',
      rest: ['--'],
    });
  });
});
