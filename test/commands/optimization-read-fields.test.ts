import { run as getOptimization } from '../../src/commands/get-optimization.js';
import { run as searchOptimizations } from '../../src/commands/search-optimizations.js';
import { upsertClient } from '../../src/config.js';
import { logger } from '../../src/logger.js';
import { startFakeCoolhand, FakeCoolhand } from '../helpers/fake-coolhand.js';
import { createTmpHome, TmpHome } from '../helpers/tmp-home.js';

const KEY = 'test-coolhand-private-key-0123456789abcdef0123456789abcdef';
const NEW_FIELDS = ['completion_source', 'completed_at', 'dismissed_at'];

// Goes through the real command, mcpCall and coolhand-node's McpService to a fake /mcp server, so a
// field allow-list or mapper anywhere on that path would show up here.
describe('optimization read fields in --json output', () => {
  let home: TmpHome;
  let coolhand: FakeCoolhand;
  let printed: unknown[];

  beforeEach(async () => {
    home = await createTmpHome();
    coolhand = await startFakeCoolhand(KEY);
    await upsertClient({ client_id: 'c1', client_name: 'Acme', private_key: KEY, base_url: coolhand.url, saved_at: '2026-12-07T00:00:00Z' });
    printed = [];
    jest.spyOn(logger, 'json').mockImplementation((p) => { printed.push(p); });
    jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    coolhand.add({ id: 'done-1', title: 'Cache the prompt', status: 'completed', completionSource: 'merged_change_suggestion', completedAt: '2026-12-05T14:30:00Z' });
    coolhand.add({ id: 'dismissed-1', title: 'Trim retries', status: 'dismissed', dismissedAt: '2026-12-06T09:15:00Z' });
    coolhand.add({ id: 'open-1', title: 'Batch embeddings' });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await coolhand.close();
    await home.cleanup();
  });

  type Row = Record<string, unknown>;
  const rowsOf = (): Row[] => (printed[0] as { result: { optimizations: Row[] } }).result.optimizations;
  const rowFor = (id: string): Row => rowsOf().find((r) => r.id === id) as Row;
  const optimizationOf = (): Row => (printed[0] as { result: { optimization: Row } }).result.optimization;

  describe('search-optimizations', () => {
    test('carries completion_source and completed_at on a completed row, and dismissed_at on a dismissed one, unchanged', async () => {
      expect(await searchOptimizations({ json: true })).toBe(0);
      expect(rowFor('done-1')).toMatchObject({ status: 'completed', completion_source: 'merged_change_suggestion', completed_at: '2026-12-05T14:30:00Z' });
      expect(rowFor('dismissed-1')).toMatchObject({ status: 'dismissed', dismissed_at: '2026-12-06T09:15:00Z' });
    });

    test('leaves the keys out of a row that does not have them, rather than sending null', async () => {
      await searchOptimizations({ json: true });
      for (const field of NEW_FIELDS) {
        expect(rowFor('open-1')).not.toHaveProperty(field);
      }
      expect(rowFor('done-1')).not.toHaveProperty('dismissed_at');
      expect(rowFor('dismissed-1')).not.toHaveProperty('completion_source');
      expect(rowFor('dismissed-1')).not.toHaveProperty('completed_at');
      expect(JSON.stringify(rowsOf())).not.toContain('null');
    });
  });

  describe('get-optimization', () => {
    test('carries the completed fields unchanged', async () => {
      expect(await getOptimization({ id: 'done-1', json: true })).toBe(0);
      expect(optimizationOf()).toMatchObject({ completion_source: 'merged_change_suggestion', completed_at: '2026-12-05T14:30:00Z' });
      expect(optimizationOf()).not.toHaveProperty('dismissed_at');
    });

    test('carries dismissed_at unchanged', async () => {
      expect(await getOptimization({ id: 'dismissed-1', json: true })).toBe(0);
      expect(optimizationOf()).toMatchObject({ dismissed_at: '2026-12-06T09:15:00Z' });
      expect(optimizationOf()).not.toHaveProperty('completion_source');
      expect(optimizationOf()).not.toHaveProperty('completed_at');
    });

    test('leaves all three keys out of an optimization that has none of them', async () => {
      expect(await getOptimization({ id: 'open-1', json: true })).toBe(0);
      for (const field of NEW_FIELDS) {
        expect(optimizationOf()).not.toHaveProperty(field);
      }
    });
  });
});
