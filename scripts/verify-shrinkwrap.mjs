// scripts/verify-shrinkwrap.mjs
// Checks that the npm-shrinkwrap.json in the working directory really pins an installable tree:
// packs the package, unpacks it into a temp directory, runs `npm ci --omit=dev` there, then compares
// every installed package with the shrinkwrap and runs the built CLI. Run `pnpm run build` and
// `pnpm run shrinkwrap` first. Needs `npm` and `tar`; does not need pnpm, so it runs on Node 20.
import { execFileSync } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] });

const tmp = mkdtempSync(join(tmpdir(), 'coolhand-shrinkwrap-'));
let failed = false;
try {
  // npm prints lifecycle script output before the tarball name, which is always the last line.
  const filename = run('npm', ['pack', '--pack-destination', tmp]).trim().split('\n').pop();
  const tarball = join(tmp, filename);
  if (!run('tar', ['-tzf', tarball]).split('\n').includes('package/npm-shrinkwrap.json')) {
    throw new Error('npm pack did not include npm-shrinkwrap.json');
  }
  run('tar', ['-xzf', tarball, '-C', tmp]);
  const dir = join(tmp, 'package');

  // `npm ci` checks devDependencies against the lock even with --omit=dev, and a real install of the
  // published package never installs them, so drop them for this check.
  const pkgPath = join(dir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
  delete pkg.devDependencies;
  delete pkg.scripts;
  writeFileSync(pkgPath, JSON.stringify(pkg));

  run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], dir);

  const lock = JSON.parse(readFileSync(join(dir, 'npm-shrinkwrap.json'), 'utf-8'));
  let checked = 0;
  for (const [loc, entry] of Object.entries(lock.packages)) {
    if (!loc) continue;
    const manifest = join(dir, loc, 'package.json');
    if (!existsSync(manifest)) {
      if (entry.optional) continue; // platform-specific optional package for another OS/CPU
      console.error(`[verify-shrinkwrap] missing ${loc}`);
      failed = true;
      continue;
    }
    checked++;
    const installed = JSON.parse(readFileSync(manifest, 'utf-8')).version;
    if (installed !== entry.version) {
      console.error(`[verify-shrinkwrap] ${loc}: installed ${installed}, shrinkwrap says ${entry.version}`);
      failed = true;
    }
  }

  const version = run(process.execPath, [join(dir, 'dist', 'bin.js'), '--version']).trim();
  console.log(`[verify-shrinkwrap] ${checked} packages match; coolhand --version -> ${version}`);
} catch (err) {
  if (err.stderr) console.error(String(err.stderr));
  console.error(`[verify-shrinkwrap] ${err.message}`);
  failed = true;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
