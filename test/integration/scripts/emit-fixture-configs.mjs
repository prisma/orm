#!/usr/bin/env node
/**
 * Re-emits every PSL fixture under the listed test roots by running
 * `prisma contract emit --config <prisma.config.ts>` for each config found.
 * Covers the ported-test corpus (`test/ports/**`) and the per-suite fixtures
 * that are too many to list one by one in the `emit` script of package.json.
 *
 * Only configs with a committed `generated/` sibling are emitted: a config
 * without one belongs to a non-ported suite or is emitted to a temp dir by its
 * own test (see relation-mode-gh-m-to-n/emit-map.test.ts).
 */

import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = resolve(packageRoot, '../../packages/1-framework/3-tooling/cli/dist/bin.mjs');
const explicitConfigs = [
  'test/fixtures/prisma.config.ts',
  'test/namespaced-accessors/fixtures/prisma.config.ts',
  'test/temporal-defaults/_fixture/prisma.config.ts',
  'test/temporal-defaults/_fixture-timestamp/prisma.config.ts',
  'test/temporal-defaults/_fixture-now/prisma.config.ts',
  'test/temporal-defaults/_fixture-attributes/prisma.config.ts',
  'test/temporal-defaults/_fixture-aliases/prisma.config.ts',
  'test/sql-orm-client/fixtures/scalar-lists/prisma.config.ts',
  'test/sql-orm-client/fixtures/non-identifier-names/prisma.config.ts',
  'test/sql-orm-client/fixtures/integer-representation/prisma.config.ts',
  'test/sql-orm-client/fixtures/integer-representation-sqlite/prisma.config.ts',
  'test/sql-orm-client/fixtures/decimal-sqlite/prisma.config.ts',
  'test/sql-orm-client/fixtures/boolean-sqlite/prisma.config.ts',
  'test/sql-orm-client/fixtures/without-returning-sqlite/prisma.config.ts',
  'test/sql-orm-client/fixtures/connect-without-returning-sqlite/prisma.config.ts',
  'test/sql-orm-client/fixtures/without-conflict-target/prisma.config.ts',
].map((rel) => ({ config: resolve(packageRoot, rel), allowFailure: false }));

const bestEffortConfigs = [
  { config: resolve(packageRoot, 'test/mongo/fixtures/prisma.config.ts'), allowFailure: true },
];

const fixtureRoots = [
  'test/ports',
  'test/enum-order-by',
  'test/enum-members',
  'test/sql-builder/fixtures',
  'test/planner-golden/fixtures',
  'test/contract-parity/fixtures',
  'test/mongo/bson-scalars',
  'test/mongo/list-filters',
  'test/mongo/temporal-generators',
  'test/mongo/convenience-date-time-types',
  'test/mongo/prisma6-source',
  'test/mongo/recursive-value-objects',
  'test/value-objects/fixtures',
];

function findConfigs(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...findConfigs(path));
    } else if (entry.name === 'prisma.config.ts' && existsSync(join(dir, 'generated'))) {
      found.push(path);
    }
  }
  return found.sort();
}

const discoveredConfigs = fixtureRoots
  .flatMap((root) => findConfigs(join(packageRoot, root)))
  .map((config) => ({ config, allowFailure: false }));

const tasks = [...explicitConfigs, ...bestEffortConfigs, ...discoveredConfigs];
const envConcurrency = Number.parseInt(process.env['FIXTURES_EMIT_CONCURRENCY'] ?? '', 10);
const concurrency =
  Number.isFinite(envConcurrency) && envConcurrency > 0
    ? envConcurrency
    : Math.max(1, Math.min(availableParallelism(), 16));

let nextIndex = 0;
let failures = 0;

async function worker() {
  while (true) {
    const index = nextIndex++;
    if (index >= tasks.length) return;
    const { config, allowFailure } = tasks[index];
    try {
      await execFileAsync(process.execPath, [cli, 'contract', 'emit', '--config', config], {
        cwd: packageRoot,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (err) {
      if (allowFailure) continue;
      failures++;
      process.stderr.write(
        `emit-fixture-configs: failed for ${config}\n${err.stderr || err.stdout || err.message}\n`,
      );
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()));

process.stdout.write(
  `emit-fixture-configs: emitted ${tasks.length - failures}/${tasks.length} fixtures (concurrency=${concurrency})\n`,
);
if (failures > 0) process.exit(1);
