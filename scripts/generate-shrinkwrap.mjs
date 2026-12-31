// scripts/generate-shrinkwrap.mjs
// Builds npm-shrinkwrap.json (production dependencies only) from pnpm-lock.yaml, so that
// `npm install -g coolhand-cli@X` installs exactly the dependency tree CI tested. npm ignores
// ordinary lockfiles for global installs, but honors a shrinkwrap shipped inside the package.
//
// Usage: node scripts/generate-shrinkwrap.mjs [--lock pnpm-lock.yaml] [--package package.json] [--out npm-shrinkwrap.json]
//
// Needs js-yaml (a devDependency), so run it after `pnpm install`. It is a release-time tool and is
// not part of the published package.
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';

const REGISTRY = 'https://registry.npmjs.org';

/** `name@1.2.3(peer@1)` -> { name, version } with the peer suffix removed. */
function splitKey(key) {
  const bare = key.replace(/\(.*$/, '');
  const at = bare.lastIndexOf('@');
  if (at <= 0) throw new Error(`Cannot parse package key: ${key}`);
  return { name: bare.slice(0, at), version: bare.slice(at + 1) };
}

/** Resolve one snapshot dependency (`dep: version` pair) to the real package it points at. */
function resolveDep(depName, value) {
  const v = String(value);
  // pnpm writes an alias as `alias: realname@version`.
  if (/^(@[^/()]+\/)?[^@()]+@\d/.test(v)) {
    const { name, version } = splitKey(v);
    return { alias: depName, name, version, id: `${name}@${version}` };
  }
  const version = v.replace(/\(.*$/, '');
  return { alias: depName, name: depName, version, id: `${depName}@${version}` };
}

function tarballUrl(name, version) {
  const base = name.startsWith('@') ? name.split('/')[1] : name;
  return `${REGISTRY}/${name}/-/${base}-${version}.tgz`;
}

function sortObject(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function buildShrinkwrap(lockText, pkg) {
  const lock = yaml.load(lockText);
  if (!lock || !String(lock.lockfileVersion).startsWith('9')) {
    throw new Error(`Unsupported pnpm-lock.yaml lockfileVersion: ${lock && lock.lockfileVersion}`);
  }
  const importer = lock.importers && lock.importers['.'];
  if (!importer) throw new Error('pnpm-lock.yaml has no root importer');
  const packages = lock.packages || {};
  const snapshots = lock.snapshots || {};

  // id (name@version) -> { name, version, meta, deps: Map(alias -> {id, optional}) }
  const graph = new Map();

  const rootEdges = [];
  const addRoot = (map, optional) => {
    for (const [name, spec] of Object.entries(map || {})) {
      rootEdges.push({ ...resolveDep(name, spec.version), optional });
    }
  };
  addRoot(importer.dependencies, false);
  addRoot(importer.optionalDependencies, true);

  // Walk the graph from the root, reading each snapshot once per package id.
  const snapshotByVersion = new Map();
  for (const key of Object.keys(snapshots)) {
    const { name, version } = splitKey(key);
    const id = `${name}@${version}`;
    if (!snapshotByVersion.has(id)) snapshotByVersion.set(id, []);
    snapshotByVersion.get(id).push(key);
  }

  const visit = (edge) => {
    if (graph.has(edge.id)) return;
    const meta = packages[edge.id];
    if (!meta) throw new Error(`pnpm-lock.yaml has no packages entry for ${edge.id}`);
    const keys = snapshotByVersion.get(edge.id);
    if (!keys) throw new Error(`pnpm-lock.yaml has no snapshot for ${edge.id}`);
    const deps = new Map();
    const readDeps = (map, optional) => {
      for (const [dn, dv] of Object.entries(map || {})) deps.set(dn, { ...resolveDep(dn, dv), optional });
    };
    readDeps(snapshots[keys[0]].dependencies, false);
    readDeps(snapshots[keys[0]].optionalDependencies, true);
    // Two peer-suffix variants of one version could differ in what they depend on, and npm has no
    // way to express that. Refuse rather than ship a tree that is not the tested one.
    for (const other of keys.slice(1)) {
      const o = new Map();
      for (const [dn, dv] of Object.entries(snapshots[other].dependencies || {})) o.set(dn, resolveDep(dn, dv).id);
      for (const [dn, dv] of Object.entries(snapshots[other].optionalDependencies || {})) o.set(dn, resolveDep(dn, dv).id);
      const mine = new Map([...deps].map(([k, v]) => [k, v.id]));
      if (o.size !== mine.size || [...o].some(([k, v]) => mine.get(k) !== v)) {
        throw new Error(`${edge.id} resolves differently under different peer sets; cannot express in npm-shrinkwrap.json`);
      }
    }
    graph.set(edge.id, { name: edge.name, version: edge.version, meta, deps });
    for (const dep of deps.values()) visit(dep);
  };
  rootEdges.forEach(visit);

  // Integrity / source checks.
  for (const [id, node] of graph) {
    const res = node.meta.resolution || {};
    if (!res.integrity || res.tarball || res.type || res.directory || res.repo) {
      throw new Error(`${id} is not a plain registry package with an integrity hash; refusing to ship it`);
    }
  }

  // A package is optional when every path to it from the root crosses an optional edge.
  const required = new Set();
  const markRequired = (edge) => {
    if (edge.optional || required.has(edge.id)) return;
    required.add(edge.id);
    for (const dep of graph.get(edge.id).deps.values()) markRequired(dep);
  };
  rootEdges.forEach(markRequired);

  // Place nodes the way npm lays out node_modules: hoist to the top unless a different version of
  // the same name is already visible, in which case nest under the requiring package. Breadth-first
  // keeps the shallowest packages at the top.
  const placed = new Map(); // location string -> { alias, id }
  const locOf = (names) => names.map((n) => `node_modules/${n}`).join('/');
  const queue = [];
  for (const edge of rootEdges) {
    placed.set(locOf([edge.alias]), { alias: edge.alias, id: edge.id });
    queue.push({ names: [edge.alias], id: edge.id });
  }
  while (queue.length) {
    const { names, id } = queue.shift();
    for (const dep of graph.get(id).deps.values()) {
      let satisfied = false;
      for (let i = names.length; i >= 0 && !satisfied; i--) {
        const found = placed.get(locOf([...names.slice(0, i), dep.alias]));
        if (found) {
          if (found.id === dep.id) satisfied = true;
          else break; // nearest copy is a different version: nest our own below
        }
        if (i === 0 && !found) {
          // nothing visible anywhere: hoist to the top
          placed.set(locOf([dep.alias]), { alias: dep.alias, id: dep.id });
          queue.push({ names: [dep.alias], id: dep.id });
          satisfied = true;
        }
      }
      if (!satisfied) {
        const childNames = [...names, dep.alias];
        placed.set(locOf(childNames), { alias: dep.alias, id: dep.id });
        queue.push({ names: childNames, id: dep.id });
      }
    }
  }

  const out = {};
  const rootEntry = { name: pkg.name, version: pkg.version };
  if (pkg.license) rootEntry.license = pkg.license;
  if (pkg.dependencies) rootEntry.dependencies = pkg.dependencies;
  if (pkg.optionalDependencies) rootEntry.optionalDependencies = pkg.optionalDependencies;
  if (pkg.bin) rootEntry.bin = pkg.bin;
  if (pkg.engines) rootEntry.engines = pkg.engines;
  out[''] = rootEntry;

  for (const [loc, { alias, id }] of [...placed].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const node = graph.get(id);
    const m = node.meta;
    const entry = { version: node.version };
    if (alias !== node.name) entry.name = node.name;
    entry.resolved = tarballUrl(node.name, node.version);
    entry.integrity = m.resolution.integrity;
    if (!required.has(id)) entry.optional = true;
    if (m.requiresBuild) entry.hasInstallScript = true;
    const deps = {};
    const optDeps = {};
    for (const dep of node.deps.values()) {
      const spec = dep.alias !== dep.name ? `npm:${dep.name}@${dep.version}` : dep.version;
      (dep.optional ? optDeps : deps)[dep.alias] = spec;
    }
    if (Object.keys(deps).length) entry.dependencies = sortObject(deps);
    if (Object.keys(optDeps).length) entry.optionalDependencies = sortObject(optDeps);
    if (m.engines) entry.engines = m.engines;
    if (m.os) entry.os = m.os;
    if (m.cpu) entry.cpu = m.cpu;
    if (m.libc) entry.libc = m.libc;
    if (m.deprecated) entry.deprecated = m.deprecated;
    out[loc] = entry;
  }

  return {
    name: pkg.name,
    version: pkg.version,
    lockfileVersion: 3,
    requires: true,
    packages: out,
  };
}

function main(argv) {
  const opts = { lock: 'pnpm-lock.yaml', package: 'package.json', out: 'npm-shrinkwrap.json' };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    if (!flag.startsWith('--') || !(flag.slice(2) in opts) || argv[i + 1] === undefined) {
      console.error(`Usage: generate-shrinkwrap.mjs [--lock FILE] [--package FILE] [--out FILE]`);
      process.exit(2);
    }
    opts[flag.slice(2)] = argv[i + 1];
  }
  const pkg = JSON.parse(readFileSync(opts.package, 'utf-8'));
  const shrinkwrap = buildShrinkwrap(readFileSync(opts.lock, 'utf-8'), pkg);
  writeFileSync(opts.out, `${JSON.stringify(shrinkwrap, null, 2)}\n`);
  console.log(`[shrinkwrap] Wrote ${opts.out} (${Object.keys(shrinkwrap.packages).length - 1} packages)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`[shrinkwrap] ${err.message}`);
    process.exit(1);
  }
}
