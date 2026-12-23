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
jest.mock('../src/commands/wildcard.js', () => ({
  run: jest.fn().mockResolvedValue(0),
}));

import { run } from '../src/cli.js';
import { run as runWildcard } from '../src/commands/wildcard.js';

describe('wildcard flag parsing', () => {
  beforeEach(() => {
    (runWildcard as jest.Mock).mockClear();
  });

  test('--no-evidence is a boolean flag and does not swallow the next word', async () => {
    await run(['wildcard', '--complaint', 'blocked', '--no-evidence', '--agent-name', 'a']);
    expect(runWildcard).toHaveBeenCalledWith(expect.objectContaining({ complaint: 'blocked', agentName: 'a', noEvidence: true }));
  });

  test('--no-evidence takes no value', async () => {
    await expect(run(['wildcard', '--complaint', 'x', '--agent-name', 'a', '--no-evidence=false'])).resolves.not.toBe(0);
    expect(runWildcard).not.toHaveBeenCalled();
  });

  test('noEvidence is left unset by default, and --thinking is still read', async () => {
    await run(['wildcard', '--complaint', 'blocked', '--agent-name', 'a', '--thinking', 'old way']);
    const opts = (runWildcard as jest.Mock).mock.calls[0][0];
    expect(opts.thinking).toBe('old way');
    expect(opts).not.toHaveProperty('noEvidence');
  });
});
