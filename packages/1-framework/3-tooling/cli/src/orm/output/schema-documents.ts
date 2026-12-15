import { ormOutputTypes } from './registry';
import { outputSchemaFile } from './schema-files';

export interface OutputSchemaDocument {
  readonly file: string;
  readonly document: unknown;
}

/** Each result command's JSON Schema, as `scripts/write-output-schemas.ts` writes it to `output-schemas/`. */
export function outputSchemaDocuments(): readonly OutputSchemaDocument[] {
  return Object.entries(ormOutputTypes)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([commandPath, outputType]) => {
      const { $schema, ...schema } = outputType.toJsonSchema();
      return {
        file: outputSchemaFile(commandPath),
        document: { $schema, title: `The result of prisma ${commandPath} --json`, ...schema },
      };
    });
}
