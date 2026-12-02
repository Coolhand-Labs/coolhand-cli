import { CliError } from '../../src/errors.js';
import { logger } from '../../src/logger.js';
import {
  describeAssignment,
  isStale,
  optimizationOf,
  reportError,
} from '../../src/commands/optimization-handoff.js';

describe('describeAssignment', () => {
  test('says today for 0 days and singular for 1 day', () => {
    expect(describeAssignment({ assigned_to: { name: 'Sam' }, days_ago: 0 })).toBe('assigned to Sam today');
    expect(describeAssignment({ assigned_to: { name: 'Sam' }, days_ago: 1 })).toBe('assigned to Sam 1 day ago');
    expect(describeAssignment({ assigned_to: { name: 'Sam' }, days_ago: 8, stale: true })).toBe(
      'assigned to Sam 8 days ago [STALE]'
    );
  });

  test('falls back to someone when the assignee has no name, and omits a missing age', () => {
    expect(describeAssignment({})).toBe('assigned to someone');
  });
});

describe('isStale and optimizationOf', () => {
  test('isStale is true only for stale: true', () => {
    expect(isStale({ assignment: { stale: true } })).toBe(true);
    expect(isStale({ assignment: { stale: false } })).toBe(false);
    expect(isStale({})).toBe(false);
    expect(isStale(null)).toBe(false);
  });

  test('optimizationOf unwraps { optimization } and ignores anything else', () => {
    expect(optimizationOf({ optimization: { id: 'a' } })).toEqual({ id: 'a' });
    expect(optimizationOf({ id: 'a' })).toBeUndefined();
    expect(optimizationOf(null)).toBeUndefined();
  });
});

describe('reportError', () => {
  test('rethrows an error that is not a CliError', () => {
    expect(() => reportError(new Error('boom'), true)).toThrow('boom');
  });

  test('prints a CliError as an envelope in --json mode and as text otherwise', () => {
    const json = jest.spyOn(logger, 'json').mockImplementation(() => undefined);
    const info = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const err = new CliError('MCP_ERROR', 'Optimization not found');
    expect(reportError(err, true)).toBe(err.exitCode);
    expect(json).toHaveBeenCalledWith({ ok: false, error: 'MCP_ERROR', message: 'Optimization not found' });
    expect(reportError(err, false)).toBe(err.exitCode);
    expect(info).toHaveBeenCalledWith('Error: Optimization not found [MCP_ERROR]');
    json.mockRestore();
    info.mockRestore();
  });
});
