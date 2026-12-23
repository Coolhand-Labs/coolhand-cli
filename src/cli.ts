import type {
  ApprenticeComparisonCategory,
  ExperimentArmRole,
  ExperimentOrigin,
  ExperimentPrimaryMetric,
  RegisterExperimentArm,
  RegisterExperimentParams,
  UpdateExperimentParams,
} from 'coolhand-node';
import { CliError, ExitCode } from './errors.js';
import { logger, redact } from './logger.js';
import { PACKAGE_VERSION } from './version.js';
import { run as runLogin } from './commands/login.js';
import { run as runLogout } from './commands/logout.js';
import { run as runStatus } from './commands/status.js';
import { run as runWhoami } from './commands/whoami.js';
import { run as runClients } from './commands/clients.js';
import { run as runSearchOptimizations } from './commands/search-optimizations.js';
import { run as runGetOptimization } from './commands/get-optimization.js';
import { run as runCloseOptimization } from './commands/close-optimization.js';
import { run as runTriageOptimizations } from './commands/triage-optimizations.js';
import { run as runClaimOptimization } from './commands/claim-optimization.js';
import { run as runCompleteOptimization } from './commands/complete-optimization.js';
import { REASON_CODES, STALE_ASSIGNMENT_HELP } from './commands/optimization-handoff.js';
import { REPO_AUTO_FLAG_HELP, REPO_FLAG_HELP, type RepoOptions } from './commands/optimization-repo.js';
import { run as runUpdate } from './commands/update.js';
import { run as runAutoUpdate, maybeAutoUpdate } from './auto-update/index.js';
import { run as runUpdateOptimization } from './commands/update-optimization.js';
import { run as runPaperclipHeartbeat } from './commands/paperclip-heartbeat.js';
import { run as runPaperclipInstall } from './commands/paperclip-install.js';
import { run as runWildcard } from './commands/wildcard.js';
import { run as runCaptureTurn } from './commands/capture-turn.js';
import { INBOX_REFRESH_AFTER_MS, runInboxCommand, runInboxRefreshCommand } from './commands/inbox.js';
import { isCaptureDisabled } from './hooks/disabled.js';
import { logHookEvent } from './hooks/hook-log.js';
import { HOOK_AGENTS, type HookAgent } from './hooks/types.js';
import { run as runClaude } from './commands/claude.js';
import { run as runMonitor } from './commands/monitor.js';
import { run as runAnalyzeClaudeSessions } from './commands/analyze-claude-sessions.js';
import { run as runMapClaudeProjects } from './commands/map-claude-projects.js';
import { run as runUploadClientFile } from './commands/upload-client-file.js';
import { run as runListClientFiles } from './commands/list-client-files.js';
import { run as runDownloadClientFile } from './commands/download-client-file.js';
import { run as runUpdateClientFile } from './commands/update-client-file.js';
import { run as runSyncSkills } from './commands/sync-skills.js';
import { run as runListWorkloads } from './commands/list-workloads.js';
import { run as runGetWorkload } from './commands/get-workload.js';
import { run as runUpdateWorkload } from './commands/update-workload.js';
import { maybeShowFirstRunNotice } from './notices.js';
import { run as runFetchLog } from './commands/fetch-log.js';
import { run as runSearchLogs } from './commands/search-logs.js';
import { run as runSearchTemplates } from './commands/search-templates.js';
import { run as runSearchWorkloads } from './commands/search-workloads.js';
import { run as runGetRealizedSavings } from './commands/get-realized-savings.js';
import { run as runGetTemplate } from './commands/get-template.js';
import { run as runListStepTemplates } from './commands/list-step-templates.js';
import { run as runGetStepTemplate } from './commands/get-step-template.js';
import { run as runListExperiments } from './commands/list-experiments.js';
import { run as runGetApprenticeComparison } from './commands/get-apprentice-comparison.js';
import { run as runGetExperiment, runByKey as runGetExperimentByKey } from './commands/get-experiment.js';
import { run as runRegisterExperiment } from './commands/register-experiment.js';
import { run as runUpdateExperiment } from './commands/update-experiment.js';
import { run as runFlushPending, spawnBackgroundFlush } from './commands/flush-pending.js';
import { run as runSearchFeedback } from './commands/search-feedback.js';
import { run as runGetFeedback } from './commands/get-feedback.js';
import { run as runSearchHelpArticles } from './commands/search-help-articles.js';
import { run as runGetHelpArticle } from './commands/get-help-article.js';
import { run as runListHelpCategories } from './commands/list-help-categories.js';
import { run as runLinkFeedback } from './commands/link-feedback.js';
import { run as runSearchReferencedFiles } from './commands/search-referenced-files.js';
import { run as runListReferencedFileSessions } from './commands/list-referenced-file-sessions.js';
import { countPending, flushFailed } from './pending-store.js';
import { confirm } from './prompt.js';
import type {
  ClientsOptions,
  LoginOptions,
  LogoutOptions,
  StatusOptions,
  UpdateOptions,
  WhoamiOptions,
  SearchOptimizationsOptions,
  GetOptimizationOptions,
  CloseOptimizationOptions,
  TriageOptimizationsOptions,
  ClaimOptimizationOptions,
  CompleteOptimizationOptions,
  UpdateOptimizationOptions,
  PaperclipHeartbeatOptions,
  PaperclipInstallOptions,
  ComplaintBoxOptions,
  CaptureTurnOptions,
  AnalyzeClaudeSessionsOptions,
  MapClaudeProjectsOptions,
  UploadClientFileOptions,
  ClientFileStatusOption,
  ListClientFilesOptions,
  DownloadClientFileOptions,
  UpdateClientFileOptions,
  SyncSkillsOptions,
  ListWorkloadsOptions,
  GetWorkloadOptions,
  UpdateWorkloadOptions,
  SearchFeedbackOptions,
  GetFeedbackOptions,
  LinkFeedbackOptions,
  FetchLogOptions,
  SearchLogsOptions,
  SearchTemplatesOptions,
  SearchWorkloadsOptions,
  GetRealizedSavingsOptions,
  GetTemplateOptions,
  ListStepTemplatesOptions,
  GetStepTemplateOptions,
  ListExperimentsOptions,
  GetApprenticeComparisonOptions,
  GetExperimentOptions,
  GetExperimentByKeyOptions,
  RegisterExperimentOptions,
  UpdateExperimentOptions,
  SearchReferencedFilesOptions,
  ListReferencedFileSessionsOptions,
  HelpCenterReadOptions,
  SearchHelpArticlesOptions,
  GetHelpArticleOptions,
} from './types.js';

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean | string[]>;
}

interface CommandMeta {
  name: string;
  aliases?: readonly string[];
  oneLiner: string;
  usage: string;
  options: Array<{ flag: string; description: string }>;
  notes?: string;
}

const BOOLEAN_FLAGS = new Set(['all', 'help', 'h', 'json', 'version', 'v', 'dry-run', 'include-archived', 'include-system', 'include-templates', 'full', 'matched', 'unmatched', 'include-thinking', 'include-turn-metrics', 'unmatched-only', 'include-prompts', 'include-total', 'include-metrics', 'no-metrics', 'include-deprecated', 'force', 'check', 'anonymous', 'no-declare', 'webhook', 'uninstall', 'allow-untested-version', 'repo-auto', 'adopt', 'bind-key-to-lead', 'no-evidence']);

/**
 * Boolean flags that accept `--flag=value` on purpose. `capture-turn --anonymous=false` is how a
 * hook config turns anonymity off, so the value is kept and read by `captureTurnOptions`.
 */
const BOOLEAN_FLAGS_WITH_VALUE = new Set(['anonymous']);

/** Flags whose repeated occurrences accumulate into an array instead of overwriting. */
const REPEATABLE_FLAGS = new Set(['project', 'exclude-project', 'skill', 'exclude-skill', 'source', 'arm']);

/**
 * Repeatable flags whose command rejects an occurrence without a value. Once given bare, the flag
 * stays `true` so neither an earlier nor a later value can hide the missing one.
 */
const STICKY_BARE_FLAGS = new Set(['arm']);

const EXPERIMENT_GUIDE_HELP =
  'The last evaluation prints as a statistical guide: the window of traffic it scored, then each metric (primary first) with one row per arm: n, value, delta vs the champion, z, confidence, p_winner (probability best), conversions for rate metrics or mean and stddev for average ones, and note (why a difference was not tested). n is the requests (or feedback votes, or correctness evals) scored. Rates are fractions from 0 to 1; cost (US dollars) and latency (milliseconds) are averages per successful request. Lower is better for cost, latency and failures and higher for correctness_pass_rate, feedback and correctness_score, as the heading of each metric says; confidence is how sure the server is that the difference is real, in either direction, so read it with delta. "-" is null and an empty cell is a field the server did not send. Before the first evaluation it says "Not evaluated yet." ("Not evaluated." once cancelled). Fields the CLI does not know yet are still shown (an unknown arm or revision field as JSON at the end of its line); --json prints the server body unchanged as "result".';

const COMMANDS: CommandMeta[] = [
  {
    name: 'login',
    oneLiner: 'Open a browser to retrieve and store an API token',
    usage: 'coolhand login [options]',
    options: [
      { flag: '--base-url URL', description: 'Coolhand server (default: https://coolhandlabs.com)' },
      { flag: '--scope private', description: 'Request a private key alongside the public key' },
      { flag: '--write-env PATH', description: 'Idempotently set COOLHAND_API_KEY (and COOLHAND_PRIVATE_KEY if --scope private) in PATH' },
      { flag: '--client-id ID', description: 'Hint to the server about which client to select' },
      { flag: '--timeout-ms MS', description: 'How long to wait for the browser callback (default: 300000, i.e. 5 minutes)' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'logout',
    oneLiner: 'Remove a stored client',
    usage: 'coolhand logout [options]',
    options: [
      { flag: '--client-id ID', description: 'Remove a specific client' },
      { flag: '--all', description: 'Remove every stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'status',
    oneLiner: 'Check whether a token is configured',
    usage: 'coolhand status [options]',
    options: [
      { flag: '--client-id ID', description: 'Show status for a specific client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'update',
    oneLiner: 'Upgrade to the newest stable release that is at least 48 hours old',
    usage: 'coolhand update [options]',
    options: [
      { flag: '--check', description: 'Report the available version without installing it' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'whoami',
    oneLiner: 'Show the currently configured client',
    usage: 'coolhand whoami [options]',
    options: [
      { flag: '--client-id ID', description: 'Show a specific client instead of the default' },
    ],
  },
  {
    name: 'clients',
    oneLiner: 'List or switch the default client',
    usage: 'coolhand clients [use <id>] [options]',
    options: [
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'search-optimizations',
    oneLiner: 'List and filter optimizations',
    usage: 'coolhand search-optimizations [options]',
    options: [
      { flag: '--status VALUE', description: 'Filter by status' },
      { flag: '--type VALUE', description: 'Filter by type' },
      { flag: '--category VALUE', description: 'Filter by category' },
      { flag: '--query VALUE', description: 'Search query string' },
      { flag: '--from DATE', description: 'Start of date range' },
      { flag: '--to DATE', description: 'End of date range' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 20, max: 50)' },
      { flag: '--template-id ID', description: 'Filter to a specific template' },
      { flag: '--workload-id ID', description: 'Filter to a specific workload' },
      { flag: '--days-back N', description: 'Only show optimizations from the last N days' },
      { flag: '--sort-by VALUE', description: 'Sort order: impact_desc | complexity_asc | created_at_desc' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-optimization',
    oneLiner: 'Get a single optimization by ID',
    usage: 'coolhand get-optimization <id> [--full] [options]',
    options: [
      { flag: '--full', description: 'Include the internal orchestrator_messages transcript (large; contains raw thoughtSignature blobs), on both text and --json output' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: `Shows the assignment and, for a proposed optimization, agent_instructions (a brief for a coding agent). ${STALE_ASSIGNMENT_HELP}`,
  },
  {
    name: 'triage-optimizations',
    oneLiner: 'List optimizations to work on next, with who is assigned and which assignments are stale',
    usage: 'coolhand triage-optimizations [--repo REMOTE | --repo-auto] [--limit N] [options]',
    options: [
      { flag: '--repo REMOTE', description: 'Your git remote URL (SSH or HTTPS), sent to the server for repository matching; also lists optimizations not yet matched to any repo' },
      { flag: '--repo-auto', description: REPO_AUTO_FLAG_HELP },
      { flag: '--limit N', description: 'How many to list (default: 10, max: 50)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: STALE_ASSIGNMENT_HELP,
  },
  {
    name: 'claim-optimization',
    oneLiner: 'Assign an optimization to yourself (never conflicts; claiming again refreshes it)',
    usage: 'coolhand claim-optimization <id> [--work-item-url URL] [--repo REMOTE | --repo-auto] [options]',
    options: [
      { flag: '--repo REMOTE', description: `Your git remote URL (SSH or HTTPS). ${REPO_FLAG_HELP}` },
      { flag: '--repo-auto', description: REPO_AUTO_FLAG_HELP },
      { flag: '--work-item-url URL', description: 'http(s) URL of the issue or pull request tracking the work' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: `Assignment is only a hint, not a lock: the optimization stays proposed and you take over from any previous assignee. ${STALE_ASSIGNMENT_HELP}`,
  },
  {
    name: 'complete-optimization',
    oneLiner: 'Report that you implemented an optimization',
    usage: 'coolhand complete-optimization <id> --note TEXT [--pr-url URL] [--repo REMOTE | --repo-auto] [options]',
    options: [
      { flag: '--repo REMOTE', description: `Your git remote URL (SSH or HTTPS). ${REPO_FLAG_HELP}` },
      { flag: '--repo-auto', description: REPO_AUTO_FLAG_HELP },
      { flag: '--note TEXT', description: 'What was changed and where (required, max 5,000 characters)' },
      { flag: '--pr-url URL', description: 'http(s) URL of the pull request with the change' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'close-optimization',
    oneLiner: 'Dismiss an optimization with a reason code (or reject it for one repo)',
    usage: 'coolhand close-optimization <id> --reason-code CODE [note] [--repo REMOTE | --repo-auto] [options]',
    options: [
      { flag: '--reason-code CODE', description: `Why it is dismissed (required): ${REASON_CODES.join(', ')}` },
      { flag: '--repo REMOTE', description: `Your git remote URL (SSH or HTTPS). ${REPO_FLAG_HELP}. With --reason-code not_relevant it rejects the optimization for this repo only` },
      { flag: '--repo-auto', description: `${REPO_AUTO_FLAG_HELP}. With --reason-code not_relevant it rejects the optimization for this repo only` },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: 'The optional positional note explains the dismissal (quote it if it contains spaces). With --repo or --repo-auto, --reason-code not_relevant only rejects the optimization for that repo: it stays proposed for your other repositories and the output says "Rejected for <repo>" (--json adds rejected_for_repo). Every other case dismisses it for the whole client; to close a rejected one client-wide, run close-optimization without --repo/--repo-auto, or with another reason code.',
  },
  {
    name: 'update-optimization',
    oneLiner: 'Update an existing optimization',
    usage: 'coolhand update-optimization <id> [options]',
    options: [
      { flag: '--title VALUE', description: 'New title' },
      { flag: '--analysis VALUE', description: 'New analysis text' },
      { flag: '--plan VALUE', description: 'New optimization plan' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'paperclip',
    oneLiner: 'Connect Coolhand to a Paperclip company (paperclip install, paperclip heartbeat)',
    usage: 'coolhand paperclip install --lead-agent AGENT [--bind-key-to-lead] [options]\n  coolhand paperclip install --uninstall [--company ID|NAME] [options]\n  coolhand paperclip heartbeat [--dry-run] [options]',
    options: [
      { flag: 'install', description: 'Create or update the Coolhand agent, secret, skills and daily routine (safe to re-run)' },
      { flag: 'heartbeat', description: 'What the Coolhand agent runs on each routine fire: sync optimizations into Paperclip issues and reconcile them back. Runs inside a Paperclip agent run; --dry-run, --allow-untested-version, --client-id and --json apply' },
      { flag: '--lead-agent AGENT', description: 'Agent (id or name) that implements optimizations; it gets the imported skills (required to install)' },
      { flag: '--paperclip-url URL', description: 'Paperclip server (default: http://127.0.0.1:3100). A board key goes in COOLHAND_PAPERCLIP_BOARD_KEY unless the server is local_trusted' },
      { flag: '--company ID|NAME', description: 'Paperclip company (optional when there is only one)' },
      { flag: '--project ID|NAME', description: 'Project for the routine and its issues (default: create "Coolhand optimizations")' },
      { flag: '--daily-cap N', description: 'Most implementation issues the heartbeat opens per day, saved for it (default: 3)' },
      { flag: '--webhook', description: 'Also add a webhook trigger; its URL and secret are shown once' },
      { flag: '--bind-key-to-lead', description: 'Also give the lead agent the Coolhand private key as COOLHAND_PRIVATE_KEY (off by default: the lead can then read everything for this client)' },
      { flag: '--skill NAME', description: 'Skill to import from Coolhand-Labs/skills (repeatable; default: coolhand-triage)' },
      { flag: '--uninstall', description: 'Remove the agent, routine and secret (and the lead agent\'s key binding); issues are left alone (a terminated agent may remain)' },
      { flag: '--adopt', description: 'Take over the one existing routine and secret with the Coolhand names that were not created by this command (the secret value is replaced); they are then marked as managed' },
      { flag: '--dry-run', description: 'Print the planned changes and API calls without changing anything' },
      { flag: '--allow-untested-version', description: 'Continue on a Paperclip version this CLI was not tested with' },
      { flag: '--client-id ID', description: 'Use a specific stored client (its private key is stored in Paperclip)' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'wildcard',
    aliases: ['complaint-box', 'report-blocker'],
    oneLiner: 'Agent complaint box: report a missing capability or a task that would take too long, and stop',
    usage: 'coolhand wildcard --complaint "<what is blocking you>" --agent-name <name> [options]',
    options: [
      {
        flag: '--complaint TEXT',
        description: 'What capability is missing, or why the task would take too long (required)',
      },
      { flag: '--agent-name NAME', description: 'Identifier for the calling agent (or set COOLHAND_AGENT_NAME)' },
      { flag: '--no-evidence', description: "Don't attach the session's recent turns to the report as evidence" },
      { flag: '--thinking TEXT', description: 'Deprecated: not needed, evidence is attached automatically. Still accepted' },
      { flag: '--log-id N', description: 'Optional LLM request log id this blocker relates to' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'capture-turn',
    oneLiner: 'Agent hook: send the turn that just finished, with the conversation so far, to Coolhand',
    usage: 'coolhand capture-turn --agent claude|copilot|cursor [--skill NAME|PATTERN] [options]   (reads the hook JSON on stdin)',
    options: [
      { flag: '--agent claude|copilot|cursor', description: 'Which agent is calling the hook (required)' },
      { flag: '--skill NAME', description: "Skill that enabled the hook; sent as metadata (required for --agent copilot, which sends only chats that invoked it; a plain name only for cursor). A trailing * is a pattern, for a hook that runs in every session: '*' captures any skill, 'acme-*' any skill named acme-…. Join alternatives with | ('qa-*|other-skill'); each is a prefix pattern or an exact name. Quote the value: an unquoted * is expanded by the shell and an unquoted | starts a pipeline" },
      { flag: '--api-key KEY', description: 'Public API key only, never a private key (or set COOLHAND_API_KEY). No login needed' },
      { flag: '--base-url URL', description: 'Coolhand base URL (default: https://coolhandlabs.com)' },
      { flag: '--skill-version V', description: "The skill's version; sent as metadata.skill_version" },
      { flag: '--no-declare', description: "Don't declare a workload for the skill (by default the skill, or the one a --skill pattern matched, gets one workload)" },
      { flag: '--anonymous', description: 'Anonymous machine id instead of the git email or COOLHAND_CAPTURE_USER; also omits the working directory' },
    ],
  },
  {
    name: 'inbox',
    oneLiner: 'Session-start hook: one line on the optimizations that apply to this repository, read from a local cache',
    usage: 'coolhand inbox [--repo REMOTE | --repo-auto] [--hook-output claude|plain|json] [options]',
    options: [
      { flag: '--repo REMOTE', description: 'The repository git remote (SSH or HTTPS). Only the normalized host/owner/name is cached and sent' },
      { flag: '--repo-auto', description: "Use the current directory's 'git remote get-url origin' (the default)" },
      { flag: '--hook-output claude|plain|json', description: "claude: the SessionStart hook JSON that adds the line as context; plain: the line (default); json: the counts and the line" },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
    ],
    notes: `Never waits on the network: it prints from the cache and refreshes it in a background process when it is older than ${INBOX_REFRESH_AFTER_MS / 60_000} minutes. Prints nothing, and exits 0, when no optimization applies to this repository and none is waiting to be matched to a repo, or on any failure (no key, offline, not a git repository); failures are logged to ~/.coolhand/capture-turns/hook.log. Needs a private key.`,
  },
  {
    name: 'search-feedback',
    oneLiner: 'Search and filter feedback records (requires a private key)',
    usage: 'coolhand search-feedback [options]',
    options: [
      { flag: '--sentiment positive|negative|neutral', description: 'Filter by sentiment' },
      { flag: '--search TEXT', description: 'Filter by explanation substring' },
      { flag: '--creator-id ID', description: 'Filter by creator_unique_id' },
      { flag: '--workload-id ID', description: 'Filter by workload ID' },
      { flag: '--matched', description: 'Only feedback linked to an LLM request log' },
      { flag: '--unmatched', description: 'Only feedback not linked to an LLM request log' },
      { flag: '--since DATE', description: 'Only feedback created at or after DATE' },
      { flag: '--sort-by created_at|updated_at', description: 'Sort field (default: created_at)' },
      { flag: '--sort-dir asc|desc', description: 'Sort direction (default: desc)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'link-feedback',
    oneLiner: 'Link feedback records to an optimization in bulk (requires a private key)',
    usage: 'coolhand link-feedback <optimization-id> [feedback-id...] [--file PATH|--file=-] [--note TEXT] [options]',
    options: [
      { flag: '--file PATH', description: 'Read feedback ids from a file (whitespace/comma separated); use --file=- for stdin' },
      { flag: '--note TEXT', description: 'Note attached to every link created' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-feedback',
    oneLiner: 'Get a single feedback record by ID (requires a private key)',
    usage: 'coolhand get-feedback <feedback-id> [options]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'analyze-claude-sessions',
    oneLiner: 'Submit historical Claude Code sessions to Coolhand for pattern and cost analysis',
    usage: 'coolhand analyze-claude-sessions [options]',
    options: [
      { flag: '--dry-run', description: 'Scan and report what would be submitted, without sending' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
      { flag: '--since WHEN', description: 'Only sessions modified at or after WHEN (YYYY-MM-DD, ISO datetime, or 12h/7d/2w)' },
      { flag: '--until WHEN', description: 'Only sessions modified at or before WHEN (same formats; a date means its whole day)' },
      { flag: '--projects-dir PATH', description: 'Scan PATH instead of ~/.claude/projects' },
      { flag: '--project NAME', description: 'Only sessions from matching project folders (repeatable, comma-separable)' },
      { flag: '--exclude-project NAME', description: 'Skip sessions from matching project folders (repeatable, comma-separable)' },
    ],
  },
  {
    name: 'map-claude-projects',
    oneLiner: 'Upload a file-tree map (names + metadata, no file contents) of every folder named "claude" found under the home directory',
    usage: 'coolhand map-claude-projects [options]',
    options: [
      { flag: '--root PATH', description: 'Search PATH instead of the home directory' },
      { flag: '--output PATH', description: 'Also write the generated markdown report to PATH, for local inspection' },
      { flag: '--force', description: 'Skip the confirmation prompt when --output already exists' },
      { flag: '--dry-run', description: 'Build the map and report its size without uploading' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'upload-client-file',
    oneLiner: 'Upload a local file to Coolhand as a client file',
    usage: 'coolhand upload-client-file <file-path> [options]',
    options: [
      { flag: '--name NAME', description: 'Display name for the client file (defaults to the filename)' },
      { flag: '--file-type TYPE', description: 'One of: slide_deck, report, document (defaults to document)' },
      { flag: '--description TEXT', description: 'Optional description' },
      { flag: '--dry-run', description: 'Validate and size the file without uploading' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'list-client-files',
    oneLiner: "List the client's uploaded files, newest first (requires a client admin's private key)",
    usage: 'coolhand list-client-files [options]',
    options: [
      { flag: '--status VALUE', description: 'Filter by status: draft, published, or archived' },
      { flag: '--file-type TYPE', description: 'Filter by type: slide_deck, report, or document' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'download-client-file',
    oneLiner: "Download a client file's contents to disk (requires a client admin's private key)",
    usage: 'coolhand download-client-file <file-id> [options]',
    options: [
      { flag: '--output PATH', description: 'Where to write the file; a directory keeps the server-provided filename (default: that filename in the current directory). Required when the server-provided filename starts with "."' },
      { flag: '--force', description: 'Overwrite the destination if it already exists (a symlink is replaced, never followed)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'update-client-file',
    oneLiner: "Change a client file's status (requires a client admin's private key)",
    usage: 'coolhand update-client-file <file-id> --status <draft|published|archived> [options]',
    options: [
      { flag: '--status VALUE', description: 'New status: draft, published, or archived (required)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'sync-skills',
    oneLiner: 'Upload locally-built Claude skills (SKILL.md files) to Coolhand as client files',
    usage: 'coolhand sync-skills [options]',
    options: [
      { flag: '--root PATH', description: 'Search only PATH (recursively) instead of the 3 default roots' },
      { flag: '--source NAME', description: 'Restrict the default scan to: authored, installed, claude-code (repeatable, comma-separable)' },
      { flag: '--skill NAME', description: 'Only upload skills whose name matches (repeatable, comma-separable)' },
      { flag: '--exclude-skill NAME', description: 'Skip skills whose name matches (repeatable, comma-separable)' },
      { flag: '--force', description: 'Re-upload every matched skill, ignoring the unchanged-content skip (different meaning than map-claude-projects\' --force)' },
      { flag: '--dry-run', description: 'Scan and report what would be uploaded, without sending or updating local state' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'claude',
    oneLiner: 'Run the Claude CLI through the Coolhand proxy (captures LLM calls)',
    usage: 'coolhand [--client-id ID] claude [claude args...]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client (must come before `claude`, not after)' },
      { flag: '[claude args...]', description: 'Everything after `claude` is passed straight to the Claude CLI' },
    ],
  },
  {
    name: 'monitor',
    oneLiner: 'Run an arbitrary CLI through the Coolhand proxy (captures LLM calls)',
    usage: 'coolhand [--client-id ID] monitor [--] <command> [args...]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client (must come before `monitor`, not after)' },
      { flag: '<command> [args...]', description: 'The CLI to run and its arguments, e.g. `kimi --resume`' },
    ],
  },
  {
    name: 'list-workloads',
    oneLiner: 'List workloads with optional name search and pagination (requires a private key)',
    usage: 'coolhand list-workloads [options]',
    options: [
      { flag: '--search TEXT', description: 'Filter by name substring (case-insensitive)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--include-archived', description: 'Include archived workloads' },
      { flag: '--include-system', description: 'Include system workloads (Unmatched, etc.)' },
      { flag: '--include-templates', description: 'Include templates (with routing patterns) for each workload' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-workload',
    oneLiner: 'Get a single workload by ID (requires a private key)',
    usage: 'coolhand get-workload --id <id> [options]',
    options: [
      { flag: '--id ID', description: 'Workload ID (required)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'update-workload',
    oneLiner: 'Update an existing workload',
    usage: 'coolhand update-workload --id <id> [options]',
    options: [
      { flag: '--id ID', description: 'Workload ID (required)' },
      { flag: '--name VALUE', description: 'New name (not allowed for system workloads)' },
      { flag: '--description VALUE', description: 'New description' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'fetch-log',
    oneLiner: 'Fetch the input/output content of a single LLM request log',
    usage: 'coolhand fetch-log <log-id> [options]',
    options: [
      { flag: '--section VALUE', description: 'Which part of each content field to return: full (default), beginning, or end' },
      { flag: '--max-chars N', description: 'Maximum characters to return per content field' },
      { flag: '--search-query TEXT', description: 'Search within the log content instead of returning raw content (cannot combine with --section/--max-chars)' },
      { flag: '--include-thinking', description: 'Include thinking/reasoning response content' },
      { flag: '--include-turn-metrics', description: 'Include the per-turn breakdown (turn_metrics) of a captured agent session' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'search-logs',
    oneLiner: 'Search LLM request logs with flexible filters',
    usage: 'coolhand search-logs [options]',
    options: [
      { flag: '--template-id ID', description: 'Filter by template hashid' },
      { flag: '--workload-id ID', description: 'Filter by workload hashid (matches all templates in that workload)' },
      { flag: '--system-prompt-contains TEXT', description: 'Case-insensitive substring to match in the system prompt' },
      { flag: '--user-prompt-contains TEXT', description: 'Case-insensitive substring to match in the user prompt' },
      { flag: '--model VALUE', description: "Filter by model name (e.g. 'gpt-4o', 'claude-3-5-sonnet')" },
      { flag: '--source-api VALUE', description: "Filter by source API (e.g. 'openai', 'anthropic', 'vertex')" },
      { flag: '--source-api-result VALUE', description: 'Filter by result status: success, failed, operational, unmatched' },
      { flag: '--unmatched-only', description: 'Only return logs with no assigned template' },
      { flag: '--source-application VALUE', description: 'Filter by exact source_application' },
      { flag: '--project-path PATH', description: 'Filter by exact metadata.project_path' },
      { flag: '--experiment-key KEY', description: 'Only logs tagged into this experiment (metadata.coolhand_declared.experiment_key)' },
      { flag: '--experiment-arm ARM', description: 'Only logs tagged into this experiment arm (metadata.coolhand_declared.arm); without --experiment-key, that arm in every experiment' },
      { flag: '--days-back N', description: 'Limit to logs created in the last N days (unrestricted if omitted; ignored with --since/--until)' },
      { flag: '--since TS', description: 'Only logs created at or after this ISO8601 timestamp (replaces --days-back)' },
      { flag: '--until TS', description: 'Only logs created before this ISO8601 timestamp (exclusive; must be after --since)' },
      { flag: '--min-cost USD', description: 'Only logs whose cost is at least this many USD (unpriced logs are excluded; 0 is valid)' },
      { flag: '--order VALUE', description: "Order by cost instead of --sort: 'cost_desc' (highest cost first)" },
      { flag: '--include-prompts', description: 'Include system_prompt and user_prompt in results (may be large)' },
      { flag: '--include-total', description: 'Ask the backend to compute the exact total_count/total_pages instead of the cheaper lower-bound estimate (costs a COUNT(*) server-side; off by default)' },
      { flag: '--sort VALUE', description: "Sort expression, e.g. 'created_at desc' (default: newest first)" },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'search-templates',
    oneLiner: 'List and search LLM request templates (requires a private key)',
    usage: 'coolhand search-templates [options]',
    options: [
      { flag: '--search TEXT', description: 'Case-insensitive substring to match in the template name' },
      { flag: '--workload-id ID', description: 'Filter to a single workload, by workload hashid' },
      { flag: '--status VALUE', description: 'Filter by status: draft, published, or failure' },
      { flag: '--include-deprecated', description: 'Include deprecated templates (hidden by default)' },
      { flag: '--include-system', description: "Include the 'Unmatched' and 'Ignored API Calls' system buckets (hidden by default) — inspect 'Unmatched' when logs are misrouting" },
      { flag: '--include-metrics', description: 'Add a cost and performance metrics object to each template' },
      { flag: '--days-back N', description: 'Metrics window: rolling N days ending now (server default 28, max 365; ignored with --since)' },
      { flag: '--since TS', description: 'Metrics window start, ISO8601 (inclusive; overrides --days-back)' },
      { flag: '--until TS', description: 'Metrics window end, ISO8601 (exclusive; defaults to now)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'search-workloads',
    oneLiner: 'List and search workloads, optionally with cost and performance metrics (requires a private key)',
    usage: 'coolhand search-workloads [options]',
    options: [
      { flag: '--search TEXT', description: 'Case-insensitive substring to match in the workload name' },
      { flag: '--include-archived', description: 'Include archived workloads (hidden by default)' },
      { flag: '--include-system', description: "Include system workloads such as 'Unmatched' (hidden by default)" },
      { flag: '--include-templates', description: "Add each workload's active templates and their routing patterns" },
      { flag: '--include-metrics', description: 'Add a cost and performance metrics object to each workload' },
      { flag: '--days-back N', description: 'Metrics window: rolling N days ending now (server default 28, max 365; ignored with --since)' },
      { flag: '--since TS', description: 'Metrics window start, ISO8601 (inclusive; overrides --days-back)' },
      { flag: '--until TS', description: 'Metrics window end, ISO8601 (exclusive; defaults to now)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-realized-savings',
    oneLiner: 'Show the savings realized by switching templates or models, with a per-workload breakdown (requires a private key)',
    usage: 'coolhand get-realized-savings [options]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-template',
    oneLiner: 'Get a single LLM request template by ID, including its prompt patterns and metrics (requires a private key)',
    usage: 'coolhand get-template <template-id> [options]',
    options: [
      { flag: '--no-metrics', description: 'Omit the metrics object (included by default)' },
      { flag: '--days-back N', description: 'Metrics window: rolling N days ending now (server default 28, max 365; ignored with --since)' },
      { flag: '--since TS', description: 'Metrics window start, ISO8601 (inclusive; overrides --days-back)' },
      { flag: '--until TS', description: 'Metrics window end, ISO8601 (exclusive; defaults to now)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'list-step-templates',
    oneLiner: 'List the skills and recurring steps detected in captured agent sessions (requires a private key)',
    usage: 'coolhand list-step-templates [options]',
    options: [
      { flag: '--search TEXT', description: 'Case-insensitive substring to match in the step template name' },
      { flag: '--step-type VALUE', description: 'Filter by type: prompt_step or tool_step' },
      { flag: '--include-metrics', description: 'Add a metrics object to each row (caps the page size at 25)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-step-template',
    oneLiner: 'Get a single step template by its integer ID, including metrics (requires a private key)',
    usage: 'coolhand get-step-template <step-template-id> [options]',
    options: [
      { flag: '--no-metrics', description: 'Omit the metrics object (included by default)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'list-experiments',
    oneLiner: "List the client's A/B tests (experiments), newest first (requires a private key)",
    usage: 'coolhand list-experiments [options]',
    options: [
      { flag: '--status VALUE', description: 'Filter by status: running, concluded or cancelled' },
      { flag: '--origin VALUE', description: 'Filter by origin: detected, bakeoff, api, admin or squishling' },
      { flag: '--kind VALUE', description: 'Filter by kind: model, temperature, provider, mixed, prompt, custom or bakeoff' },
      { flag: '--workload-id ID', description: 'Filter to a single workload, by workload hashid' },
      { flag: '--search TEXT', description: 'Case-insensitive substring to match in the experiment key or name' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-apprentice-comparison',
    oneLiner: "Compare a Squishling apprentice with its Ruby champion, judged by what people did with the champion's answers (requires a private key)",
    usage: 'coolhand get-apprentice-comparison [options]',
    options: [
      { flag: '--workload-id ID', description: 'Only calls of one workload, by workload hashid' },
      { flag: '--since TS', description: 'Start of the window, ISO8601 (default: 30 days before --until)' },
      { flag: '--until TS', description: 'End of the window, ISO8601 (default: now; at most 180 days after --since)' },
      {
        flag: '--category VALUE',
        description:
          'Only list examples with this outcome: both_right, apprentice_right, champion_right, both_wrong, weak_negative, unresolved_disagreement or agreement_unlabelled',
      },
      { flag: '--answer-key KEY', description: 'The answer field to compare (default: the first field ending in _id)' },
      { flag: '--page N', description: 'Page of examples (default: 1)' },
      { flag: '--per N', description: 'Examples per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-experiment',
    oneLiner: 'Get one experiment by ID, with its arms and statistical guide (requires a private key)',
    usage: 'coolhand get-experiment <experiment-id> [options]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: EXPERIMENT_GUIDE_HELP,
  },
  {
    name: 'get-experiment-by-key',
    oneLiner: 'Get one experiment by the key it was registered with (requires a private key)',
    usage: 'coolhand get-experiment-by-key <key> [options]',
    options: [
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: EXPERIMENT_GUIDE_HELP,
  },
  {
    name: 'register-experiment',
    oneLiner: 'Register an A/B test for Coolhand to score nightly (requires a private key)',
    usage: 'coolhand register-experiment --key KEY --name NAME --evaluate-at TS --arm SPEC --arm SPEC [options]',
    options: [
      { flag: '--key KEY', description: 'Your key for the experiment, unique within the client (required)' },
      { flag: '--name NAME', description: 'Display name (required)' },
      { flag: '--evaluate-at TS', description: 'When the test concludes, ISO8601 (required)' },
      { flag: '--arm SPEC', description: 'Repeat 2-10 times, exactly one champion: key=K,role=champion|challenger[,name=N][,template_id=ID|,template_external_key=K]' },
      { flag: '--hypothesis TEXT', description: 'What the test is meant to show (max 2000 characters)' },
      { flag: '--kind VALUE', description: 'model, temperature, provider, mixed, prompt or custom (default: custom)' },
      { flag: '--primary-metric VALUE', description: 'correctness_pass_rate (default), feedback, failures, correctness_score, cost or latency' },
      { flag: '--started-at TS', description: 'When traffic starts counting, ISO8601 (default: now)' },
      { flag: '--workload-id ID', description: 'Workload hashid' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: EXPERIMENT_GUIDE_HELP,
  },
  {
    name: 'update-experiment',
    oneLiner: 'Change an experiment, or end it with --status concluded|cancelled (requires a private key)',
    usage: 'coolhand update-experiment <experiment-id> [options]',
    options: [
      { flag: '--name NAME', description: 'New display name' },
      { flag: '--hypothesis TEXT', description: 'New hypothesis (max 2000 characters)' },
      { flag: '--primary-metric VALUE', description: 'New primary metric (running tests only; re-scores it)' },
      { flag: '--evaluate-at TS', description: 'New conclusion time, ISO8601 (running tests only; re-scores it)' },
      { flag: '--status VALUE', description: "End the test: concluded (scores it one last time) or cancelled. A test that hasn't started can only be cancelled. An ended test cannot be reopened" },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
    notes: `${EXPERIMENT_GUIDE_HELP} Re-scoring runs in the background, so the guide printed right after a change is still the previous evaluation (see "Last evaluated"); after a --primary-metric change, the verdict and recommended arm were still chosen on the old primary metric (every metric is scored either way).`,
  },
  {
    name: 'search-referenced-files',
    oneLiner: "List a client's referenced files, aggregated and ranked by reference count",
    usage: 'coolhand search-referenced-files [options]',
    options: [
      { flag: '--file-path-contains TEXT', description: 'Case-insensitive substring to match in the file path' },
      { flag: '--created-at-gteq DATE', description: 'Lower bound (inclusive) on created_at, ISO-8601' },
      { flag: '--created-at-lteq DATE', description: 'Upper bound (inclusive) on created_at, ISO-8601' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },  {
    name: 'list-referenced-file-sessions',
    oneLiner: 'List the raw, un-aggregated sessions that referenced one exact file path',
    usage: 'coolhand list-referenced-file-sessions --file-path PATH [options]',
    options: [
      { flag: '--file-path PATH', description: 'Exact file_path to look up (required)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--client-id ID', description: 'Use a specific stored client' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'search-help-articles',
    oneLiner: 'Search or list Coolhand help center articles (no login needed)',
    usage: 'coolhand search-help-articles [query] [options]',
    options: [
      { flag: '--query TEXT', description: 'Relevance search: quoted phrases, -exclusions and "or" work (or pass it as positional text). Omit to list every article' },
      { flag: '--category SLUG', description: 'Only articles in one section (see list-help-categories)' },
      { flag: '--page N', description: 'Page number (default: 1)' },
      { flag: '--per-page N', description: 'Results per page (default: 25, max: 100)' },
      { flag: '--base-url URL', description: 'Read from another Coolhand server; the stored key is only sent to the server you logged in to' },
      { flag: '--client-id ID', description: 'Use a specific stored client (optional — reads work anonymously)' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'get-help-article',
    oneLiner: 'Read one help center article by slug, with its full markdown body (no login needed)',
    usage: 'coolhand get-help-article <slug> [options]',
    options: [
      { flag: '--base-url URL', description: 'Read from another Coolhand server; the stored key is only sent to the server you logged in to' },
      { flag: '--client-id ID', description: 'Use a specific stored client (optional — reads work anonymously)' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'list-help-categories',
    oneLiner: 'List help center sections and their allowed tags (no login needed)',
    usage: 'coolhand list-help-categories [options]',
    options: [
      { flag: '--base-url URL', description: 'Read from another Coolhand server; the stored key is only sent to the server you logged in to' },
      { flag: '--client-id ID', description: 'Use a specific stored client (optional — reads work anonymously)' },
      { flag: '--json', description: 'Emit JSON output instead of human-readable text' },
    ],
  },
  {
    name: 'help',
    oneLiner: 'Show this message or per-command help',
    usage: 'coolhand help [command]',
    options: [],
  },
];

function findCommand(name: string): CommandMeta | undefined {
  return COMMANDS.find((c) => c.name === name || c.aliases?.includes(name));
}

function buildSummaryHelp(): string {
  const rows = COMMANDS.flatMap((c) => [c, ...(c.aliases ?? []).map((a) => ({ ...c, name: a }))]);
  const nameWidth = Math.max(...rows.map((r) => r.name.length)) + 2;
  const commandLines = rows.map((r) => `  ${r.name.padEnd(nameWidth)}${r.oneLiner}`).join('\n');
  return `coolhand-cli — authenticate with Coolhand from your terminal

Usage:
  coolhand [--client-id ID] <command> [options]

Commands:
${commandLines}

Global options:
  --version, -v          Print version and exit
  --help, -h             Show command help
  --client-id ID         Use a specific stored client for this command
                         (also settable via COOLHAND_CLIENT_ID env var)

Run "coolhand help <command>" for per-command details.
`;
}

function buildCommandHelp(meta: CommandMeta): string {
  const flagWidth = Math.max(...meta.options.map((o) => o.flag.length), 0) + 2;
  const optLines =
    meta.options.length > 0
      ? '\nOptions:\n' + meta.options.map((o) => `  ${o.flag.padEnd(flagWidth)}${o.description}`).join('\n') + '\n'
      : '';
  return `coolhand ${meta.name} — ${meta.oneLiner}

Usage:
  ${meta.usage}
${optLines}${meta.notes ? `\n${meta.notes}\n` : ''}`;
}

/**
 * Strips a leading `--client-id VALUE` or `--client-id=VALUE` from argv,
 * stopping at the first positional arg (the command name). Used to support
 * `coolhand --client-id acme claude ...` where the `claude` passthrough would
 * otherwise bypass parseArgs and never see the flag.
 */
export function peelClientId(argv: string[]): { clientId: string | undefined; rest: string[] } {
  const rest: string[] = [];
  let clientId: string | undefined;
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (!arg.startsWith('-')) {
      // First positional (command name) — stop peeling, keep the rest as-is.
      rest.push(...argv.slice(i));
      break;
    }
    if (arg === '--') {
      // End-of-flags marker: everything from here on is positional and must not be
      // peeled, even if it looks like --client-id. Push the remaining args as-is.
      rest.push(...argv.slice(i));
      break;
    }
    if (arg === '--client-id') {
      if (i + 1 >= argv.length) {
        throw new CliError('INVALID_ARGS', '--client-id requires a value');
      }
      const next = argv[i + 1];
      if (next === '--') {
        throw new CliError(
          'INVALID_ARGS',
          `--client-id requires a value — '${next}' is an end-of-options marker, not a client ID. Try: coolhand --client-id <ID> -- ...`
        );
      }
      if (next.startsWith('-')) {
        throw new CliError('INVALID_ARGS', `--client-id requires a value but got "${next}"`);
      }
      // Note: `next` could be a command name (e.g. `coolhand --client-id list-workloads`
      // where the user forgot the value). We cannot reliably distinguish that case from a
      // valid client-id that happens to look like a command name, so we accept it and let
      // the downstream CLIENT_NOT_FOUND error give the user feedback.
      if (clientId !== undefined) {
        throw new CliError('INVALID_ARGS', `--client-id specified more than once before the command`);
      }
      clientId = next;
      i += 2;
    } else if (arg.startsWith('--client-id=')) {
      const val = arg.slice('--client-id='.length);
      if (!val) {
        throw new CliError('INVALID_ARGS', '--client-id requires a non-empty value');
      }
      if (val.startsWith('-')) {
        throw new CliError('INVALID_ARGS', `--client-id requires a value but got "${val}"`);
      }
      if (clientId !== undefined) {
        throw new CliError('INVALID_ARGS', `--client-id specified more than once before the command`);
      }
      clientId = val;
      i += 1;
    } else {
      // Any other leading flag (e.g. --json, --version) is passed through to the command
      // parser. IMPORTANT: this branch assumes all other leading flags are boolean (no value
      // argument). If a future value-taking global flag is added here, this loop must be
      // updated to consume its value token too, or the value will be misidentified as the
      // command name and silently dropped.
      rest.push(arg);
      i += 1;
    }
  }
  return { clientId, rest };
}

export interface ParseArgsOptions {
  /**
   * Keep `--flag=value` on a boolean flag as a string instead of rejecting it. Only for the
   * commands that run unattended and must stay silent whatever the flags (see `run`).
   */
  allowBooleanValues?: boolean;
}

export function parseArgs(argv: string[], options: ParseArgsOptions = {}): ParsedArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  const positional: string[] = [];

  const setValueFlag = (name: string, value: string): void => {
    const prev = flags[name];
    if (STICKY_BARE_FLAGS.has(name) && prev === true) {
      return;
    }
    if (REPEATABLE_FLAGS.has(name) && typeof prev === 'string') {
      flags[name] = [prev, value];
    } else if (REPEATABLE_FLAGS.has(name) && Array.isArray(prev)) {
      flags[name] = [...prev, value];
    } else {
      flags[name] = value;
    }
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq >= 0) {
        const name = arg.slice(2, eq);
        // A boolean flag is only ever tested with `=== true`, so a stored string would be dropped
        // without a word: `--dry-run=true` would run the real action. Refuse it instead.
        if (BOOLEAN_FLAGS.has(name) && !BOOLEAN_FLAGS_WITH_VALUE.has(name) && !options.allowBooleanValues) {
          throw new CliError('INVALID_ARGS', `--${name} takes no value (got "${arg}"). Pass --${name} on its own to turn it on, or leave it out.`);
        }
        setValueFlag(name, arg.slice(eq + 1));
        i += 1;
      } else {
        const name = arg.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(name) && next !== undefined && !next.startsWith('-')) {
          setValueFlag(name, next);
          i += 2;
        } else {
          flags[name] = true;
          i += 1;
        }
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      flags[arg.slice(1)] = true;
      i += 1;
    } else {
      positional.push(arg);
      i += 1;
    }
  }

  const command = positional.shift() ?? '';
  return { command, positional, flags };
}

function loginOptions(parsed: ParsedArgs): LoginOptions {
  const opts: LoginOptions = {};
  if (typeof parsed.flags['base-url'] === 'string') {
    opts.baseUrl = parsed.flags['base-url'];
  }
  if ('write-env' in parsed.flags) {
    const v = parsed.flags['write-env'];
    if (typeof v !== 'string' || v.length === 0) {
      throw new CliError('INVALID_ARGS', '--write-env requires a path argument');
    }
    opts.writeEnv = v;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  if (typeof parsed.flags['timeout-ms'] === 'string') {
    const n = Number(parsed.flags['timeout-ms']);
    if (Number.isFinite(n) && n > 0) {
      opts.timeoutMs = n;
    }
  }
  if (parsed.flags.scope !== undefined) {
    if (parsed.flags.scope === 'private') {
      opts.scope = 'private';
    } else if (typeof parsed.flags.scope === 'string') {
      logger.warn(`Ignoring unknown --scope value "${parsed.flags.scope}" (only "private" is supported).`);
    }
  }
  return opts;
}

function logoutOptions(parsed: ParsedArgs): LogoutOptions {
  const opts: LogoutOptions = {};
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.all === true) {
    opts.all = true;
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function updateOptions(parsed: ParsedArgs): UpdateOptions {
  const opts: UpdateOptions = {};
  if (parsed.flags.check === true) {
    opts.check = true;
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function statusOptions(parsed: ParsedArgs): StatusOptions {
  const opts: StatusOptions = {};
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function whoamiOptions(parsed: ParsedArgs): WhoamiOptions {
  const opts: WhoamiOptions = {};
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  return opts;
}

function clientsOptions(parsed: ParsedArgs): ClientsOptions {
  const opts: ClientsOptions = {};
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const INSTALL_FLAGS = new Set(['paperclip-url', 'company', 'project', 'lead-agent', 'daily-cap', 'skill', 'webhook', 'bind-key-to-lead', 'uninstall', 'adopt', 'dry-run', 'allow-untested-version', 'client-id', 'json', 'help', 'h']);

function paperclipInstallOptions(parsed: ParsedArgs): PaperclipInstallOptions {
  // A mistyped flag (`--dryrun`) must not fall through to a real install.
  const unknown = Object.keys(parsed.flags).filter((flag) => !INSTALL_FLAGS.has(flag));
  if (unknown.length > 0) {
    throw new CliError('INVALID_ARGS', `paperclip install does not take ${unknown.map((f) => `--${f}`).join(', ')}. Run \`coolhand help paperclip\` for the flags it accepts.`);
  }
  const opts: PaperclipInstallOptions = {};
  const strings: Array<[string, 'paperclipUrl' | 'company' | 'project' | 'leadAgent' | 'clientId']> = [
    ['paperclip-url', 'paperclipUrl'],
    ['company', 'company'],
    ['project', 'project'],
    ['lead-agent', 'leadAgent'],
    ['client-id', 'clientId'],
  ];
  for (const [flag, key] of strings) {
    const value = parsed.flags[flag];
    if (value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      throw new CliError('INVALID_ARGS', `--${flag} can only be given once`);
    }
    if (typeof value !== 'string' || value === '') {
      throw new CliError('INVALID_ARGS', `--${flag} requires a value`);
    }
    opts[key] = value;
  }
  const dailyCap = positiveIntFlag(parsed, 'daily-cap');
  if (dailyCap !== undefined) {
    opts.dailyCap = dailyCap;
  }
  const skills = stringListFlag(parsed.flags.skill);
  if (skills) {
    const bad = skills.find((name) => !/^[a-z0-9][a-z0-9-]*$/i.test(name));
    if (bad !== undefined) {
      throw new CliError('INVALID_ARGS', `--skill "${bad}" is not a skill name in Coolhand-Labs/skills (letters, digits and dashes only).`);
    }
    opts.skills = skills;
  }
  for (const [flag, key] of [
    ['webhook', 'webhook'],
    ['bind-key-to-lead', 'bindKeyToLead'],
    ['uninstall', 'uninstall'],
    ['adopt', 'adopt'],
    ['dry-run', 'dryRun'],
    ['allow-untested-version', 'allowUntestedVersion'],
    ['json', 'json'],
  ] as const) {
    if (parsed.flags[flag] === true) {
      opts[key] = true;
    }
  }
  if (opts.uninstall) {
    const installOnly = [['--lead-agent', opts.leadAgent], ['--client-id', opts.clientId], ['--project', opts.project], ['--daily-cap', opts.dailyCap], ['--skill', opts.skills], ['--webhook', opts.webhook], ['--adopt', opts.adopt], ['--bind-key-to-lead', opts.bindKeyToLead]]
      .filter(([, value]) => value !== undefined)
      .map(([flag]) => flag);
    if (installOnly.length > 0) {
      throw new CliError('INVALID_ARGS', `${installOnly.join(', ')} ${installOnly.length > 1 ? 'have' : 'has'} no effect with --uninstall.`);
    }
  }
  return opts;
}

const HEARTBEAT_FLAGS = new Set(['client-id', 'json', 'dry-run', 'allow-untested-version', 'help', 'h']);

function paperclipHeartbeatOptions(parsed: ParsedArgs): PaperclipHeartbeatOptions {
  if (parsed.positional.length > 1) {
    throw new CliError('INVALID_ARGS', `paperclip heartbeat takes no arguments (got "${parsed.positional.slice(1).join(' ')}").`);
  }
  const unknown = Object.keys(parsed.flags).filter((flag) => !HEARTBEAT_FLAGS.has(flag));
  if (unknown.length > 0) {
    throw new CliError('INVALID_ARGS', `paperclip heartbeat does not take ${unknown.map((f) => `--${f}`).join(', ')}. It reads its settings from the install and from the Paperclip run environment.`);
  }
  const opts: PaperclipHeartbeatOptions = {};
  const clientId = parsed.flags['client-id'];
  if (clientId !== undefined) {
    if (typeof clientId !== 'string' || clientId === '') {
      throw new CliError('INVALID_ARGS', '--client-id requires a value (and can only be given once)');
    }
    opts.clientId = clientId;
  }
  for (const [flag, key] of [['json', 'json'], ['dry-run', 'dryRun'], ['allow-untested-version', 'allowUntestedVersion']] as const) {
    if (parsed.flags[flag] === true) {
      opts[key] = true;
    }
  }
  return opts;
}

function searchOptimizationsOptions(parsed: ParsedArgs): SearchOptimizationsOptions {
  const opts: SearchOptimizationsOptions = {};
  if (typeof parsed.flags.status === 'string') {
    opts.status = parsed.flags.status;
  }
  if (typeof parsed.flags.type === 'string') {
    opts.type = parsed.flags.type;
  }
  if (typeof parsed.flags.category === 'string') {
    opts.category = parsed.flags.category;
  }
  if (typeof parsed.flags.query === 'string') {
    opts.query = parsed.flags.query;
  }
  if (typeof parsed.flags.from === 'string') {
    opts.from = parsed.flags.from;
  }
  if (typeof parsed.flags.to === 'string') {
    opts.to = parsed.flags.to;
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 50) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 50');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['template-id'] === 'string') {
    opts.templateId = parsed.flags['template-id'];
  }
  if (typeof parsed.flags['workload-id'] === 'string') {
    opts.workloadId = parsed.flags['workload-id'];
  }
  if (typeof parsed.flags['days-back'] === 'string') {
    const n = parseInt(parsed.flags['days-back'], 10);
    if (!isNaN(n)) { opts.daysBack = n; }
  }
  if (typeof parsed.flags['sort-by'] === 'string') {
    opts.sortBy = parsed.flags['sort-by'];
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getOptimizationOptions(parsed: ParsedArgs): GetOptimizationOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'get-optimization requires an <id> argument');
  }
  const opts: GetOptimizationOptions = { id };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  if (parsed.flags.full === true) {
    opts.full = true;
  }
  return opts;
}

function closeOptimizationOptions(parsed: ParsedArgs): CloseOptimizationOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'close-optimization requires an <id> argument');
  }
  const reasonCode = parsed.flags['reason-code'];
  if (typeof reasonCode !== 'string' || reasonCode.length === 0) {
    throw new CliError(
      'INVALID_ARGS',
      `close-optimization requires --reason-code (one of: ${REASON_CODES.join(', ')})`
    );
  }
  const opts: CloseOptimizationOptions = { id, reasonCode };
  applyRepoFlags(parsed, opts);
  const reason = parsed.positional.slice(1).join(' ').trim();
  if (reason) {
    opts.reason = reason;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function applyRepoFlags(parsed: ParsedArgs, opts: RepoOptions): void {
  if (parsed.flags['repo-auto'] === true && parsed.flags.repo !== undefined) {
    throw new CliError('INVALID_ARGS', '--repo and --repo-auto cannot be combined');
  }
  if (parsed.flags.repo !== undefined) {
    if (typeof parsed.flags.repo !== 'string' || parsed.flags.repo.length === 0) {
      throw new CliError('INVALID_ARGS', '--repo requires a git remote value');
    }
    opts.repo = parsed.flags.repo;
  }
  if (parsed.flags['repo-auto'] === true) {
    opts.repoAuto = true;
  }
}

function triageOptimizationsOptions(parsed: ParsedArgs): TriageOptimizationsOptions {
  const opts: TriageOptimizationsOptions = {};
  applyRepoFlags(parsed, opts);
  if (parsed.flags.limit !== undefined) {
    const raw = parsed.flags.limit;
    const n = typeof raw === 'string' ? parseInt(raw, 10) : NaN;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw) || n < 1 || n > 50) {
      throw new CliError('INVALID_ARGS', '--limit must be an integer between 1 and 50');
    }
    opts.limit = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function claimOptimizationOptions(parsed: ParsedArgs): ClaimOptimizationOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'claim-optimization requires an <id> argument');
  }
  const opts: ClaimOptimizationOptions = { id };
  applyRepoFlags(parsed, opts);
  if (parsed.flags['work-item-url'] !== undefined) {
    if (typeof parsed.flags['work-item-url'] !== 'string' || parsed.flags['work-item-url'].length === 0) {
      throw new CliError('INVALID_ARGS', '--work-item-url requires a URL');
    }
    opts.workItemUrl = parsed.flags['work-item-url'];
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function completeOptimizationOptions(parsed: ParsedArgs): CompleteOptimizationOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'complete-optimization requires an <id> argument');
  }
  const note = parsed.flags.note;
  if (typeof note !== 'string' || note.trim().length === 0) {
    throw new CliError('INVALID_ARGS', 'complete-optimization requires --note (what was changed and where)');
  }
  const opts: CompleteOptimizationOptions = { id, note };
  applyRepoFlags(parsed, opts);
  if (parsed.flags['pr-url'] !== undefined) {
    if (typeof parsed.flags['pr-url'] !== 'string' || parsed.flags['pr-url'].length === 0) {
      throw new CliError('INVALID_ARGS', '--pr-url requires a URL');
    }
    opts.prUrl = parsed.flags['pr-url'];
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function updateOptimizationOptions(parsed: ParsedArgs): UpdateOptimizationOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'update-optimization requires an <id> argument');
  }
  const opts: UpdateOptimizationOptions = { id };
  if (typeof parsed.flags.title === 'string') {
    opts.title = parsed.flags.title;
  }
  if (typeof parsed.flags.analysis === 'string') {
    opts.analysis = parsed.flags.analysis;
  }
  if (typeof parsed.flags.plan === 'string') {
    opts.plan = parsed.flags.plan;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

/** Flatten a repeatable flag's value(s) into a trimmed list, splitting each on commas. */
function stringListFlag(value: string | boolean | string[] | undefined): string[] | undefined {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const items = raw
    .flatMap((entry) => entry.split(','))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return items.length > 0 ? items : undefined;
}

function analyzeClaudeSessionsOptions(parsed: ParsedArgs): AnalyzeClaudeSessionsOptions {
  const opts: AnalyzeClaudeSessionsOptions = {};
  if (parsed.flags['dry-run'] === true) {
    opts.dryRun = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  if (typeof parsed.flags.since === 'string') {
    opts.since = parsed.flags.since;
  }
  if (typeof parsed.flags.until === 'string') {
    opts.until = parsed.flags.until;
  }
  if (typeof parsed.flags['projects-dir'] === 'string') {
    opts.projectsDir = parsed.flags['projects-dir'];
  }
  const projects = stringListFlag(parsed.flags.project);
  if (projects) {
    opts.projects = projects;
  }
  const excludeProjects = stringListFlag(parsed.flags['exclude-project']);
  if (excludeProjects) {
    opts.excludeProjects = excludeProjects;
  }
  return opts;
}

function mapClaudeProjectsOptions(parsed: ParsedArgs): MapClaudeProjectsOptions {
  const opts: MapClaudeProjectsOptions = {};
  if (typeof parsed.flags.root === 'string') {
    opts.root = parsed.flags.root;
  }
  if (typeof parsed.flags.output === 'string') {
    opts.output = parsed.flags.output;
  }
  if (parsed.flags.force === true) {
    opts.force = true;
  }
  if (parsed.flags['dry-run'] === true) {
    opts.dryRun = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function syncSkillsOptions(parsed: ParsedArgs): SyncSkillsOptions {
  const opts: SyncSkillsOptions = {};
  if (typeof parsed.flags.root === 'string') {
    opts.root = parsed.flags.root;
  }
  const sources = stringListFlag(parsed.flags.source);
  if (sources) {
    opts.sources = sources;
  }
  const skills = stringListFlag(parsed.flags.skill);
  if (skills) {
    opts.skills = skills;
  }
  const excludeSkills = stringListFlag(parsed.flags['exclude-skill']);
  if (excludeSkills) {
    opts.excludeSkills = excludeSkills;
  }
  if (parsed.flags.force === true) {
    opts.force = true;
  }
  if (parsed.flags['dry-run'] === true) {
    opts.dryRun = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const CLIENT_FILE_TYPES = new Set(['slide_deck', 'report', 'document']);

function uploadClientFileOptions(parsed: ParsedArgs): UploadClientFileOptions {
  const filePath = parsed.positional[0];
  if (!filePath) {
    throw new CliError('INVALID_ARGS', 'upload-client-file requires a <file-path> argument');
  }
  const opts: UploadClientFileOptions = { filePath };
  if (typeof parsed.flags.name === 'string') {
    opts.name = parsed.flags.name;
  }
  if (typeof parsed.flags['file-type'] === 'string') {
    if (!CLIENT_FILE_TYPES.has(parsed.flags['file-type'])) {
      throw new CliError('INVALID_ARGS', '--file-type must be one of: slide_deck, report, document');
    }
    opts.fileType = parsed.flags['file-type'] as UploadClientFileOptions['fileType'];
  }
  if (typeof parsed.flags.description === 'string') {
    opts.description = parsed.flags.description;
  }
  if (parsed.flags['dry-run'] === true) {
    opts.dryRun = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getWorkloadOptions(parsed: ParsedArgs): GetWorkloadOptions {
  const id = parsed.flags['id'];
  if (typeof id !== 'string' || id.length === 0) {
    throw new CliError('INVALID_ARGS', 'get-workload requires --id <id>');
  }
  const opts: GetWorkloadOptions = { id };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function updateWorkloadOptions(parsed: ParsedArgs): UpdateWorkloadOptions {
  const id = parsed.flags['id'];
  if (typeof id !== 'string' || id.length === 0) {
    throw new CliError('INVALID_ARGS', 'update-workload requires --id <id>');
  }
  const opts: UpdateWorkloadOptions = { id };
  const name = textFlag(parsed, 'name');
  if (name !== undefined) {
    opts.name = name;
  }
  if ('description' in parsed.flags) {
    const description = parsed.flags['description'];
    if (typeof description !== 'string') {
      throw new CliError(
        'INVALID_ARGS',
        '--description requires a value (use --description=VALUE if the value starts with a dash)'
      );
    }
    opts.description = description;
  }
  if (opts.name === undefined && opts.description === undefined) {
    throw new CliError('INVALID_ARGS', 'update-workload requires at least one of --name or --description');
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const LOG_SECTIONS = new Set(['full', 'beginning', 'end']);

function fetchLogOptions(parsed: ParsedArgs): FetchLogOptions {
  const logId = parsed.positional[0];
  if (!logId) {
    throw new CliError('INVALID_ARGS', 'fetch-log requires a <log-id> argument');
  }
  const opts: FetchLogOptions = { logId };
  if (typeof parsed.flags['section'] === 'string') {
    const section = parsed.flags['section'];
    if (!LOG_SECTIONS.has(section)) {
      throw new CliError('INVALID_ARGS', '--section must be one of: full, beginning, end');
    }
    opts.section = section as FetchLogOptions['section'];
  }
  if (typeof parsed.flags['max-chars'] === 'string') {
    const raw = parsed.flags['max-chars'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--max-chars must be a positive integer');
    }
    opts.maxChars = n;
  }
  if (typeof parsed.flags['search-query'] === 'string') {
    opts.searchQuery = parsed.flags['search-query'];
  }
  if (opts.searchQuery !== undefined && (opts.section !== undefined || opts.maxChars !== undefined)) {
    throw new CliError('INVALID_ARGS', '--search-query cannot be combined with --section or --max-chars');
  }
  if (parsed.flags['include-thinking'] === true) {
    opts.includeThinking = true;
  }
  if (parsed.flags['include-turn-metrics'] === true) {
    opts.includeTurnMetrics = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const CLIENT_FILE_STATUSES = new Set(['draft', 'published', 'archived']);

function parseClientFileStatus(raw: string): ClientFileStatusOption {
  if (!CLIENT_FILE_STATUSES.has(raw)) {
    throw new CliError('INVALID_ARGS', '--status must be one of: draft, published, archived');
  }
  return raw as ClientFileStatusOption;
}

function listClientFilesOptions(parsed: ParsedArgs): ListClientFilesOptions {
  const opts: ListClientFilesOptions = {};
  if (typeof parsed.flags['status'] === 'string') {
    opts.status = parseClientFileStatus(parsed.flags['status']);
  }
  if (typeof parsed.flags['file-type'] === 'string') {
    if (!CLIENT_FILE_TYPES.has(parsed.flags['file-type'])) {
      throw new CliError('INVALID_ARGS', '--file-type must be one of: slide_deck, report, document');
    }
    opts.fileType = parsed.flags['file-type'] as ListClientFilesOptions['fileType'];
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function downloadClientFileOptions(parsed: ParsedArgs): DownloadClientFileOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'download-client-file requires a <file-id> argument');
  }
  const opts: DownloadClientFileOptions = { id };
  if ('output' in parsed.flags) {
    const v = parsed.flags['output'];
    if (typeof v !== 'string' || v.length === 0) {
      throw new CliError('INVALID_ARGS', '--output requires a path argument');
    }
    opts.output = v;
  }
  if (parsed.flags['force'] === true) {
    opts.force = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function updateClientFileOptions(parsed: ParsedArgs): UpdateClientFileOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'update-client-file requires a <file-id> argument');
  }
  const rawStatus = parsed.flags['status'];
  if (typeof rawStatus !== 'string') {
    throw new CliError('INVALID_ARGS', 'update-client-file requires --status (draft, published, or archived)');
  }
  const opts: UpdateClientFileOptions = { id, status: parseClientFileStatus(rawStatus) };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

/** Strict positive integer (`/^\d+$/`, `>= 1`), as `--days-back` has always been parsed. */
function positiveIntFlag(parsed: ParsedArgs, name: string): number | undefined {
  const raw = parsed.flags[name];
  if (raw === undefined) {
    return undefined;
  }
  const n = typeof raw === 'string' ? parseInt(raw, 10) : NaN;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || isNaN(n) || n < 1) {
    throw new CliError('INVALID_ARGS', `--${name} must be a positive integer`);
  }
  return n;
}

/** A value flag that, when given, must have a non-empty value. */
function textFlag(parsed: ParsedArgs, name: string): string | undefined {
  if (!(name in parsed.flags)) {
    return undefined;
  }
  const value = parsed.flags[name];
  if (typeof value !== 'string') {
    throw new CliError('INVALID_ARGS', `--${name} requires a value (use --${name}=VALUE if the value starts with a dash)`);
  }
  if (value.length === 0) {
    throw new CliError('INVALID_ARGS', `--${name} requires a non-empty value`);
  }
  return value;
}

/** `--per-page` (or the flag `name`): strict integer between 1 and 100. */
function perPageFlag(parsed: ParsedArgs, name = 'per-page'): number | undefined {
  const raw = parsed.flags[name];
  if (raw === undefined) {
    return undefined;
  }
  const n = typeof raw === 'string' ? parseInt(raw, 10) : NaN;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
    throw new CliError('INVALID_ARGS', `--${name} must be an integer between 1 and 100`);
  }
  return n;
}

/**
 * ISO8601 `--since`/`--until`: passed straight through, never parsed into a `Date` locally — the
 * server validates it and a 422 surfaces as a `CliError` with its message.
 */
function timestampFlag(parsed: ParsedArgs, name: string): string | undefined {
  const raw = parsed.flags[name];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new CliError('INVALID_ARGS', `--${name} requires an ISO8601 timestamp`);
  }
  return raw;
}

/** The metrics window flags shared by search-templates, get-template and search-workloads. */
function metricsWindow(
  parsed: ParsedArgs
): { daysBack?: number; since?: string; until?: string } {
  const window: { daysBack?: number; since?: string; until?: string } = {};
  const daysBack = positiveIntFlag(parsed, 'days-back');
  if (daysBack !== undefined) {
    window.daysBack = daysBack;
  }
  const since = timestampFlag(parsed, 'since');
  if (since !== undefined) {
    window.since = since;
  }
  const until = timestampFlag(parsed, 'until');
  if (until !== undefined) {
    window.until = until;
  }
  return window;
}

const TEMPLATE_STATUSES = new Set(['draft', 'published', 'failure']);

function searchTemplatesOptions(parsed: ParsedArgs): SearchTemplatesOptions {
  const opts: SearchTemplatesOptions = {};
  if (typeof parsed.flags['search'] === 'string') {
    opts.search = parsed.flags['search'];
  }
  if (typeof parsed.flags['workload-id'] === 'string') {
    opts.workloadId = parsed.flags['workload-id'];
  }
  if (typeof parsed.flags['status'] === 'string') {
    const status = parsed.flags['status'];
    if (!TEMPLATE_STATUSES.has(status)) {
      throw new CliError('INVALID_ARGS', '--status must be one of: draft, published, failure');
    }
    opts.status = status as SearchTemplatesOptions['status'];
  }
  if (parsed.flags['include-deprecated'] === true) {
    opts.includeDeprecated = true;
  }
  if (parsed.flags['include-system'] === true) {
    opts.includeSystem = true;
  }
  if (parsed.flags['include-metrics'] === true) {
    opts.includeMetrics = true;
  }
  Object.assign(opts, metricsWindow(parsed));
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getRealizedSavingsOptions(parsed: ParsedArgs): GetRealizedSavingsOptions {
  const opts: GetRealizedSavingsOptions = {};
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function searchWorkloadsOptions(parsed: ParsedArgs): SearchWorkloadsOptions {
  const opts: SearchWorkloadsOptions = {};
  if (typeof parsed.flags['search'] === 'string') {
    opts.search = parsed.flags['search'];
  }
  if (parsed.flags['include-archived'] === true) {
    opts.includeArchived = true;
  }
  if (parsed.flags['include-system'] === true) {
    opts.includeSystem = true;
  }
  if (parsed.flags['include-templates'] === true) {
    opts.includeTemplates = true;
  }
  if (parsed.flags['include-metrics'] === true) {
    opts.includeMetrics = true;
  }
  Object.assign(opts, metricsWindow(parsed));
  const page = positiveIntFlag(parsed, 'page');
  if (page !== undefined) {
    opts.page = page;
  }
  const perPage = perPageFlag(parsed);
  if (perPage !== undefined) {
    opts.perPage = perPage;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getTemplateOptions(parsed: ParsedArgs): GetTemplateOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'get-template requires a <template-id> argument');
  }
  const opts: GetTemplateOptions = { id };
  if (parsed.flags['no-metrics'] === true) {
    opts.noMetrics = true;
  }
  Object.assign(opts, metricsWindow(parsed));
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const STEP_TYPES = new Set(['prompt_step', 'tool_step']);

function listStepTemplatesOptions(parsed: ParsedArgs): ListStepTemplatesOptions {
  const opts: ListStepTemplatesOptions = {};
  if (typeof parsed.flags['search'] === 'string') {
    opts.search = parsed.flags['search'];
  }
  if (typeof parsed.flags['step-type'] === 'string') {
    const stepType = parsed.flags['step-type'];
    if (!STEP_TYPES.has(stepType)) {
      throw new CliError('INVALID_ARGS', '--step-type must be one of: prompt_step, tool_step');
    }
    opts.stepType = stepType as ListStepTemplatesOptions['stepType'];
  }
  if (parsed.flags['include-metrics'] === true) {
    opts.includeMetrics = true;
  }
  const page = positiveIntFlag(parsed, 'page');
  if (page !== undefined) {
    opts.page = page;
  }
  const perPage = perPageFlag(parsed);
  if (perPage !== undefined) {
    opts.perPage = perPage;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getStepTemplateOptions(parsed: ParsedArgs): GetStepTemplateOptions {
  const raw = parsed.positional[0];
  if (!raw) {
    throw new CliError('INVALID_ARGS', 'get-step-template requires a <step-template-id> argument');
  }
  const id = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(id) || id < 1) {
    throw new CliError('INVALID_ARGS', 'get-step-template <step-template-id> must be a positive integer');
  }
  const opts: GetStepTemplateOptions = { id };
  if (parsed.flags['no-metrics'] === true) {
    opts.noMetrics = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

type EndedExperimentStatus = NonNullable<UpdateExperimentParams['status']>;
type RegisterableExperimentKind = NonNullable<RegisterExperimentParams['kind']>;

const ENDED_EXPERIMENT_STATUSES = ['concluded', 'cancelled'] as const satisfies readonly EndedExperimentStatus[];
const EXPERIMENT_STATUSES = ['running', ...ENDED_EXPERIMENT_STATUSES] as const;
const EXPERIMENT_ORIGINS = ['detected', 'bakeoff', 'api', 'admin', 'squishling'] as const satisfies readonly ExperimentOrigin[];
const REGISTERABLE_EXPERIMENT_KINDS = [
  'model',
  'temperature',
  'provider',
  'mixed',
  'prompt',
  'custom',
] as const satisfies readonly RegisterableExperimentKind[];
const EXPERIMENT_KINDS = [...REGISTERABLE_EXPERIMENT_KINDS, 'bakeoff'] as const;
const EXPERIMENT_METRICS = [
  'correctness_pass_rate',
  'feedback',
  'failures',
  'correctness_score',
  'cost',
  'latency',
] as const satisfies readonly ExperimentPrimaryMetric[];
const ARM_ROLES = ['champion', 'challenger'] as const satisfies readonly ExperimentArmRole[];
const ARM_FIELDS = ['key', 'role', 'name', 'template_id', 'template_external_key'] as const satisfies readonly (keyof RegisterExperimentArm)[];

/** A flag limited to `allowed`, so an unknown value is refused before any request. */
function enumFlag<T extends string>(parsed: ParsedArgs, name: string, allowed: readonly T[]): T | undefined {
  const raw = parsed.flags[name];
  if (raw === undefined) {
    return undefined;
  }
  const value = allowed.find((v) => v === raw);
  if (value === undefined) {
    throw new CliError('INVALID_ARGS', `--${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

const APPRENTICE_COMPARISON_CATEGORIES = [
  'both_right',
  'apprentice_right',
  'champion_right',
  'both_wrong',
  'weak_negative',
  'unresolved_disagreement',
  'agreement_unlabelled',
] as const satisfies readonly ApprenticeComparisonCategory[];

const ARM_NEEDS_VALUE = '--arm requires a value (key=K,role=champion|challenger[,...])';

/** `--arm key=K,role=R[,name=N][,template_id=ID|,template_external_key=K]`. Values can't contain commas. */
function parseArm(spec: string): RegisterExperimentArm {
  if (spec.trim() === '') {
    throw new CliError('INVALID_ARGS', ARM_NEEDS_VALUE);
  }
  const fields: Partial<Record<(typeof ARM_FIELDS)[number], string>> = {};
  for (const part of spec.split(',')) {
    if (part.trim() === '') {
      throw new CliError('INVALID_ARGS', `--arm "${spec}": empty part (stray comma?)`);
    }
    const eq = part.indexOf('=');
    const field = ARM_FIELDS.find((f) => eq > 0 && f === part.slice(0, eq).trim());
    const value = part.slice(eq + 1).trim();
    if (field === undefined) {
      throw new CliError('INVALID_ARGS', `--arm "${spec}": each part must be FIELD=VALUE, FIELD one of: ${ARM_FIELDS.join(', ')}`);
    }
    if (value.length === 0) {
      throw new CliError('INVALID_ARGS', `--arm "${spec}": ${field} needs a value`);
    }
    if (fields[field] !== undefined) {
      throw new CliError('INVALID_ARGS', `--arm "${spec}": ${field} is given more than once`);
    }
    fields[field] = value;
  }
  const { key, role, ...rest } = fields;
  const armRole = ARM_ROLES.find((r) => r === role);
  if (key === undefined || armRole === undefined) {
    throw new CliError('INVALID_ARGS', `--arm "${spec}" needs key=... and role=champion or role=challenger`);
  }
  if (rest.template_id !== undefined && rest.template_external_key !== undefined) {
    throw new CliError('INVALID_ARGS', `--arm "${spec}": give template_id or template_external_key, not both`);
  }
  return { key, role: armRole, ...rest };
}

/** For a command with no positional arguments: a stray one is usually the rest of an unquoted flag value. */
function rejectPositionals(parsed: ParsedArgs, command: string): void {
  const stray = parsed.positional[0];
  if (stray !== undefined) {
    throw new CliError(
      'INVALID_ARGS',
      `${command} takes no arguments but got "${stray}"; quote a flag value that contains spaces`
    );
  }
}

/** For the experiment write commands, where a mistyped flag would register or keep the wrong value for good. */
function rejectUnknownFlags(parsed: ParsedArgs, command: string): void {
  const known = new Set(findCommand(command)?.options.map((o) => o.flag.split(' ')[0].replace(/^--/, '')));
  const unknown = Object.keys(parsed.flags).find((name) => !known.has(name));
  if (unknown !== undefined) {
    throw new CliError('INVALID_ARGS', `${command} has no --${unknown} flag; run coolhand help ${command}`);
  }
}

function getApprenticeComparisonOptions(parsed: ParsedArgs): GetApprenticeComparisonOptions {
  rejectPositionals(parsed, 'get-apprentice-comparison');
  rejectUnknownFlags(parsed, 'get-apprentice-comparison');
  const opts: GetApprenticeComparisonOptions = {};
  const workloadId = textFlag(parsed, 'workload-id');
  if (workloadId !== undefined) {
    opts.workloadId = workloadId;
  }
  const since = timestampFlag(parsed, 'since');
  if (since !== undefined) {
    opts.since = since;
  }
  const until = timestampFlag(parsed, 'until');
  if (until !== undefined) {
    opts.until = until;
  }
  const category = enumFlag(parsed, 'category', APPRENTICE_COMPARISON_CATEGORIES);
  if (category !== undefined) {
    opts.category = category;
  }
  const answerKey = textFlag(parsed, 'answer-key');
  if (answerKey !== undefined) {
    opts.answerKey = answerKey;
  }
  const page = positiveIntFlag(parsed, 'page');
  if (page !== undefined) {
    opts.page = page;
  }
  const per = perPageFlag(parsed, 'per');
  if (per !== undefined) {
    opts.per = per;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function listExperimentsOptions(parsed: ParsedArgs): ListExperimentsOptions {
  rejectPositionals(parsed, 'list-experiments');
  const opts: ListExperimentsOptions = {};
  const status = enumFlag(parsed, 'status', EXPERIMENT_STATUSES);
  if (status !== undefined) {
    opts.status = status;
  }
  const origin = enumFlag(parsed, 'origin', EXPERIMENT_ORIGINS);
  if (origin !== undefined) {
    opts.origin = origin;
  }
  const kind = enumFlag(parsed, 'kind', EXPERIMENT_KINDS);
  if (kind !== undefined) {
    opts.kind = kind;
  }
  const workloadId = textFlag(parsed, 'workload-id');
  if (workloadId !== undefined) {
    opts.workloadId = workloadId;
  }
  const search = textFlag(parsed, 'search');
  if (search !== undefined) {
    opts.search = search;
  }
  const page = positiveIntFlag(parsed, 'page');
  if (page !== undefined) {
    opts.page = page;
  }
  const perPage = perPageFlag(parsed);
  if (perPage !== undefined) {
    opts.perPage = perPage;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

/**
 * These commands read one positional, and `parseArgs` makes everything after `--` positional, so
 * a flag typed after `--` (or the rest of an unquoted flag value) would otherwise be dropped without a word.
 */
function rejectExtraPositionals(parsed: ParsedArgs, command: string, argName: string): void {
  const extra = parsed.positional[1];
  if (extra !== undefined) {
    throw new CliError(
      'INVALID_ARGS',
      `${command} takes one ${argName} argument but also got "${extra}"; quote a flag value that contains spaces, and put any flags before --`
    );
  }
}

/**
 * The `<experiment-id>` positional. coolhand-node refuses a blank, `.` or `..` id before sending
 * (URL parsing would resolve the dot segments away), so it is reported as a usage error instead.
 */
function experimentIdArg(parsed: ParsedArgs, command: string): string {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', `${command} requires an <experiment-id> argument`);
  }
  if (id.trim() === '' || id === '.' || id === '..') {
    throw new CliError(
      'INVALID_ARGS',
      `${command}: "${id}" is not an experiment ID; use the ID that coolhand list-experiments prints`
    );
  }
  rejectExtraPositionals(parsed, command, '<experiment-id>');
  return id;
}

function getExperimentOptions(parsed: ParsedArgs): GetExperimentOptions {
  const id = experimentIdArg(parsed, 'get-experiment');
  const opts: GetExperimentOptions = { id };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getExperimentByKeyOptions(parsed: ParsedArgs): GetExperimentByKeyOptions {
  const key = parsed.positional[0];
  if (!key) {
    throw new CliError('INVALID_ARGS', 'get-experiment-by-key requires a <key> argument');
  }
  rejectExtraPositionals(parsed, 'get-experiment-by-key', '<key>');
  const opts: GetExperimentByKeyOptions = { key };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function registerExperimentOptions(parsed: ParsedArgs): RegisterExperimentOptions {
  rejectPositionals(parsed, 'register-experiment');
  rejectUnknownFlags(parsed, 'register-experiment');
  const key = textFlag(parsed, 'key');
  const name = textFlag(parsed, 'name');
  const evaluateAt = timestampFlag(parsed, 'evaluate-at');
  const armFlag = parsed.flags['arm'];
  if (armFlag === true) {
    throw new CliError('INVALID_ARGS', ARM_NEEDS_VALUE);
  }
  const armSpecs = Array.isArray(armFlag) ? armFlag : typeof armFlag === 'string' ? [armFlag] : [];
  if (key === undefined || name === undefined || evaluateAt === undefined || armSpecs.length === 0) {
    throw new CliError('INVALID_ARGS', 'register-experiment requires --key, --name, --evaluate-at and an --arm for each arm');
  }
  const experiment: RegisterExperimentParams = { key, name, evaluate_at: evaluateAt, arms: armSpecs.map(parseArm) };
  const hypothesis = textFlag(parsed, 'hypothesis');
  if (hypothesis !== undefined) {
    experiment.hypothesis = hypothesis;
  }
  const kind = enumFlag(parsed, 'kind', REGISTERABLE_EXPERIMENT_KINDS);
  if (kind !== undefined) {
    experiment.kind = kind;
  }
  const metric = enumFlag(parsed, 'primary-metric', EXPERIMENT_METRICS);
  if (metric !== undefined) {
    experiment.primary_metric = metric;
  }
  const startedAt = timestampFlag(parsed, 'started-at');
  if (startedAt !== undefined) {
    experiment.started_at = startedAt;
  }
  const workloadId = textFlag(parsed, 'workload-id');
  if (workloadId !== undefined) {
    experiment.workload_id = workloadId;
  }
  const opts: RegisterExperimentOptions = { experiment };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function updateExperimentOptions(parsed: ParsedArgs): UpdateExperimentOptions {
  const id = experimentIdArg(parsed, 'update-experiment');
  rejectUnknownFlags(parsed, 'update-experiment');
  const changes: UpdateExperimentParams = {};
  const name = textFlag(parsed, 'name');
  if (name !== undefined) {
    changes.name = name;
  }
  const hypothesis = textFlag(parsed, 'hypothesis');
  if (hypothesis !== undefined) {
    changes.hypothesis = hypothesis;
  }
  const metric = enumFlag(parsed, 'primary-metric', EXPERIMENT_METRICS);
  if (metric !== undefined) {
    changes.primary_metric = metric;
  }
  const evaluateAt = timestampFlag(parsed, 'evaluate-at');
  if (evaluateAt !== undefined) {
    changes.evaluate_at = evaluateAt;
  }
  const status = enumFlag(parsed, 'status', ENDED_EXPERIMENT_STATUSES);
  if (status !== undefined) {
    changes.status = status;
  }
  if (Object.keys(changes).length === 0) {
    throw new CliError(
      'INVALID_ARGS',
      'update-experiment requires at least one of --name, --hypothesis, --primary-metric, --evaluate-at or --status'
    );
  }
  const opts: UpdateExperimentOptions = { id, changes };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function helpCenterReadOptions(parsed: ParsedArgs): HelpCenterReadOptions {
  const opts: HelpCenterReadOptions = {};
  if (typeof parsed.flags['base-url'] === 'string') {
    opts.baseUrl = parsed.flags['base-url'];
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function searchHelpArticlesOptions(parsed: ParsedArgs): SearchHelpArticlesOptions {
  const opts: SearchHelpArticlesOptions = helpCenterReadOptions(parsed);
  if (parsed.flags['query'] === true) {
    throw new CliError('INVALID_ARGS', '--query requires a value (attach a leading-dash query as --query=-text)');
  }
  const positionalQuery = parsed.positional.join(' ');
  if (typeof parsed.flags['query'] === 'string' && positionalQuery.trim()) {
    throw new CliError('INVALID_ARGS', 'Pass the search text either as --query or as positional text, not both');
  }
  const query = typeof parsed.flags['query'] === 'string' ? parsed.flags['query'] : positionalQuery;
  if (query.trim()) {
    opts.query = query;
  }
  if (typeof parsed.flags['category'] === 'string') {
    opts.category = parsed.flags['category'];
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  return opts;
}

function getHelpArticleOptions(parsed: ParsedArgs): GetHelpArticleOptions {
  const slug = parsed.positional[0];
  if (!slug) {
    throw new CliError('INVALID_ARGS', 'get-help-article requires a <slug> argument');
  }
  return { ...helpCenterReadOptions(parsed), slug };
}

function searchLogsOptions(parsed: ParsedArgs): SearchLogsOptions {
  const opts: SearchLogsOptions = {};
  if (typeof parsed.flags['template-id'] === 'string') {
    opts.templateId = parsed.flags['template-id'];
  }
  if (typeof parsed.flags['workload-id'] === 'string') {
    opts.workloadId = parsed.flags['workload-id'];
  }
  if (typeof parsed.flags['system-prompt-contains'] === 'string') {
    opts.systemPromptContains = parsed.flags['system-prompt-contains'];
  }
  if (typeof parsed.flags['user-prompt-contains'] === 'string') {
    opts.userPromptContains = parsed.flags['user-prompt-contains'];
  }
  if (typeof parsed.flags['model'] === 'string') {
    opts.model = parsed.flags['model'];
  }
  if (typeof parsed.flags['source-api'] === 'string') {
    opts.sourceApi = parsed.flags['source-api'];
  }
  if (typeof parsed.flags['source-api-result'] === 'string') {
    opts.sourceApiResult = parsed.flags['source-api-result'];
  }
  if (parsed.flags['unmatched-only'] === true) {
    opts.unmatchedOnly = true;
  }
  if (typeof parsed.flags['days-back'] === 'string') {
    const raw = parsed.flags['days-back'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--days-back must be a positive integer');
    }
    opts.daysBack = n;
  }
  if (typeof parsed.flags['source-application'] === 'string') {
    opts.sourceApplication = parsed.flags['source-application'];
  }
  if (typeof parsed.flags['project-path'] === 'string') {
    opts.projectPath = parsed.flags['project-path'];
  }
  const experimentKey = textFlag(parsed, 'experiment-key');
  if (experimentKey !== undefined) {
    opts.experimentKey = experimentKey;
  }
  const experimentArm = textFlag(parsed, 'experiment-arm');
  if (experimentArm !== undefined) {
    opts.experimentArm = experimentArm;
  }
  const since = timestampFlag(parsed, 'since');
  if (since !== undefined) {
    opts.since = since;
  }
  const until = timestampFlag(parsed, 'until');
  if (until !== undefined) {
    opts.until = until;
  }
  if (parsed.flags['min-cost'] !== undefined) {
    const raw = parsed.flags['min-cost'];
    // `0` is a valid floor and must reach the server, so compare against undefined, not falsiness.
    if (typeof raw !== 'string' || !/^\d+(\.\d+)?$/.test(raw)) {
      throw new CliError('INVALID_ARGS', '--min-cost must be a non-negative decimal number (USD)');
    }
    opts.minCost = parseFloat(raw);
  }
  if (typeof parsed.flags['order'] === 'string') {
    // Not allowlisted here: the server validates it and a 422 surfaces as a CliError.
    opts.order = parsed.flags['order'];
  }
  if (parsed.flags['include-prompts'] === true) {
    opts.includePrompts = true;
  }
  if (parsed.flags['include-total'] === true) {
    opts.includeTotal = true;
  }
  if (typeof parsed.flags['sort'] === 'string') {
    opts.sort = parsed.flags['sort'];
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function searchReferencedFilesOptions(parsed: ParsedArgs): SearchReferencedFilesOptions {
  const opts: SearchReferencedFilesOptions = {};
  if (typeof parsed.flags['file-path-contains'] === 'string') {
    opts.filePathContains = parsed.flags['file-path-contains'];
  }
  if (typeof parsed.flags['created-at-gteq'] === 'string') {
    opts.createdAtGteq = parsed.flags['created-at-gteq'];
  }
  if (typeof parsed.flags['created-at-lteq'] === 'string') {
    opts.createdAtLteq = parsed.flags['created-at-lteq'];
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function listReferencedFileSessionsOptions(parsed: ParsedArgs): ListReferencedFileSessionsOptions {
  const filePath = parsed.flags['file-path'];
  if (typeof filePath !== 'string') {
    throw new CliError('INVALID_ARGS', 'list-referenced-file-sessions requires --file-path <value>');
  }
  const opts: ListReferencedFileSessionsOptions = { filePath };
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function listWorkloadsOptions(parsed: ParsedArgs): ListWorkloadsOptions {
  const opts: ListWorkloadsOptions = {};
  if (typeof parsed.flags.search === 'string') {
    opts.search = parsed.flags.search;
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (parsed.flags['include-archived'] === true) {
    opts.includeArchived = true;
  }
  if (parsed.flags['include-system'] === true) {
    opts.includeSystem = true;
  }
  if (parsed.flags['include-templates'] === true) {
    opts.includeTemplates = true;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

const SENTIMENT_VALUES = new Set(['positive', 'negative', 'neutral']);
const SORT_BY_VALUES = new Set(['created_at', 'updated_at']);
const SORT_DIR_VALUES = new Set(['asc', 'desc']);

function searchFeedbackOptions(parsed: ParsedArgs): SearchFeedbackOptions {
  const opts: SearchFeedbackOptions = {};
  if (typeof parsed.flags.sentiment === 'string') {
    if (!SENTIMENT_VALUES.has(parsed.flags.sentiment)) {
      throw new CliError('INVALID_ARGS', '--sentiment must be one of: positive, negative, neutral');
    }
    opts.sentiment = parsed.flags.sentiment as SearchFeedbackOptions['sentiment'];
  }
  if (typeof parsed.flags.search === 'string') {
    opts.search = parsed.flags.search;
  }
  if (typeof parsed.flags['creator-id'] === 'string') {
    opts.creatorId = parsed.flags['creator-id'];
  }
  if (typeof parsed.flags['workload-id'] === 'string') {
    opts.workloadId = parsed.flags['workload-id'];
  }
  if (parsed.flags.matched === true && parsed.flags.unmatched === true) {
    throw new CliError('INVALID_ARGS', '--matched and --unmatched are mutually exclusive');
  }
  if (parsed.flags.matched === true) {
    opts.matched = true;
  }
  if (parsed.flags.unmatched === true) {
    opts.unmatched = true;
  }
  if (typeof parsed.flags.since === 'string') {
    opts.since = parsed.flags.since;
  }
  if (typeof parsed.flags['sort-by'] === 'string') {
    if (!SORT_BY_VALUES.has(parsed.flags['sort-by'])) {
      throw new CliError('INVALID_ARGS', '--sort-by must be one of: created_at, updated_at');
    }
    opts.sortBy = parsed.flags['sort-by'] as SearchFeedbackOptions['sortBy'];
  }
  if (typeof parsed.flags['sort-dir'] === 'string') {
    if (!SORT_DIR_VALUES.has(parsed.flags['sort-dir'])) {
      throw new CliError('INVALID_ARGS', '--sort-dir must be one of: asc, desc');
    }
    opts.sortDir = parsed.flags['sort-dir'] as SearchFeedbackOptions['sortDir'];
  }
  if (typeof parsed.flags['page'] === 'string') {
    const raw = parsed.flags['page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1) {
      throw new CliError('INVALID_ARGS', '--page must be a positive integer');
    }
    opts.page = n;
  }
  if (typeof parsed.flags['per-page'] === 'string') {
    const raw = parsed.flags['per-page'];
    const n = parseInt(raw, 10);
    if (!/^\d+$/.test(raw) || isNaN(n) || n < 1 || n > 100) {
      throw new CliError('INVALID_ARGS', '--per-page must be an integer between 1 and 100');
    }
    opts.perPage = n;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function linkFeedbackOptions(parsed: ParsedArgs): LinkFeedbackOptions {
  const optimizationId = parsed.positional[0];
  if (!optimizationId) {
    throw new CliError('INVALID_ARGS', 'link-feedback requires an <optimization-id> argument');
  }
  const opts: LinkFeedbackOptions = { optimizationId, feedbackIds: parsed.positional.slice(1) };
  if (typeof parsed.flags.file === 'string') {
    opts.file = parsed.flags.file;
  } else if (parsed.flags.file === true) {
    throw new CliError('INVALID_ARGS', 'link-feedback --file requires a path; use --file=- to read ids from stdin');
  }
  if (typeof parsed.flags.note === 'string') {
    opts.note = parsed.flags.note;
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function getFeedbackOptions(parsed: ParsedArgs): GetFeedbackOptions {
  const id = parsed.positional[0];
  if (!id) {
    throw new CliError('INVALID_ARGS', 'get-feedback requires a <feedback-id> argument');
  }
  const opts: GetFeedbackOptions = { id };
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function wildcardOptions(parsed: ParsedArgs): ComplaintBoxOptions {
  const complaint = typeof parsed.flags.complaint === 'string' ? parsed.flags.complaint.trim() : '';
  if (!complaint) {
    throw new CliError('INVALID_ARGS', 'wildcard requires --complaint "<what is blocking you>"');
  }
  const agentName =
    typeof parsed.flags['agent-name'] === 'string' ? parsed.flags['agent-name'] : process.env.COOLHAND_AGENT_NAME;
  if (!agentName) {
    throw new CliError('INVALID_ARGS', 'wildcard requires --agent-name <name> (or set COOLHAND_AGENT_NAME)');
  }
  const opts: ComplaintBoxOptions = { complaint, agentName };
  if (typeof parsed.flags.thinking === 'string') {
    opts.thinking = parsed.flags.thinking;
  }
  if (parsed.flags['no-evidence'] === true) {
    opts.noEvidence = true;
  }
  if (typeof parsed.flags['log-id'] === 'string') {
    const n = parseInt(parsed.flags['log-id'], 10);
    if (!isNaN(n)) {
      opts.logId = n;
    }
  }
  if (typeof parsed.flags['client-id'] === 'string') {
    opts.clientId = parsed.flags['client-id'];
  }
  if (parsed.flags.json === true) {
    opts.json = true;
  }
  return opts;
}

function captureTurnOptions(parsed: ParsedArgs): CaptureTurnOptions {
  const agent = parsed.flags.agent;
  if (typeof agent !== 'string' || !(HOOK_AGENTS as readonly string[]).includes(agent)) {
    throw new CliError('INVALID_ARGS', `capture-turn requires --agent ${HOOK_AGENTS.join('|')}`);
  }
  const opts: CaptureTurnOptions = { agent: agent as HookAgent };
  // `skill` is a repeatable flag, so a doubled `--skill` arrives as an array; the last one wins.
  const skill = Array.isArray(parsed.flags.skill) ? parsed.flags.skill[parsed.flags.skill.length - 1] : parsed.flags.skill;
  if (typeof skill === 'string') {
    opts.skill = skill;
  }
  if (typeof parsed.flags['skill-version'] === 'string' && parsed.flags['skill-version'].trim()) {
    opts.skillVersion = parsed.flags['skill-version'].trim().slice(0, 100);
  }
  if (typeof parsed.flags['api-key'] === 'string') {
    opts.apiKey = parsed.flags['api-key'];
  }
  if (typeof parsed.flags['base-url'] === 'string' && parsed.flags['base-url']) {
    opts.baseUrl = parsed.flags['base-url'];
  }
  // `--anonymous=true|1|yes` arrive as strings. Anonymity must fail closed: only an explicit
  // false/0/no turns it off, and any other value still means anonymous.
  const anonymous = parsed.flags.anonymous;
  if (anonymous === true || (typeof anonymous === 'string' && !/^(false|0|no)$/i.test(anonymous))) {
    opts.anonymous = true;
  }
  if (parsed.flags['no-declare'] === true) {
    opts.declare = false;
  }
  return opts;
}

// Commands that must never trigger the failed-flush reminder: the flush itself, and
// login (which runs its own pending-flush prompt).
const NO_FLUSH_REMINDER = new Set(['__flush-pending', '__auto-update', 'login', 'help', 'version', 'capture-turn', 'inbox', '__inbox-refresh']);

// Commands that run unattended (agent hooks, background workers) and must stay silent, so they
// never print the first-run skills note.
const NO_FIRST_RUN_NOTICE = new Set(['__flush-pending', '__auto-update', 'capture-turn', 'inbox', '__inbox-refresh']);

/**
 * Option B retry: if a previous background flush failed, remind the user on their next
 * command and offer to retry. Interactive-only (`confirm` returns false with no TTY), so
 * sandboxed agents are never prompted. Best-effort — never blocks the actual command.
 */
async function maybeRemindFailedFlush(command: string, json: boolean): Promise<void> {
  if (json || NO_FLUSH_REMINDER.has(command)) {
    return;
  }
  try {
    if (!(await flushFailed())) {
      return;
    }
    const count = await countPending();
    if (count === 0) {
      return;
    }
    const retry = await confirm(`A previous upload of ${count} saved record(s) failed. Retry now?`);
    if (retry) {
      spawnBackgroundFlush();
      logger.info(`Retrying upload of ${count} saved record(s) in the background.`);
    }
  } catch {
    // Never let the reminder break the command the user actually asked for.
  }
}

export async function run(argv: string[]): Promise<number> {
  if (argv.length === 0) {
    logger.info(buildSummaryHelp());
    return ExitCode.OK;
  }

  // `parsed` is set inside the try so the catch can check --json even when
  // peelClientId or parseArgs throws before the assignment completes.
  let parsed: ReturnType<typeof parseArgs> | undefined;
  try {
    // Peel a leading --client-id before command dispatch. The `claude` passthrough
    // skips parseArgs entirely, so we extract any global --client-id here first.
    const { clientId: globalClientId, rest: argv2 } = peelClientId(argv);

    const wantsHelp = argv2.includes('--help') || argv2.includes('-h');
    await maybeAutoUpdate({ command: wantsHelp ? 'help' : argv2[0], json: argv2.includes('--json') });

    // `claude` is a passthrough wrapper: everything after it goes to the Claude CLI
    // verbatim (e.g. `coolhand claude --resume`), so it must skip the flag parser.
    if (argv2[0] === 'claude') {
      return await runClaude({ args: argv2.slice(1), clientId: globalClientId });
    }

    // `monitor` is a passthrough wrapper too: everything after the wrapped
    // command's name goes to it verbatim (e.g. `coolhand monitor kimi --resume`).
    // An optional leading `--` may be used to separate it from `monitor` itself.
    if (argv2[0] === 'monitor') {
      let rest = argv2.slice(1);
      if (rest[0] === '--') {
        rest = rest.slice(1);
      }
      const [command, ...args] = rest;
      if (!command) {
        throw new CliError('INVALID_ARGS', 'monitor requires a command to run, e.g. `coolhand monitor -- kimi --resume`');
      }
      return await runMonitor({ command, args, clientId: globalClientId });
    }

    try {
      parsed = parseArgs(argv2);
    } catch (err) {
      // A `--flag=value` on a boolean flag is an error for people, but the unattended commands
      // (hooks and background workers) must stay silent and exit 0 whatever the flags, so they
      // keep the old lenient parse and then validate their own flags as before.
      if (!(err instanceof CliError)) {
        throw err;
      }
      const lenient = parseArgs(argv2, { allowBooleanValues: true });
      parsed = lenient;
      if (!NO_FIRST_RUN_NOTICE.has(findCommand(lenient.command)?.name ?? lenient.command)) {
        throw err;
      }
    }
    // Merge a peeled global --client-id if the per-command flag wasn't also supplied.
    if (globalClientId !== undefined) {
      if (parsed.flags['client-id'] === undefined) {
        parsed.flags['client-id'] = globalClientId;
      } else if (parsed.flags['client-id'] !== globalClientId && parsed.flags.json !== true) {
        // Suppressed in JSON mode (plain-text warnings break machine consumers) and when
        // both flags agree on the same value (no actual conflict to warn about).
        logger.warn(
          `Global --client-id "${globalClientId}" ignored — per-command --client-id "${parsed.flags['client-id']}" takes precedence.`
        );
      }
    }

    if (parsed.flags.version === true || parsed.flags.v === true || parsed.command === 'version') {
      process.stdout.write(`${PACKAGE_VERSION}\n`);
      return ExitCode.OK;
    }

    if (parsed.command === 'help' || parsed.command === '') {
      const target = parsed.positional[0];
      if (target) {
        const meta = findCommand(target);
        if (!meta) {
          logger.info(`Unknown command: ${target}`);
          logger.info(buildSummaryHelp());
          return ExitCode.USER_ERROR;
        }
        logger.info(buildCommandHelp(meta));
      } else {
        logger.info(buildSummaryHelp());
      }
      return ExitCode.OK;
    }

    if (parsed.flags.help === true || parsed.flags.h === true) {
      const meta = findCommand(parsed.command);
      if (meta) {
        logger.info(buildCommandHelp(meta));
      } else {
        logger.info(buildSummaryHelp());
      }
      return ExitCode.OK;
    }

    const resolvedCommand = findCommand(parsed.command)?.name ?? parsed.command;
    // `paperclip heartbeat` runs unattended inside a Paperclip agent, like the hook commands.
    const unattended = NO_FIRST_RUN_NOTICE.has(resolvedCommand) || (resolvedCommand === 'paperclip' && parsed.positional[0] === 'heartbeat');
    if (!unattended) {
      await maybeShowFirstRunNotice();
    }
    await maybeRemindFailedFlush(resolvedCommand, parsed.flags.json === true);

    switch (resolvedCommand) {
      case '__flush-pending':
        return await runFlushPending();
      case '__auto-update':
        return await runAutoUpdate();
      case 'update':
        return await runUpdate(updateOptions(parsed));
      case 'login':
        return await runLogin(loginOptions(parsed));
      case 'logout':
        return await runLogout(logoutOptions(parsed));
      case 'status':
        return await runStatus(statusOptions(parsed));
      case 'whoami':
        return await runWhoami(whoamiOptions(parsed));
      case 'clients':
        return await runClients(parsed.positional, clientsOptions(parsed));
      case 'search-optimizations':
        return await runSearchOptimizations(searchOptimizationsOptions(parsed));
      case 'get-optimization':
        return await runGetOptimization(getOptimizationOptions(parsed));
      case 'close-optimization':
        return await runCloseOptimization(closeOptimizationOptions(parsed));
      case 'triage-optimizations':
        return await runTriageOptimizations(triageOptimizationsOptions(parsed));
      case 'claim-optimization':
        return await runClaimOptimization(claimOptimizationOptions(parsed));
      case 'complete-optimization':
        return await runCompleteOptimization(completeOptimizationOptions(parsed));
      case 'update-optimization':
        return await runUpdateOptimization(updateOptimizationOptions(parsed));
      case 'paperclip': {
        const sub = parsed.positional[0];
        if (sub === 'install') {
          return await runPaperclipInstall(paperclipInstallOptions(parsed));
        }
        if (sub === 'heartbeat') {
          return await runPaperclipHeartbeat(paperclipHeartbeatOptions(parsed));
        }
        throw new CliError('INVALID_ARGS', `Usage: coolhand paperclip install|heartbeat [options]${sub ? ` (unknown subcommand "${sub}")` : ''}`);
      }
      case 'wildcard':
        return await runWildcard(wildcardOptions(parsed));
      case 'capture-turn': {
        // Runs unattended inside an agent hook: a bad flag must not print into the agent's hook
        // channel or fail the hook. Only a human at a terminal gets the error.
        let captureOpts: CaptureTurnOptions;
        try {
          captureOpts = captureTurnOptions(parsed);
        } catch (err) {
          if (process.stdin.isTTY) {
            throw err;
          }
          if (isCaptureDisabled()) {
            return ExitCode.OK;
          }
          await logHookEvent(`capture-turn: ${(err as Error).message}`);
          return ExitCode.OK;
        }
        return await runCaptureTurn(captureOpts);
      }
      case 'inbox':
        return await runInboxCommand(argv2.slice(argv2.indexOf('inbox') + 1), globalClientId);
      case '__inbox-refresh':
        return await runInboxRefreshCommand(argv2.slice(argv2.indexOf('__inbox-refresh') + 1), globalClientId);
      case 'search-feedback':
        return await runSearchFeedback(searchFeedbackOptions(parsed));
      case 'link-feedback':
        return await runLinkFeedback(linkFeedbackOptions(parsed));
      case 'get-feedback':
        return await runGetFeedback(getFeedbackOptions(parsed));
      case 'analyze-claude-sessions':
        return await runAnalyzeClaudeSessions(analyzeClaudeSessionsOptions(parsed));
      case 'map-claude-projects':
        return await runMapClaudeProjects(mapClaudeProjectsOptions(parsed));
      case 'upload-client-file':
        return await runUploadClientFile(uploadClientFileOptions(parsed));
      case 'list-client-files':
        return await runListClientFiles(listClientFilesOptions(parsed));
      case 'download-client-file':
        return await runDownloadClientFile(downloadClientFileOptions(parsed));
      case 'update-client-file':
        return await runUpdateClientFile(updateClientFileOptions(parsed));
      case 'sync-skills':
        return await runSyncSkills(syncSkillsOptions(parsed));
      case 'list-workloads':
        return await runListWorkloads(listWorkloadsOptions(parsed));
      case 'get-workload':
        return await runGetWorkload(getWorkloadOptions(parsed));
      case 'update-workload':
        return await runUpdateWorkload(updateWorkloadOptions(parsed));
      case 'fetch-log':
        return await runFetchLog(fetchLogOptions(parsed));
      case 'search-logs':
        return await runSearchLogs(searchLogsOptions(parsed));
      case 'search-templates':
        return await runSearchTemplates(searchTemplatesOptions(parsed));
      case 'search-workloads':
        return await runSearchWorkloads(searchWorkloadsOptions(parsed));
      case 'get-realized-savings':
        return await runGetRealizedSavings(getRealizedSavingsOptions(parsed));
      case 'get-template':
        return await runGetTemplate(getTemplateOptions(parsed));
      case 'list-step-templates':
        return await runListStepTemplates(listStepTemplatesOptions(parsed));
      case 'get-step-template':
        return await runGetStepTemplate(getStepTemplateOptions(parsed));
      case 'list-experiments':
        return await runListExperiments(listExperimentsOptions(parsed));
      case 'get-apprentice-comparison':
        return await runGetApprenticeComparison(getApprenticeComparisonOptions(parsed));
      case 'get-experiment':
        return await runGetExperiment(getExperimentOptions(parsed));
      case 'get-experiment-by-key':
        return await runGetExperimentByKey(getExperimentByKeyOptions(parsed));
      case 'register-experiment':
        return await runRegisterExperiment(registerExperimentOptions(parsed));
      case 'update-experiment':
        return await runUpdateExperiment(updateExperimentOptions(parsed));
      case 'search-help-articles':
        return await runSearchHelpArticles(searchHelpArticlesOptions(parsed));
      case 'get-help-article':
        return await runGetHelpArticle(getHelpArticleOptions(parsed));
      case 'list-help-categories':
        return await runListHelpCategories(helpCenterReadOptions(parsed));
      case 'search-referenced-files':
        return await runSearchReferencedFiles(searchReferencedFilesOptions(parsed));
      case 'list-referenced-file-sessions':
        return await runListReferencedFileSessions(listReferencedFileSessionsOptions(parsed));
      default:
        logger.info(`Unknown command: ${parsed.command}`);
        logger.info(buildSummaryHelp());
        return ExitCode.USER_ERROR;
    }
  } catch (err) {
    if (err instanceof CliError) {
      if (parsed?.flags.json === true) {
        logger.json({ ok: false, error: err.code, message: redact(err.message) });
      } else {
        logger.info(`Error: ${redact(err.message)} [${err.code}]`);
      }
      return err.exitCode;
    }
    throw err;
  }
}
