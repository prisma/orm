import { describe, expect, it } from 'vitest';
import {
  errorInitContributionUnavailable,
  errorInitInvalidTsconfig,
  errorInitMissingFlags,
  errorInitPrisma7ConfigCollision,
  errorInitPrisma7ProviderUnsupported,
  errorInitPrisma7SchemaInvalid,
  errorInitPrisma7SourceUnavailable,
  errorInitWriteFailed,
} from '../../../src/commands/init/errors';
import { chooseAction, editFileAction, runCommandAction } from '../../../src/utils/next-actions';

const RERUN = runCommandAction(
  'Then re-run this command, with the flags you gave',
  '{bin} orm init',
);

describe('the advice of init errors', () => {
  it('gives the flags that are missing as a command, with what the reader chooses in angle brackets', () => {
    expect(
      errorInitMissingFlags({
        missing: ['target', 'authoring', 'schema-path'],
        why: 'stdin is not a TTY.',
        prisma7SchemaPath: undefined,
      }).nextActions,
    ).toEqual([
      runCommandAction(
        'Re-run with the missing flag(s) supplied, e.g.',
        '{bin} orm init --yes --target <postgres|mongodb|package name> --authoring <psl|typescript> --schema-path <path>',
      ),
      runCommandAction('To see every flag, run this command', '{bin} orm init --help'),
    ]);
  });

  it('says in the why what init cannot read in a tsconfig.json', () => {
    const error = errorInitInvalidTsconfig({ path: 'tsconfig.json', cause: 'Unexpected token }' });

    expect({ why: error.why, nextActions: error.nextActions }).toEqual({
      why: '`tsconfig.json` is not valid JSON or JSONC: Unexpected token }. `init` accepts JSONC (comments and trailing commas) but cannot recover from unbalanced braces or missing commas.',
      nextActions: [editFileAction('Fix the syntax in `tsconfig.json`'), RERUN],
    });
  });

  it('says how a run after a failed write treats the files that are there', () => {
    expect(
      errorInitWriteFailed({
        path: 'prisma.config.ts',
        cause: 'EACCES',
        filesWritten: [],
        filesRenamed: [],
      }).nextActions,
    ).toEqual([
      chooseAction(
        'Fix what stopped the write — a directory sitting where the file goes, permissions, a full disk',
      ),
      runCommandAction(
        'Then run this command again, with the flags you gave; interactive runs ask before replacing the files this run already wrote (listed in `meta.filesWritten`), and non-interactive runs grant that consent with `--confirm <directory name>`',
        '{bin} orm init',
      ),
    ]);
  });

  it('marks each later way out of a Prisma 7 refusal as an alternative', () => {
    expect([
      errorInitPrisma7ProviderUnsupported({
        schemaPath: 'prisma/schema.prisma',
        provider: undefined,
      }).nextActions,
      errorInitPrisma7SchemaInvalid({ schemaPath: 'prisma/schema.prisma', reason: 'absent' })
        .nextActions,
      errorInitPrisma7ConfigCollision({
        prismaConfigPath: 'prisma.config.ts',
        prisma7ConfigPath: 'prisma7.config.ts',
      }).nextActions,
    ]).toEqual([
      [
        chooseAction('Pass `--target` to name the database'),
        runCommandAction(
          'Or, to start a fresh Prisma 8 contract, run this command with the other flags you gave, but without `--from-prisma7-schema`',
          '{bin} orm init',
        ),
      ],
      [
        chooseAction(
          'Point `--from-prisma7-schema` at the `schema.prisma` file (or schema directory) whose `datasource` block names your database',
        ),
        runCommandAction(
          'Or run this command with the other flags you gave, but without `--from-prisma7-schema`',
          '{bin} orm init',
        ),
      ],
      [
        editFileAction(
          'Keep one of them: delete `prisma7.config.ts` if `prisma.config.ts` is the config Prisma 7 should use',
        ),
        editFileAction(
          'Or delete `prisma.config.ts` if the move to `prisma7.config.ts` is already done',
        ),
        RERUN,
      ],
    ]);
  });

  it('says to run init again after a reinstall, for each module that could not be loaded', () => {
    const reinstall = chooseAction('Reinstall acmedb with your package manager');
    const again = runCommandAction(
      'Then run this command again, with the flags you gave',
      '{bin} orm init',
    );

    expect([
      errorInitContributionUnavailable({
        packageName: 'acmedb',
        reason: 'unloadable',
        detail: 'boom',
        unlisted: false,
        missingPeers: [],
        missingPeersCommand: undefined,
      }).nextActions,
      errorInitPrisma7SourceUnavailable({
        packageName: 'acmedb',
        schemaPath: 'prisma/schema.prisma',
        reason: 'unloadable',
        module: 'acmedb/config',
        cause: 'boom',
      }).nextActions,
    ]).toEqual([
      [
        reinstall,
        again,
        editFileAction(
          'Or write prisma.config.ts by hand, with the defineConfig import the README of acmedb shows.',
        ),
      ],
      [reinstall, again],
    ]);
  });
});
