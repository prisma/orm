import { ormConfigSection } from '@internal/config-loader';
import type { Block, Presentations } from '@prisma/cli-engine';
import { noDataLines, positional } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import type { RefDeleteResult } from '../../control-api/operations/ref';
import { executeRefDeleteCommand } from '../../control-api/operations/ref';
import { defineOrmCommand } from '../define-command';
import { normalizeError } from '../normalize-error';
import type { MigrationRefDeleteOutput } from '../output/ref';
import { outputSchemaSpecifier } from '../output/schema-files';

function deletePresentations(
  document: RefDeleteResult,
  output: MigrationRefDeleteOutput,
): Presentations {
  return {
    stdout: noDataLines('Deleting a ref has no data; the exit code says whether it worked.'),
    next: () => [],
    human: (): readonly Block[] => [
      {
        kind: 'summary',
        status: 'ok',
        text: [{ text: 'Deleted ref "' }, { text: document.ref, tone: 'ref' }, { text: '"' }],
      },
    ],
    json: () => output,
  };
}

export function createRefDeleteCommand(
  execute: typeof executeRefDeleteCommand = executeRefDeleteCommand,
) {
  return defineOrmCommand({
    help: {
      summary: 'Delete a ref',
      description:
        'Removes migrations/app/refs/<name>.json. The contract the ref pointed at\n' +
        'is untouched: a ref is a pointer, and its target survives the deletion.',
      examples: ['migration ref delete staging', 'migration ref delete staging --json'],
    },
    outputSchema: outputSchemaSpecifier('migration ref delete'),
    args: {
      positionals: {
        name: positional.string({ brief: 'Ref name to delete', placeholder: 'name' }),
      },
    },
    needs: { config: ormConfigSection },
    handler: async (args, ctx) => {
      const result = await execute(args.positionals.name, {
        config: ctx.config,
        cwd: ctx.cwd,
      });
      if (!result.ok) {
        return notOk(normalizeError(result.failure));
      }
      const output: MigrationRefDeleteOutput = { ref: { name: result.value.ref } };
      return ok(ctx.present({ data: output }, deletePresentations(result.value, output)));
    },
  });
}

export const refDeleteCommand = createRefDeleteCommand();
