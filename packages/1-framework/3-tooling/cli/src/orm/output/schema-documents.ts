import { ormOutputTypes } from './registry';
import { outputSchemaFile } from './schema-files';

export interface OutputSchemaDocument {
  readonly file: string;
  readonly document: unknown;
}

function isConstBranch(branch: unknown): branch is { readonly const: string } {
  return (
    typeof branch === 'object' &&
    branch !== null &&
    typeof Reflect.get(branch, 'const') === 'string' &&
    Object.keys(branch).every((key) => key === 'const' || key === 'description')
  );
}

/**
 * arktype writes a described closed set as `anyOf` of `const` branches; ADR 0008 writes every closed set as an
 * `enum`, so this folds each such `anyOf` into `{ enum, description }`.
 */
function closedSetsAsEnums(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(closedSetsAsEnums);
  }
  if (typeof node !== 'object' || node === null) {
    return node;
  }
  return objectWithEnums(node);
}

function objectWithEnums(node: object): Record<string, unknown> {
  const entries = Object.entries(node);
  const anyOf: unknown = Reflect.get(node, 'anyOf');
  if (Array.isArray(anyOf) && anyOf.length > 0 && anyOf.every(isConstBranch)) {
    const rest = entries.filter(([key]) => key !== 'anyOf');
    return Object.fromEntries([
      ['enum', anyOf.map((branch) => branch.const)],
      ...rest.map(([key, value]) => [key, closedSetsAsEnums(value)]),
    ]);
  }
  return Object.fromEntries(entries.map(([key, value]) => [key, closedSetsAsEnums(value)]));
}

/** Each result command's JSON Schema, as `scripts/write-output-schemas.ts` writes it to `output-schemas/`. */
export function outputSchemaDocuments(): readonly OutputSchemaDocument[] {
  return Object.entries(ormOutputTypes)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([commandPath, outputType]) => {
      const { $schema, ...schema } = outputType.toJsonSchema();
      return {
        file: outputSchemaFile(commandPath),
        document: {
          $schema,
          title: `The result of prisma ${commandPath} --json`,
          ...objectWithEnums(schema),
        },
      };
    });
}
