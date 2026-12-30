import { ormConfigSection } from '@internal/config-loader';
import { positional } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { executeRefInvariantDelete } from '../../../control-api/operations/ref-invariants';
import { defineOrmCommand } from '../../define-command';
import { normalizeError } from '../../normalize-error';
import type { MigrationRefInvariantDeleteOutput } from '../../output/ref';
import { outputSchemaSpecifier } from '../../output/schema-files';
import { invariantIdsPositional, refPositional } from '../positionals';
import { editPresentations } from './presentation';

export function createRefInvariantDeleteCommand(
  execute: typeof executeRefInvariantDelete = executeRefInvariantDelete,
) {
  return defineOrmCommand({
    help: {
      summary: 'Delete invariants a ref requires',
      description:
        'Deletes ids from the invariants field of migrations/app/refs/<ref>.json. A\n' +
        'deploy to the ref then no longer requires a route that runs those data\n' +
        'changes. It never connects to a database.\n\n' +
        'A refused deploy is not a reason to delete an id. The ref requires it so\n' +
        'that every database reaching the ref has had that data change.',
      examples: [
        'migration ref invariant delete production backfill-user-fone',
        'migration ref invariant delete staging split-user-name --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('migration ref invariant delete'),
    args: {
      positionals: {
        ref: positional.string(refPositional),
        ids: positional.variadic(invariantIdsPositional),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const ref = args.positionals.ref;
      const result = await execute(ref, args.positionals.ids, {
        config: ctx.config,
        cwd: ctx.cwd,
      });
      if (!result.ok) return notOk(normalizeError(result.failure));
      const edit = result.value;
      const output: MigrationRefInvariantDeleteOutput = {
        ref: { name: ref },
        invariants: [...edit.invariants],
        deleted: [...edit.changed],
      };
      return ok(
        ctx.present(
          { data: output },
          editPresentations(edit, output, ctx.cwd, {
            changed: 'no longer requires these invariants',
            nothingChanged: 'requires none of these invariants',
            unchanged: 'Not required, so not deleted',
            closing: `No database was changed. A deploy to ${ref} no longer requires a route that runs these data changes.`,
          }),
        ),
      );
    },
  });
}

export const refInvariantDeleteCommand = createRefInvariantDeleteCommand();
