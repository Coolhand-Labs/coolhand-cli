/**
 * Helpers for printing text the server (or an end user, through the server) controls.
 *
 * `logger.redact` strips escape sequences and control bytes but deliberately keeps `\r`, `\n` and `\t`, so
 * a value such as `x\rVerdict: fake` would send the cursor back and let the rest overwrite the line, and
 * `x\nVerdict: fake` would forge a line of its own. These helpers JSON-quote such a value so it prints
 * on one line with the characters visible.
 */

/** Quotes a single-line value (an id, a name, a short field) that holds a CR, LF or tab; anything else is unchanged. */
export function printable(text: string): string {
  return /[\r\n\t]/.test(text) ? JSON.stringify(text) : text;
}

/**
 * Multi-line prose (a help article body, an explanation) keeps its line breaks, with `\r\n` read as `\n`.
 * A value that still holds a lone `\r` afterwards would overwrite the line, so it is JSON-quoted instead.
 */
export function prose(value: string | number): string {
  const text = String(value).replace(/\r\n/g, '\n');
  return text.includes('\r') ? JSON.stringify(text) : text;
}
