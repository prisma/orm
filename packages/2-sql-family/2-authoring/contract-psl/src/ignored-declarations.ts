import type { ModelSymbol, PslDiagnosticCollector } from '@internal/psl-parser';
import { diagnosticSource } from '@internal/psl-parser';
import type { PslSources } from '@internal/psl-parser/syntax';
import type { ColumnNode, ModelNode, TableNode } from '@internal/sql-contract-ts/contract-builder';
import { invariant } from '@internal/utils/assertions';
import { getAttribute } from './psl-attribute-parsing';
import { type ModelNamespaceEntry, modelCoordinateKey } from './psl-field-resolution';

export function ignoredModel(model: ModelSymbol): boolean {
  return getAttribute(model.attributes, 'ignore') !== undefined;
}

export function ignoredField(model: ModelSymbol, name: string): boolean {
  return (
    ignoredModel(model) ||
    getAttribute(model.fields[name]?.attributes ?? [], 'ignore') !== undefined
  );
}

/** Keep ignored declarations in the storage plane using the same table nodes as TS authoring. */
export function lowerIgnoredDeclarations(input: {
  readonly nodes: readonly ModelNode[];
  readonly declarations: readonly ModelNamespaceEntry[];
  readonly defaultNamespaceId: string;
  readonly sources: PslSources;
  readonly diagnostics: PslDiagnosticCollector;
}): { readonly models: ModelNode[]; readonly tables: TableNode[] } {
  const declarations = new Map(
    input.declarations.map(({ model, namespaceId }) => [
      modelCoordinateKey(namespaceId, model.name),
      model,
    ]),
  );
  const models: ModelNode[] = [];
  const tables: TableNode[] = [];
  for (const node of input.nodes) {
    const namespaceId = node.namespaceId ?? input.defaultNamespaceId;
    const model = declarations.get(modelCoordinateKey(namespaceId, node.modelName));
    invariant(model !== undefined, 'Every lowered model has a PSL declaration');
    const ignored = ignoredModel(model);
    const columns: ColumnNode[] = [];
    const fields = node.fields.filter((field) => {
      if (!ignoredField(model, field.fieldName)) return true;
      const symbol = model.fields[field.fieldName];
      const source = diagnosticSource(input.sources, symbol?.node.syntax ?? model.node.syntax);
      const refuse = (message: string) =>
        input.diagnostics.push({
          code: 'PSL_INVALID_IGNORE',
          message: `Ignored field "${model.name}.${field.fieldName}" ${message}`,
          ...source.at(symbol?.span ?? model.span),
        });
      if (field.executionDefaults !== undefined) {
        refuse(
          'cannot own a client default because it has no client field. Use a database @default instead.',
        );
      }
      if ('valueObjectName' in field) {
        refuse(
          'cannot be typed by a value object. Declare its physical scalar type and checks explicitly.',
        );
      }
      if (!ignored && node.id?.columns.includes(field.columnName)) {
        refuse(
          'cannot be part of a client model primary key. Ignore the whole model to retain a storage-only key.',
        );
      }
      const { fieldName: _fieldName, executionDefaults: _executionDefaults, ...column } = field;
      columns.push(column);
      return false;
    });
    if (
      ignored &&
      (node.base !== undefined || node.discriminator !== undefined || node.variants !== undefined)
    ) {
      input.diagnostics.push({
        code: 'PSL_INVALID_IGNORE',
        message: `Ignored model "${model.name}" cannot participate in client polymorphism. Declare its physical storage explicitly.`,
        ...diagnosticSource(input.sources, model.node.syntax).at(model.span),
      });
    }
    const foreignKeys = node.foreignKeys?.map((foreignKey) => {
      const reference = foreignKey.references;
      const target =
        reference.model === undefined || reference.spaceId !== undefined
          ? undefined
          : declarations.get(
              modelCoordinateKey(reference.namespaceId ?? namespaceId, reference.model),
            );
      if (target === undefined || !ignoredModel(target)) return foreignKey;
      const { model: _model, spaceId: _spaceId, ...physicalReference } = reference;
      return { ...foreignKey, references: physicalReference };
    });
    if (ignored) {
      const {
        modelName: _modelName,
        fields: _fields,
        relations: _relations,
        base: _base,
        discriminator: _discriminator,
        variants: _variants,
        sharesBaseTable: _sharesBaseTable,
        ...table
      } = node;
      tables.push({ ...table, columns, ...(foreignKeys === undefined ? {} : { foreignKeys }) });
    } else {
      models.push({ ...node, fields, ...(foreignKeys === undefined ? {} : { foreignKeys }) });
      // Shared-table variant columns have already been materialized on the base.
      // A table node using the variant's authoring name would create an extra table.
      if (columns.length > 0 && node.sharesBaseTable !== true) {
        tables.push({ namespaceId, tableName: node.tableName, columns });
      }
    }
  }
  return { models, tables };
}
