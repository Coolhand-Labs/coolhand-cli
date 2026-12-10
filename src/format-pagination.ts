const NAVIGATE_HINT = 'use --page N to navigate';

/**
 * The "Page X of Y (Z total)" header of a list command. The response is typed, but it is a server
 * body at runtime, so a missing or `null` pagination prints as unknown instead of crashing the rows
 * after it, and a field that isn't a number prints as `?`.
 */
export function paginationLine(pagination: unknown): string {
  if (typeof pagination !== 'object' || pagination === null || Array.isArray(pagination)) {
    return `Pagination unknown (the server did not send it) — ${NAVIGATE_HINT}`;
  }
  const p = pagination as Record<string, unknown>;
  return `Page ${count(p.current_page)} of ${count(p.total_pages)} (${count(p.total_count)} total) — ${NAVIGATE_HINT}`;
}

/** The page size the server applied, or `undefined` when the pagination doesn't carry a number for it. */
export function paginationPerPage(pagination: unknown): number | undefined {
  if (typeof pagination !== 'object' || pagination === null) {
    return undefined;
  }
  const perPage = (pagination as Record<string, unknown>).per_page;
  return typeof perPage === 'number' && Number.isFinite(perPage) ? perPage : undefined;
}

function count(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '?';
}
