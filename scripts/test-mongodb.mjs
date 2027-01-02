#!/usr/bin/env node
/**
 * Runs every test that starts a MongoDB server, on the version `MONGOMS_VERSION` names, or the one
 * in the root package.json. The parts are `packages`, `integration` and `examples`.
 *
 * Usage: node scripts/test-mongodb.mjs <part>
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');

export const packages = [
  '@internal/adapter-mongo',
  '@internal/driver-mongo',
  '@internal/mongo',
  '@internal/mongo-orm',
];

export const examples = ['bundle-size', 'mongo-blog-leaderboard', 'mongo-demo', 'retail-store'];

/** Each selects every test file of `test/integration` whose path contains it. */
export const integrationPaths = [
  'test/mongo',
  'mongo.e2e',
  'cli.mongo',
  'cli-journeys/mongo',
  'prisma6-source.e2e',
  'enum-members.mongo',
  'enum-round-trip.mongo',
  'psl-list-mongo',
  'default-selection.mongo',
  'functional/composites-',
  'functional/enums',
  'functional/issues-13089',
  'functional/legacy-aggregate-raw',
  'functional/legacy-malformed-id',
  'queries/data_types/enum_type',
  'value-objects.',
  'mongo-without-temporal',
  'ledger-operation-count',
  'stored-by-release',
  'upgrade-instructions/mongo-uuid-and-binary-subtypes/',
];

/** Test files that import the test server and are left out, each with the reason. */
export const leftOut = {
  'test/integration/test/feature-compatibility-version.mongo.test.ts':
    'sets the feature compatibility version 6.0, which only MongoDB 7.0 allows',
  'test/integration/test/cli-journeys/init-journey.e2e.test.ts':
    'too slow for a pull request: it runs every night, on the version in the root package.json',
  'test/integration/test/cross-package/cross-family-middleware.test.ts':
    'takes a contract from a module that can start a server, and starts none',
};

const filters = (names) => names.flatMap((name) => ['--filter', name]);

export function pnpmArgumentsOf(part) {
  switch (part) {
    case 'packages':
      return ['--no-bail', ...filters(packages), 'test'];
    case 'integration':
      return ['--filter', 'integration-tests', 'test', ...integrationPaths];
    case 'examples':
      return ['--no-bail', ...filters(examples), 'test'];
    default:
      throw new Error(
        `Expected one part, packages, integration or examples, and got: ${part ?? 'none'}`,
      );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { status } = spawnSync('pnpm', pnpmArgumentsOf(process.argv[2]), {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  process.exitCode = status ?? 1;
}
