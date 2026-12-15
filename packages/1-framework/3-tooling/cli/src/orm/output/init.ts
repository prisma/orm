import { type } from 'arktype';

export const ormInitOutput = type({
  targetPackage: type({ name: 'string', 'shortName?': 'string' }).describe(
    'The database package init set up: its package name, and the short name --target takes when it is listed',
  ),
  authoring: type
    .enumerated('psl', 'typescript', 'prisma7')
    .describe(
      'How the contract is written; `prisma7` when an existing Prisma 7 schema is the source',
    ),
  schemaPath: 'string',
  filesWritten: 'string[]',
  filesDeleted: 'string[]',
  filesRenamed: type({ from: 'string', to: 'string' }).array(),
  packagesInstalled: {
    status: type.enumerated('installed', 'skipped').describe('`skipped` under --skip-install'),
    deps: 'string[]',
    devDeps: 'string[]',
    requiredPeers: type({
      name: 'string',
      version: 'string',
      outcome: type.enumerated(
        'installed',
        'already-listed',
        'left-at-another-version',
        'to-install',
      ),
    }).array(),
  },
  contractEmitted: 'boolean',
  'prisma7?': type({
    schemaPath: 'string',
    'configRenamedTo?': type('string').describe(
      'Absent when the config was already prisma7.config.*',
    ),
    scriptsRewritten: 'string[]',
    packagesMoved: 'string[]',
  }).describe('What the Prisma 7 path did beyond a normal run; absent on a normal run'),
});
export type OrmInitOutput = typeof ormInitOutput.infer;
