import { isDefaultOrigin, selectKey } from '../src/env-key.js';

describe('isDefaultOrigin', () => {
  test.each([
    'https://coolhandlabs.com',
    'https://coolhandlabs.com/',
    'https://COOLHANDLABS.com:443/some/path',
  ])('%s is the default origin', (url) => {
    expect(isDefaultOrigin(url)).toBe(true);
  });

  test.each([
    'https://staging.coolhandlabs.com',
    'https://coolhandlabs.com:8443',
    'http://coolhandlabs.com',
    'https://coolhandlabs.com.evil.example',
    'https://coolhandlabs.com@evil.example',
    'http://127.0.0.1:3000',
    'not a url',
    '',
  ])('%s is not the default origin', (url) => {
    expect(isDefaultOrigin(url)).toBe(false);
  });
});

describe('selectKey', () => {
  let saved: { api?: string; priv?: string };

  beforeEach(() => {
    saved = { api: process.env.COOLHAND_API_KEY, priv: process.env.COOLHAND_PRIVATE_KEY };
    process.env.COOLHAND_API_KEY = 'env-public';
    process.env.COOLHAND_PRIVATE_KEY = 'env-private';
  });

  afterEach(() => {
    for (const [name, value] of [['COOLHAND_API_KEY', saved.api], ['COOLHAND_PRIVATE_KEY', saved.priv]] as const) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  test('a stored key wins on every host', () => {
    expect(selectKey('stored', 'COOLHAND_API_KEY', 'https://coolhandlabs.com')).toBe('stored');
    expect(selectKey('stored', 'COOLHAND_API_KEY', 'https://staging.example.com')).toBe('stored');
  });

  test('falls back to the environment key on the default host', () => {
    expect(selectKey(undefined, 'COOLHAND_API_KEY', 'https://coolhandlabs.com')).toBe('env-public');
    expect(selectKey(undefined, 'COOLHAND_PRIVATE_KEY', 'https://coolhandlabs.com')).toBe('env-private');
  });

  test('never uses the environment key for another host', () => {
    expect(selectKey(undefined, 'COOLHAND_API_KEY', 'https://staging.example.com')).toBeUndefined();
    expect(selectKey(undefined, 'COOLHAND_PRIVATE_KEY', 'http://127.0.0.1:3000')).toBeUndefined();
    expect(selectKey('', 'COOLHAND_API_KEY', 'https://coolhandlabs.com.evil.example')).toBeUndefined();
  });

  test('is undefined when there is no key at all', () => {
    delete process.env.COOLHAND_API_KEY;
    expect(selectKey(undefined, 'COOLHAND_API_KEY', 'https://coolhandlabs.com')).toBeUndefined();
  });
});
