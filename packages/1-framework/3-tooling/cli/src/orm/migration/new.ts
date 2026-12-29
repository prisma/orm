import { ormConfigSection } from '@internal/config-loader';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations } from '@prisma/cli-engine';
import { flag } from '@prisma/cli-engine';
import type { NextAction } from '@prisma/cli-engine/protocol';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { join, resolve } from 'pathe';
import type { MigrationNewResult } from '../../control-api/operations/migration-new';
import { executeMigrationNewCommand } from '../../control-api/operations/migration-new';
import type { CreateControlClient } from '../../control-api/types';
import { RECORDED_OR_EMPTY_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
import { runCommandAction } from '../../utils/next-actions';
import { type CliInvocation, cliInvocation, selfEmitCommand } from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { normalizeError } from '../normalize-error';
import type { MigrationNewOutput } from '../output/migration';
import { outputSchemaSpecifier } from '../output/schema-files';
import { appMigrationsDirFor, contractPathFor, displayPath } from './paths';

function newPresentations(inputs: {
  readonly document: MigrationNewResult;
  readonly output: MigrationNewOutput;
  readonly contractPath: string;
  readonly appMigrationsRelative: string;
  readonly invocation: CliInvocation;
}): Presentations {
  const { document } = inputs;
  const migrationTs = join(document.dir, 'migration.ts');
  return {
    stdout: () => [[document.dir]],
    human: (): readonly Block[] => [
      {
        kind: 'fields',
        rail: true,
        rows: [
          { label: 'contract', value: inputs.contractPath },
          { label: 'migrations', value: inputs.appMigrationsRelative },
        ],
      },
      { kind: 'summary', status: 'ok', text: document.summary },
      {
        kind: 'fields',
        rows: [
          {
            label: 'from',
            value:
              document.from === null
                ? [{ text: '(baseline)', tone: 'muted' }]
                : [{ text: document.from, tone: 'identifier' }],
          },
          { label: 'to', value: [{ text: document.to, tone: 'identifier' }] },
        ],
      },
    ],
    json: () => inputs.output,
    next: (): readonly NextAction[] => [
      { kind: 'edit-file', label: `Write the migration body in ${migrationTs}` },
      runCommandAction(
        'Run it to self-emit ops.json and ops.source.json, and attest the package',
        selfEmitCommand(inputs.invocation, resolve(inputs.invocation.cwd, migrationTs)),
      ),
    ],
  };
}

export function createMigrationNewCommand(createClient: CreateControlClient) {
  return defineOrmCommand({
    help: {
      summary: 'Scaffold a new migration for manual authoring',
      description:
        'Creates a migration package with a migration.ts file for manual authoring.\n' +
        'Write the migration body in migration.ts, then run the file with Node, as this\n' +
        'command prints, to self-emit ops.json and ops.source.json, and attest the package.\n' +
        'Offline — does not consult the database.',
      examples: [
        'migration new --name split-name',
        'migration new --name custom-fk --from abc123',
        'migration new --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('migration new'),
    args: {
      flags: {
        name: flag.string({
          brief: 'Migration name (used in directory name)',
          placeholder: 'slug',
        }),
        from: flag.string({
          brief: `Starting contract reference (${RECORDED_OR_EMPTY_CONTRACT_REF_FORMS}); default: the db ref`,
          placeholder: 'contract',
        }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const scaffolded = await executeMigrationNewCommand({
        config: ctx.config,
        cwd: ctx.cwd,
        ...ifDefined('configPath', ctx.configPath),
        ...ifDefined('name', args.flags.name),
        ...ifDefined('from', args.flags.from),
        client: createClient({
          family: ctx.config.family,
          target: ctx.config.target,
          adapter: ctx.config.adapter,
          ...ifDefined('driver', ctx.config.driver),
          extensions: ctx.config.extensions ?? [],
        }),
      });
      if (!scaffolded.ok) {
        return notOk(normalizeError(scaffolded.failure));
      }

      const contractPath = contractPathFor(ctx.config);
      const document = scaffolded.value;
      const output: MigrationNewOutput = {
        path: document.dir,
        ...ifDefined('from', document.from ?? undefined),
        to: document.to,
      };
      return ok(
        ctx.present(
          { data: output },
          newPresentations({
            document,
            output,
            contractPath:
              contractPath === undefined ? '(unset)' : displayPath(contractPath, ctx.cwd),
            appMigrationsRelative: displayPath(appMigrationsDirFor(ctx.config), ctx.cwd),
            invocation: cliInvocation(ctx, undefined),
          }),
        ),
      );
    },
  });
}
