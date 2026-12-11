import { ExitCode } from '../errors.js';
import { logger } from '../logger.js';
import { mcpCall } from './mcp-call.js';
import { STALE_ASSIGNMENT_GUIDANCE, assignmentOf, describeAssignment, isStale, reportError } from './optimization-handoff.js';
import type { GetOptimizationOptions } from '../types.js';
import { printable, prose } from '../printable.js';

const SUMMARY_FIELDS: Array<{ key: string; label: string }> = [
  { key: 'id', label: 'ID' },
  { key: 'title', label: 'Title' },
  { key: 'status', label: 'Status' },
  { key: 'optimization_type', label: 'Type' },
  { key: 'category', label: 'Category' },
  { key: 'impact', label: 'Impact' },
  { key: 'complexity', label: 'Complexity' },
  { key: 'client_name', label: 'Client' },
  { key: 'template_name', label: 'Template' },
  { key: 'workload_name', label: 'Workload' },
  { key: 'created_at', label: 'Created' },
  { key: 'dismissal_explanation', label: 'Dismissal reason' },
];

function isWrapped(wrapper: Record<string, unknown>): boolean {
  return Boolean(wrapper) && typeof wrapper.optimization === 'object' && wrapper.optimization !== null;
}

function unwrapOptimization(result: unknown): Record<string, unknown> {
  const wrapper = result as Record<string, unknown>;
  return isWrapped(wrapper) ? (wrapper.optimization as Record<string, unknown>) : wrapper;
}

function stripOrchestratorMessages(r: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...r };
  delete rest.orchestrator_messages;
  return rest;
}

function staleGuidance(r: Record<string, unknown>): { guidance?: string } {
  return isStale(r) ? { guidance: STALE_ASSIGNMENT_GUIDANCE } : {};
}

function printSummary(r: Record<string, unknown>): void {
  for (const { key, label } of SUMMARY_FIELDS) {
    const v = r[key];
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      logger.info(`${label}: ${printable(String(v))}`);
    }
  }
  if (typeof r.analysis === 'string' && r.analysis.length > 0) {
    logger.info(`\nAnalysis\n--------\n${prose(r.analysis)}`);
  }
  if (typeof r.plan === 'string' && r.plan.length > 0) {
    logger.info(`\nPlan\n----\n${prose(r.plan)}`);
  }
}

export async function run(opts: GetOptimizationOptions): Promise<number> {
  try {
    const result = await mcpCall('get_optimization', { id: opts.id }, { clientId: opts.clientId });
    const r = unwrapOptimization(result);

    if (opts.json) {
      if (opts.full) {
        logger.json({ ok: true, result, ...staleGuidance(r) });
      } else {
        const wrapper = result as Record<string, unknown>;
        const stripped = isWrapped(wrapper)
          ? { ...wrapper, optimization: stripOrchestratorMessages(r) }
          : stripOrchestratorMessages(r);
        logger.json({ ok: true, result: stripped, ...staleGuidance(r) });
      }
      return ExitCode.OK;
    }

    printSummary(r);
    const assignment = assignmentOf(r);
    if (assignment) {
      logger.info(`Assignment: ${describeAssignment(assignment)}`);
      if (isStale(r)) {
        logger.info(STALE_ASSIGNMENT_GUIDANCE);
      }
    }
    if (typeof r.pr_number === 'number' && typeof r.pr_url === 'string') {
      logger.info(`PR: #${r.pr_number} ${printable(r.pr_url)}`);
    }
    if (typeof r.coding_prompt === 'string') {
      logger.info(`\n--- Coding Prompt ---\n${prose(r.coding_prompt)}`);
    }
    if (typeof r.agent_instructions === 'string' && r.agent_instructions.length > 0) {
      logger.info(`\n--- Agent Instructions ---\n${prose(r.agent_instructions)}`);
    }
    logger.info(
      `\nNext steps:\n  coolhand claim-optimization ${opts.id} [--work-item-url URL]\n  coolhand complete-optimization ${opts.id} --note "<what changed>" [--pr-url URL]\n  coolhand close-optimization ${opts.id} --reason-code <code> ["<note>"]\n  coolhand update-optimization ${opts.id} [--title V] [--analysis V] [--plan V]`
    );
    if (opts.full && r.orchestrator_messages !== undefined) {
      logger.info(`\n--- Orchestrator Messages (--full) ---\n${JSON.stringify(r.orchestrator_messages, null, 2)}`);
    }
    return ExitCode.OK;
  } catch (err) {
    return reportError(err, opts.json);
  }
}
