import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import * as os from 'os';
import * as path from 'path';

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'generate-shrinkwrap.mjs');
const INTEGRITY = 'sha512-AAAA';

const PKG = {
  name: 'demo',
  version: '1.2.3',
  license: 'Apache-2.0',
  bin: { demo: 'dist/bin.js' },
  dependencies: { app: '^1.0.0', other: '^2.0.0' },
};

/**
 * app@1 -> shared@1 (hoisted), native (optional, platform specific), alias (npm alias), peered (peer suffix)
 * other@2 -> shared@2 (conflicts with the hoisted shared@1, so it must nest under other)
 * devtool is dev only and must not appear.
 */
const LOCK = `
lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      app:
        specifier: ^1.0.0
        version: 1.0.0
      other:
        specifier: ^2.0.0
        version: 2.0.0(peerdep@1.0.0)
    devDependencies:
      devtool:
        specifier: ^1.0.0
        version: 1.0.0
packages:
  app@1.0.0:
    resolution: {integrity: ${INTEGRITY}}
    engines: {node: '>=20'}
    hasBin: true
  other@2.0.0:
    resolution: {integrity: ${INTEGRITY}}
  shared@1.0.0:
    resolution: {integrity: ${INTEGRITY}}
  shared@2.0.0:
    resolution: {integrity: ${INTEGRITY}}
  native@1.0.0:
    resolution: {integrity: ${INTEGRITY}}
    cpu: [arm64]
    os: [darwin]
    libc: [glibc]
  real-name@3.0.0:
    resolution: {integrity: ${INTEGRITY}}
    deprecated: use something else
  peerdep@1.0.0:
    resolution: {integrity: ${INTEGRITY}}
  '@scope/pkg@4.0.0':
    resolution: {integrity: ${INTEGRITY}}
    requiresBuild: true
  devtool@1.0.0:
    resolution: {integrity: ${INTEGRITY}}
snapshots:
  app@1.0.0:
    dependencies:
      shared: 1.0.0
      alias-name: real-name@3.0.0
      '@scope/pkg': 4.0.0
    optionalDependencies:
      native: 1.0.0
  other@2.0.0(peerdep@1.0.0):
    dependencies:
      shared: 2.0.0
      peerdep: 1.0.0
  shared@1.0.0: {}
  shared@2.0.0: {}
  native@1.0.0: {}
  real-name@3.0.0: {}
  peerdep@1.0.0: {}
  '@scope/pkg@4.0.0': {}
  devtool@1.0.0: {}
`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'shrinkwrap-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(lock: string, pkg: object = PKG) {
  const lockPath = path.join(dir, 'pnpm-lock.yaml');
  const pkgPath = path.join(dir, 'package.json');
  const outPath = path.join(dir, 'npm-shrinkwrap.json');
  writeFileSync(lockPath, lock);
  writeFileSync(pkgPath, JSON.stringify(pkg));
  const result = spawnSync(process.execPath, [SCRIPT, '--lock', lockPath, '--package', pkgPath, '--out', outPath], {
    encoding: 'utf-8',
  });
  let output: any;
  if (result.status === 0) {
    output = JSON.parse(readFileSync(outPath, 'utf-8'));
  }
  return { ...result, output };
}

describe('generate-shrinkwrap', () => {
  it('writes a lockfileVersion 3 shrinkwrap with the root entry from package.json', () => {
    const { status, output } = run(LOCK);
    expect(status).toBe(0);
    expect(output.lockfileVersion).toBe(3);
    expect(output.name).toBe('demo');
    expect(output.version).toBe('1.2.3');
    expect(output.packages[''].dependencies).toEqual(PKG.dependencies);
    expect(output.packages[''].bin).toEqual(PKG.bin);
  });

  it('leaves out dev-only packages', () => {
    const { output } = run(LOCK);
    expect(Object.keys(output.packages).some((k) => k.includes('devtool'))).toBe(false);
  });

  it('records exact versions, integrity and a registry URL', () => {
    const { output } = run(LOCK);
    expect(output.packages['node_modules/app']).toMatchObject({
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/app/-/app-1.0.0.tgz',
      integrity: INTEGRITY,
      engines: { node: '>=20' },
    });
    expect(output.packages['node_modules/@scope/pkg']).toMatchObject({
      version: '4.0.0',
      resolved: 'https://registry.npmjs.org/@scope/pkg/-/pkg-4.0.0.tgz',
      hasInstallScript: true,
    });
  });

  it('hoists one version of a package and nests the conflicting one under its dependent', () => {
    const { output } = run(LOCK);
    expect(output.packages['node_modules/shared'].version).toBe('1.0.0');
    expect(output.packages['node_modules/other/node_modules/shared'].version).toBe('2.0.0');
  });

  it('collapses peer-suffixed snapshots to one entry', () => {
    const { output } = run(LOCK);
    expect(output.packages['node_modules/other'].version).toBe('2.0.0');
    expect(output.packages['node_modules/peerdep'].version).toBe('1.0.0');
  });

  it('marks optional, platform-specific packages', () => {
    const { output } = run(LOCK);
    expect(output.packages['node_modules/native']).toMatchObject({
      optional: true,
      cpu: ['arm64'],
      os: ['darwin'],
      libc: ['glibc'],
    });
    expect(output.packages['node_modules/app'].optionalDependencies).toEqual({ native: '1.0.0' });
    expect(output.packages['node_modules/app'].optional).toBeUndefined();
  });

  it('keeps npm aliases under the alias name with the real package name', () => {
    const { output } = run(LOCK);
    expect(output.packages['node_modules/alias-name']).toMatchObject({
      name: 'real-name',
      version: '3.0.0',
      resolved: 'https://registry.npmjs.org/real-name/-/real-name-3.0.0.tgz',
      deprecated: 'use something else',
    });
    expect(output.packages['node_modules/app'].dependencies['alias-name']).toBe('npm:real-name@3.0.0');
  });

  it('produces identical output on repeated runs', () => {
    const first = JSON.stringify(run(LOCK).output);
    const second = JSON.stringify(run(LOCK).output);
    expect(second).toBe(first);
  });

  it('refuses a package with no integrity hash', () => {
    const { status, stderr } = run(LOCK.replace(`resolution: {integrity: ${INTEGRITY}}\n    engines`, 'resolution: {}\n    engines'));
    expect(status).toBe(1);
    expect(stderr).toMatch(/integrity/);
  });

  it('refuses a git or tarball source', () => {
    const { status, stderr } = run(
      LOCK.replace('shared@2.0.0:\n    resolution: {integrity: sha512-AAAA}', 'shared@2.0.0:\n    resolution: {tarball: https://example.com/x.tgz, integrity: sha512-AAAA}'),
    );
    expect(status).toBe(1);
    expect(stderr).toMatch(/not a plain registry package/);
  });

  it('refuses an unsupported lockfile version', () => {
    const { status, stderr } = run(LOCK.replace("'9.0'", "'6.0'"));
    expect(status).toBe(1);
    expect(stderr).toMatch(/lockfileVersion/);
  });

  it('rejects unknown flags', () => {
    const result = spawnSync(process.execPath, [SCRIPT, '--nope', 'x'], { encoding: 'utf-8' });
    expect(result.status).toBe(2);
  });
});
