import { ormConfigSection } from '@internal/config-loader';
import { ifDefined } from '@internal/utils/defined';
import type { Block, Presentations } from '@prisma/cli-engine';
import { positional } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import type { RefSetResult } from '../../control-api/operations/ref';
import { executeRefSetCommand } from '../../control-api/operations/ref';
import { RECORDED_CONTRACT_REF_FORMS } from '../../utils/contract-ref-forms';
import { cliInvocation } from '../../utils/printed-command';
import { defineOrmCommand } from '../define-command';
import { skippedDataMigrationDiagnostic } from '../migration/skipped-data-migration';
import { normalizeError } from '../normalize-error';
import type { MigrationRefSetOutput } from '../output/ref';
import { outputSchemaSpecifier } from '../output/schema-files';
import { refOf } from '../output/shapes';

function setPresentations(document: RefSetResult, output: MigrationRefSetOutput): Presentations {
  return {
    stdout: () => [[document.hash]],
    next: () => [],
    human: (): readonly Block[] => [
      {
        kind: 'summary',
        status: 'ok',
        text: [
          { text: 'Set ref "' },
          { text: document.ref, tone: 'ref' },
          { text: '" → ' },
          { text: document.hash, tone: 'identifier' },
        ],
      },
      ...(document.fromRef === undefined || document.addedInvariants.length === 0
        ? []
        : [
            {
              kind: 'summary' as const,
              status: 'info' as const,
              text: `Added the invariants ${document.fromRef} requires: ${document.addedInvariants.join(', ')}.`,
            },
          ]),
    ],
    json: () => output,
  };
}

export function createRefSetCommand(execute: typeof executeRefSetCommand = executeRefSetCommand) {
  return defineOrmCommand({
    help: {
      summary: 'Point a ref at a contract',
      description:
        'Writes migrations/app/refs/<name>.json so a logical environment name\n' +
        'resolves to a contract hash. The contract is given as a hash or prefix,\n' +
        'another ref name, a migration directory name or path, or <dir>^ for that\n' +
        "migration's source contract. Offline — the contract must already be a\n" +
        'node of the on-disk migration graph, with its snapshot present.\n\n' +
        "Given another ref, it promotes: the ref takes the other ref's contract and\n" +
        'also requires every invariant the other ref requires, so no data change\n' +
        'either ref requires is dropped. The ref keeps its own policies.',
      examples: [
        'migration ref set staging 4cb4256',
        'migration ref set production 20260101T1000_add_user',
        'migration ref set production migrations/app/20260101T1000_add_user',
        'migration ref set staging production --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('migration ref set'),
    args: {
      positionals: {
        name: positional.string({
          brief: 'Ref name (e.g. staging, production)',
          placeholder: 'name',
        }),
        contract: positional.string({
          brief: `Contract reference (${RECORDED_CONTRACT_REF_FORMS})`,
          placeholder: 'contract',
        }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const result = await execute(args.positionals.name, args.positionals.contract, {
        config: ctx.config,
        cwd: ctx.cwd,
      });
      if (!result.ok) {
        return notOk(normalizeError(result.failure));
      }
      const { ref, hash, invariants, policies, addedInvariants, skippedDataMigration } =
        result.value;
      const output: MigrationRefSetOutput = {
        ref: refOf({ name: ref, hash, invariants, ...ifDefined('policies', policies) }),
        addedInvariants: [...addedInvariants],
      };
      const diagnostics =
        skippedDataMigration === undefined
          ? undefined
          : [
              skippedDataMigrationDiagnostic(skippedDataMigration, {
                refName: ref,
                invocation: cliInvocation(ctx, undefined),
                deploy: { kind: 'ref-set' },
              }),
            ];
      return ok(
        ctx.present(
          { data: output, ...ifDefined('diagnostics', diagnostics) },
          setPresentations(result.value, output),
        ),
      );
    },
  });
}

export const refSetCommand = createRefSetCommand();
