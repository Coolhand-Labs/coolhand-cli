import { isRecord } from './is-record.js';

const NAVIGATE_HINT = 'use --page N to navigate';

/**
 * The "Page X of Y (Z total)" header of a list command. The response is typed, but it is a server
 * body at runtime, so a pagination that is missing, `null` or not an object prints as unknown instead of
 * crashing the rows after it, and a field that isn't a number prints as `?`.
 */
export function paginationLine(pagination: unknown): string {
  if (!isRecord(pagination)) {
    return `Pagination unknown (the server sent none the CLI can read) — ${NAVIGATE_HINT}`;
  }
  const { current_page: page, total_pages: pages, total_count: total } = pagination;
  return `Page ${count(page)} of ${count(pages)} (${count(total)} total) — ${NAVIGATE_HINT}`;
}

/** The page size the server applied, or `undefined` when the pagination doesn't carry a number for it. */
export function paginationPerPage(pagination: unknown): number | undefined {
  const perPage = isRecord(pagination) ? pagination.per_page : undefined;
  return typeof perPage === 'number' && Number.isFinite(perPage) ? perPage : undefined;
}

function count(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '?';
}
