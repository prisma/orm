import { ormConfigSection } from '@internal/config-loader';
import { positional } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { executeRefInvariantAdd } from '../../../control-api/operations/ref-invariants';
import { defineOrmCommand } from '../../define-command';
import { normalizeError } from '../../normalize-error';
import type { MigrationRefInvariantAddOutput } from '../../output/ref';
import { outputSchemaSpecifier } from '../../output/schema-files';
import { invariantIdsPositional, refPositional } from '../positionals';
import { editPresentations } from './presentation';

export function createRefInvariantAddCommand(
  execute: typeof executeRefInvariantAdd = executeRefInvariantAdd,
) {
  return defineOrmCommand({
    help: {
      summary: 'Add invariants a ref requires',
      description:
        'Adds ids to the invariants field of migrations/app/refs/<ref>.json, sorted.\n' +
        'Each id must be the invariantId of a dataTransform in a migration on disk;\n' +
        'a migration provides it once its migration.ts has been run with node. A\n' +
        'deploy to the ref then takes a route that runs each data change the\n' +
        'database has not had. It never connects to a database.',
      examples: [
        'migration ref invariant add production backfill-user-phone',
        'migration ref invariant add staging backfill-user-phone split-user-name --json',
      ],
    },
    outputSchema: outputSchemaSpecifier('migration ref invariant add'),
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
      const output: MigrationRefInvariantAddOutput = {
        ref: { name: ref },
        invariants: [...edit.invariants],
        added: [...edit.changed],
      };
      return ok(
        ctx.present(
          { data: output },
          editPresentations(edit, output, ctx.cwd, {
            changed: 'now requires these invariants',
            nothingChanged: 'already requires these invariants',
            unchanged: 'Already required',
            closing: `No database was changed. A deploy to ${ref} takes a route that runs each data change the database has not had.`,
          }),
        ),
      );
    },
  });
}

export const refInvariantAddCommand = createRefInvariantAddCommand();
