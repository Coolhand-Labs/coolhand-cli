import { DEFAULT_BASE_URL } from './types.js';

/**
 * True when `baseUrl` has the same origin as the default Coolhand server. An unparseable URL, or one
 * that only has the default host in its userinfo or path, is not the default origin.
 */
export function isDefaultOrigin(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin === new URL(DEFAULT_BASE_URL).origin;
  } catch {
    return false;
  }
}

/**
 * Picks the key to send to `baseUrl`. A key stored for the selected client always wins. A key from
 * the environment is the fallback only for the default server: it was never issued for a stored
 * client's custom or staging host, so it must not be sent there. When no key qualifies the result is
 * `undefined`, and the caller reports its usual "no key" error.
 */
export function selectKey(
  storedKey: string | undefined,
  envName: 'COOLHAND_API_KEY' | 'COOLHAND_PRIVATE_KEY',
  baseUrl: string
): string | undefined {
  if (storedKey) {
    return storedKey;
  }
  const envKey = process.env[envName];
  return envKey && isDefaultOrigin(baseUrl) ? envKey : undefined;
}
