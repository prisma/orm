import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { createControlClient } from '../../src/control-api/client';
import { createOrmCommands } from '../../src/orm/family';
import { ormOutputTypes } from '../../src/orm/output/registry';
import { outputSchemaDocuments } from '../../src/orm/output/schema-documents';
import { outputSchemaSpecifier } from '../../src/orm/output/schema-files';

const schemaDir = join(import.meta.dirname, '../../output-schemas');

describe('result schemas', () => {
  it('match the committed files; run `pnpm --filter @internal/cli schemas:write` after changing a result type', () => {
    const committed = Object.fromEntries(
      readdirSync(schemaDir).map((file) => [
        file,
        JSON.parse(readFileSync(join(schemaDir, file), 'utf8')),
      ]),
    );

    expect(committed).toEqual(
      Object.fromEntries(outputSchemaDocuments().map(({ file, document }) => [file, document])),
    );
  });

  it('exist for every result command, each declaring its own under the path the toolchain publishes', () => {
    const resultCommands = Object.entries(createOrmCommands(createControlClient)).filter(
      ([, command]) => Reflect.get(command, 'kind') === 'result-command',
    );

    expect(
      Object.fromEntries(
        resultCommands.map(([path, command]) => [path, Reflect.get(command, 'outputSchema')]),
      ),
    ).toEqual(
      Object.fromEntries(
        Object.keys(ormOutputTypes).map((path) => [path, outputSchemaSpecifier(path)]),
      ),
    );
  });
});
