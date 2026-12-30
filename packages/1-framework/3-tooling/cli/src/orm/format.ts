import { ormConfigSection } from '@internal/config-loader';
import type { Block, Presentations } from '@prisma/cli-engine';
import { notOk, ok } from '@prisma/cli-engine/protocol';
import { relative } from 'pathe';
import type { FormatOperationResult } from '../control-api/operations/format';
import { executeFormat } from '../control-api/operations/format';
import { defineOrmCommand } from './define-command';
import { normalizeError } from './normalize-error';
import { outputSchemaSpecifier } from './output/schema-files';

const NOTHING_TO_FORMAT = 'Nothing to format (contract source is not PSL).';

function formattedBlock(path: string, cwd: string): Block {
  return {
    kind: 'summary',
    status: 'ok',
    text: [{ text: 'Formatted ' }, { text: relative(cwd, path), tone: 'identifier' }],
  };
}

function formatPresentations(document: FormatOperationResult, cwd: string): Presentations {
  return {
    stdout: () =>
      document.formatted
        ? document.paths.map((path) => relative(cwd, path)).map((value) => [value])
        : [],
    next: () => [],
    human: (): readonly Block[] =>
      document.formatted
        ? document.paths.map((path) => formattedBlock(path, cwd))
        : [{ kind: 'summary', status: 'info', text: NOTHING_TO_FORMAT }],
    json: () => document,
  };
}

export function createFormatCommand(execute: typeof executeFormat = executeFormat) {
  return defineOrmCommand({
    help: {
      summary: 'Format your PSL contract source',
      description:
        'Formats every file matched by the PSL contract source declared in your\n' +
        'config (contract.source.inputs) in place. Only runs when\n' +
        "contract.source.format is 'psl'; a TypeScript or unset source is left\n" +
        'untouched. Indent and newline are read from the optional formatter config\n' +
        'section, defaulting to two spaces and LF newlines on every system.',
      examples: ['contract format', 'contract format --json'],
    },
    outputSchema: outputSchemaSpecifier('contract format'),
    needs: { config: ormConfigSection },
    handler: async (_args, ctx) => {
      const result = await execute({ config: ctx.config, cwd: ctx.cwd });
      if (!result.ok) {
        return notOk(normalizeError(result.failure));
      }
      return ok(ctx.present({ data: result.value }, formatPresentations(result.value, ctx.cwd)));
    },
  });
}

export const formatCommand = createFormatCommand();
