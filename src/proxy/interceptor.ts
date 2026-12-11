import { PatternMatchingService, DEFAULT_EXCLUDE_API_PATTERNS } from "coolhand-node";

// Lazily instantiated so a constructor error surfaces at shouldCapture() call
// time rather than at module load time. The proxy request handler wraps
// shouldCapture() in a try/catch so the error degrades gracefully (skip
// capture) rather than crashing mockttp's event dispatch.
let _patternService: PatternMatchingService | undefined;
function getPatternService(): PatternMatchingService {
  if (!_patternService) { _patternService = new PatternMatchingService({ silent: true }); }
  return _patternService;
}

/**
 * Check if a URL matches a known AI API pattern and isn't on coolhand-node's own
 * exclude list (e.g. batch-prediction-job status polling) — mirrors the filtering
 * coolhand-node's SDK applies before treating a request as an inference call.
 * Uses coolhand-node's PatternMatchingService which covers
 * OpenAI, Anthropic, Google AI, Cohere, Hugging Face, etc.
 */
export function shouldCapture(url: string): boolean {
  if (getPatternService().matchesAPIPatternFromURL(url) === null) {
    return false;
  }
  return !DEFAULT_EXCLUDE_API_PATTERNS.some((pattern) => url.includes(pattern));
}

/**
 * Flatten a raw header map (values may be string[], string, or undefined)
 * into Record<string, string>, joining multi-value headers with ", ".
 */
export function flattenHeaders(
  headers: Record<string, string | string[] | undefined>
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) { continue; }
    result[key] = Array.isArray(value) ? value.join(", ") : value;
  }
  return result;
}

/**
 * Sanitize headers by redacting sensitive values (API keys, auth tokens).
 */
export function sanitizeHeaders(
  headers: Record<string, string>
): Record<string, string> {
  const sensitiveKeys = new Set([
    "authorization",
    "proxy-authorization",
    "x-goog-api-key",
    "x-api-key",
    "api-key",
    "cookie",
    "set-cookie",
    "openai-api-key",
    "anthropic-api-key",
    "cf-aig-authorization",
    "x-amz-security-token",
    "ocp-apim-subscription-key",
    "x-auth-token",
    "x-access-token",
    "xi-api-key",
  ]);

  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    sanitized[key] = sensitiveKeys.has(key.toLowerCase())
      ? "[REDACTED]"
      : value;
  }
  return sanitized;
}

const SENSITIVE_QUERY_PARAMS = new Set([
  "key",
  "api_key",
  "apikey",
  "token",
  "access_token",
  "secret",
]);

/**
 * Sanitize a URL by redacting sensitive query parameter values
 * (API keys, tokens) while leaving the rest of the URL intact.
 */
export function sanitizeURL(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      parsed.searchParams.set(key, "[REDACTED]");
    }
  }

  return parsed.href;
}

