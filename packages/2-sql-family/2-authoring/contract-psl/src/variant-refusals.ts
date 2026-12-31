import {
  diagnosticSource,
  type FieldSymbol,
  type ModelSymbol,
  nodePslSpan,
  nodeSourceText,
  type PslDiagnostic,
} from '@internal/psl-parser';
import type { PslSources } from '@internal/psl-parser/syntax';
import { indexColumnName } from '@internal/sql-contract/index-naming';
import { sameSqlFieldElementType, sameSqlFieldType } from '@internal/sql-contract/validators';
import type { ModelNode } from '@internal/sql-contract-ts/contract-builder';
import { modelFieldType, sameForeignKeyNode } from '@internal/sql-contract-ts/family-wiring';
import { canonicalStringify } from '@internal/utils/canonical-stringify';
import { getAttribute } from './psl-attribute-parsing';

/** Where the schema writes a constraint, index or relation of a model, and the attribute that writes it. */
export interface WrittenSite {
  readonly label: string;
  readonly location: ReturnType<ReturnType<typeof diagnosticSource>['at']>;
}

/** A model declaring `@@base`, with its base, as the refusals below read them. */
export interface VariantDeclaration {
  readonly variant: ModelSymbol;
  readonly variantNode: ModelNode;
  readonly base: ModelSymbol;
  readonly baseNode: ModelNode;
  /** The variant has no `@@map`, so it shares its base's table. */
  readonly sharesTable: boolean;
}

export interface VariantRefusals {
  readonly diagnostics: readonly PslDiagnostic[];
  /** The variants refused here, whose shared-table refusals would only repeat the problem. */
  readonly refusedVariants: ReadonlySet<ModelSymbol>;
  /** The fields each variant restates exactly as its base declares them, which the variant inherits and so does not declare again. */
  readonly restatedFields: ReadonlyMap<ModelSymbol, ReadonlySet<string>>;
}

type ModelField = ModelNode['fields'][number];

/**
 * Refuses the variants whose storage the contract cannot honour: a field that restates a base field differently, or a relation field the base has; on the base's table, a field on a column a base field maps, a column that two variants give different types, `autoincrement()`, and a generated value; and a table of its own when the base has no primary key to join it on, or when a field of another name is stored in the column of that key. A field restated exactly as the base declares it is accepted, as MongoDB accepts it, and reported in `restatedFields`. Variants are read in the order given, so a type conflict is reported at the later variant's field.
 */
export function variantRefusals(
  declarations: readonly VariantDeclaration[],
  sources: PslSources,
  siteOf: (node: object) => WrittenSite | undefined,
  models: readonly ModelNode[],
): VariantRefusals {
  const diagnostics: PslDiagnostic[] = [];
  const refusedVariants = new Set<ModelSymbol>();
  const restatedFields = new Map<ModelSymbol, ReadonlySet<string>>();
  const sharedColumns = new Map<
    ModelSymbol,
    Map<string, { readonly variant: ModelSymbol; readonly field: ModelField }>
  >();
  const at = (field: FieldSymbol, span = field.span) =>
    diagnosticSource(sources, field.node.syntax).at(span);
  const refuse = (variant: ModelSymbol, diagnostic: PslDiagnostic) => {
    diagnostics.push(diagnostic);
    refusedVariants.add(variant);
  };

  for (const { variant, variantNode, base, baseNode, sharesTable } of declarations) {
    const restated = new Set<string>();
    restatedFields.set(variant, restated);
    for (const field of Object.values(variant.fields)) {
      if (!Object.hasOwn(base.fields, field.name)) continue;
      const own = variantNode.fields.find((candidate) => candidate.fieldName === field.name);
      const inherited = baseNode.fields.find((candidate) => candidate.fieldName === field.name);
      if (own === undefined || inherited === undefined) {
        const restates =
          inherited !== undefined
            ? `restates field "${field.name}" of base model "${base.name}" as a relation`
            : own !== undefined
              ? `restates relation field "${field.name}" of base model "${base.name}" as a scalar field`
              : `restates relation field "${field.name}" of base model "${base.name}"`;
        refuse(variant, {
          code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
          message: `Field "${variant.name}.${field.name}" ${restates}. A variant inherits its base's fields and relations; remove "${field.name}" from "${variant.name}", or give it another name.`,
          ...at(field),
        });
        continue;
      }
      const differences = restatementDifferences(own, inherited);
      if (differences.length === 0) {
        restated.add(field.name);
        continue;
      }
      refuse(variant, {
        code: 'PSL_VARIANT_FIELD_DIFFERS_FROM_BASE',
        message: `Field "${variant.name}.${field.name}" restates field "${field.name}" of base model "${base.name}" with a different ${differences.join(' and ')}. A variant's rows hold its base's fields, so declare it exactly as the base does, or remove it from the variant.`,
        ...at(field),
      });
    }

    if (!sharesTable) {
      const baseKey = baseNode.id?.columns ?? [];
      for (const field of variantNode.fields) {
        const symbol = variant.fields[field.fieldName];
        if (symbol === undefined || Object.hasOwn(base.fields, field.fieldName)) continue;
        if (!baseKey.includes(field.columnName)) continue;
        const keyField = baseNode.fields.find(
          (candidate) => candidate.columnName === field.columnName,
        );
        if (keyField === undefined) continue;
        refuse(variant, {
          code: 'PSL_DUPLICATE_STORED_NAME',
          message: `Fields "${base.name}.${keyField.fieldName}" and "${variant.name}.${field.fieldName}" are both stored in column "${field.columnName}". "${variant.name}" inherits "${keyField.fieldName}", the key of its base model "${base.name}", and its table gets that column to join on. Remove "${field.fieldName}" from "${variant.name}", or give it its own column with @map.`,
          ...at(symbol),
        });
      }
      for (const refusal of usesOfRestatedFields(variantNode, baseNode, restated)) {
        const symbol = variant.fields[refusal.fieldName];
        if (symbol === undefined) continue;
        const site = siteOf(refusal.node);
        const listedBy = site === undefined ? `its ${refusal.what}` : `its ${site.label}`;
        refuse(variant, {
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message: `Field "${variant.name}.${refusal.fieldName}" restates field "${refusal.fieldName}" of base model "${base.name}", so "${variant.name}" inherits it, but ${listedBy} uses it, and ${refusal.what === 'relation' ? 'a relation of a variant cannot use a field it inherits yet' : `the table of "${variant.name}" has no column for an inherited field`}. Declare the ${refusal.what} on "${base.name}", or use a field of "${variant.name}" of its own.`,
          ...(site?.location ?? at(symbol)),
        });
      }
      if (baseNode.id === undefined || baseNode.id.columns.length === 0) {
        const map = getAttribute(variant.attributes, 'map');
        refuse(variant, {
          code: 'PSL_VARIANT_TABLE_NEEDS_BASE_KEY',
          message: `Model "${variant.name}" has a table of its own, joined to its base model "${base.name}" by the primary key of "${base.name}", but "${base.name}" has no @id or @@id. Give "${base.name}" a primary key, or remove @@map from "${variant.name}" to store it in the table of "${base.name}".`,
          ...diagnosticSource(sources, variant.node.syntax).at(
            map === undefined ? variant.span : nodePslSpan(map.node.syntax, sources),
          ),
        });
      }
      continue;
    }

    const restatedRelations = refusedVariants.has(variant)
      ? []
      : relationsRestatingBaseForeignKeys(variantNode, baseNode, restated);
    for (const refusal of restatedRelations) {
      const symbol = variant.fields[refusal.fieldName];
      if (symbol === undefined) continue;
      diagnostics.push({
        code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
        message: `Field "${variant.name}.${refusal.fieldName}" restates field "${refusal.fieldName}" of base model "${base.name}", so "${variant.name}" inherits it, but its relation uses it, and "${base.name}" already declares that relation's foreign key. Declare the relation on "${base.name}", or use a field of "${variant.name}" of its own.`,
        ...(siteOf(refusal.node)?.location ?? at(symbol)),
      });
    }

    const baseFieldOfColumn = new Map(
      baseNode.fields.map((field) => [field.columnName, field.fieldName]),
    );
    const claimed = sharedColumns.get(base) ?? new Map();
    sharedColumns.set(base, claimed);
    for (const field of variantNode.fields) {
      const symbol = variant.fields[field.fieldName];
      if (symbol === undefined || Object.hasOwn(base.fields, field.fieldName)) continue;
      const baseField = baseFieldOfColumn.get(field.columnName);
      if (baseField !== undefined) {
        refuse(variant, {
          code: 'PSL_DUPLICATE_STORED_NAME',
          message: `Fields "${base.name}.${baseField}" and "${variant.name}.${field.fieldName}" are both stored in column "${field.columnName}", and "${variant.name}" shares the table of its base model "${base.name}" (single-table inheritance), so its rows hold the base's fields too. Give each field its own column with @map.`,
          ...at(symbol),
        });
        continue;
      }
      if (field.default?.kind === 'function' && field.default.expression === 'autoincrement()') {
        const written = getAttribute(symbol.attributes, 'default');
        refuse(variant, {
          code: 'PSL_VARIANT_SHARED_AUTOINCREMENT',
          message: `Field "${variant.name}.${field.fieldName}" uses @default(autoincrement()), but "${variant.name}" shares the table of its base model "${base.name}" (single-table inheritance), where its column holds null for the rows of other variants, and a column filled from a sequence cannot. Declare the field on "${base.name}", or give "${variant.name}" a table of its own with @@map.`,
          ...at(symbol, written?.span ?? symbol.span),
        });
      }
      if (field.executionDefaults !== undefined) {
        refuse(variant, {
          code: 'PSL_GENERATOR_ON_VARIANT_FIELD',
          message: `Field "${variant.name}.${field.fieldName}" generates a value, but "${variant.name}" shares the table of its base model "${base.name}" (single-table inheritance), where a generated value is written to the rows of every variant. Declare the field on "${base.name}", or give "${variant.name}" a table of its own with @@map.`,
          ...at(symbol),
        });
      }
      const earlier = claimed.get(field.columnName);
      if (earlier === undefined) {
        claimed.set(field.columnName, { variant, field });
        continue;
      }
      if (sameSqlFieldType(modelFieldType(earlier.field), modelFieldType(field))) continue;
      refuse(variant, {
        code: 'PSL_VARIANT_COLUMN_TYPE_CONFLICT',
        message: `Field "${variant.name}.${field.fieldName}" maps column "${field.columnName}" as ${writtenType(symbol, sources)}, but field "${earlier.variant.name}.${earlier.field.fieldName}" maps it as ${writtenTypeOf(earlier.variant, earlier.field.fieldName, sources)}. "${earlier.variant.name}" and "${variant.name}" share the table of "${base.name}" (single-table inheritance), and a column has one type. Give one of the fields a column of its own with @map, or give both the same type.`,
        ...at(symbol),
      });
    }
  }

  for (const { variant, variantNode, base, baseNode } of declarations) {
    const restated = restatedFields.get(variant);
    if (restated === undefined || restated.size === 0) continue;
    const fieldOfColumn = new Map(
      variantNode.fields
        .filter((field) => restated.has(field.fieldName))
        .map((field) => [field.columnName, field.fieldName]),
    );
    for (const model of models) {
      for (const foreignKey of model.foreignKeys ?? []) {
        const { references } = foreignKey;
        if (
          references.spaceId !== undefined ||
          references.model !== variantNode.modelName ||
          (references.namespaceId ?? variantNode.namespaceId) !== variantNode.namespaceId
        ) {
          continue;
        }
        const column = references.columns.find((candidate) => fieldOfColumn.has(candidate));
        const fieldName = column === undefined ? undefined : fieldOfColumn.get(column);
        const site = siteOf(foreignKey);
        if (fieldName === undefined || site === undefined) continue;
        const baseField = baseNode.fields.find((field) => field.fieldName === fieldName);
        diagnostics.push({
          code: 'PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD',
          message: `A relation of "${model.modelName}" references field "${variant.name}.${fieldName}", which "${variant.name}" restates exactly and so inherits from its base model "${base.name}". A relation cannot reference a field a variant inherits yet; reference "${base.name}.${baseField?.fieldName ?? fieldName}" instead.`,
          ...site.location,
        });
      }
    }
  }

  return { diagnostics, refusedVariants, restatedFields };
}

/** A field's type as the schema writes it, without the `?` of an optional field, which does not change the column's type. */
function writtenType(field: FieldSymbol, sources: PslSources): string {
  const annotation = field.node.typeAnnotation();
  const written =
    annotation === undefined ? field.typeName : nodeSourceText(annotation, { sources });
  return `"${written.replace(/\?$/, '')}"`;
}

function writtenTypeOf(model: ModelSymbol, fieldName: string, sources: PslSources): string {
  const field = model.fields[fieldName];
  return field === undefined ? `"${fieldName}"` : writtenType(field, sources);
}

/**
 * The foreign keys of a variant that shares its base's table and uses a field it restates exactly, where the base declares the same foreign key. The table merge keeps such a foreign key once, but the variant inherits the field, so its relation has no field to join on. A foreign key that differs from the base's is left to the table merge, which refuses it as a conflict.
 */
function relationsRestatingBaseForeignKeys(
  variant: ModelNode,
  base: ModelNode,
  restated: ReadonlySet<string>,
): readonly RestatedFieldUse[] {
  const fieldOfColumn = new Map(
    variant.fields
      .filter((field) => restated.has(field.fieldName))
      .map((field) => [field.columnName, field.fieldName]),
  );
  return (variant.foreignKeys ?? []).flatMap((foreignKey) => {
    const column = foreignKey.columns.find((candidate) => fieldOfColumn.has(candidate));
    const fieldName = column === undefined ? undefined : fieldOfColumn.get(column);
    return fieldName !== undefined &&
      (base.foreignKeys ?? []).some((baseKey) => sameForeignKeyNode(baseKey, foreignKey))
      ? [{ fieldName, what: 'relation', node: foreignKey }]
      : [];
  });
}

interface RestatedFieldUse {
  readonly fieldName: string;
  readonly what: string;
  readonly node: object;
}

/** The primary key beyond the base's join key, uniques, indexes and foreign keys of a variant with a table of its own that use a field it restates, which its table has no column for. The base's key columns are left out, since the variant's table gets them back to join on, except in a foreign key: it comes from a relation, which has no field of the variant to join on. */
function usesOfRestatedFields(
  variant: ModelNode,
  base: ModelNode,
  restated: ReadonlySet<string>,
): readonly RestatedFieldUse[] {
  const joinKey = new Set(base.id?.columns ?? []);
  const fieldOfColumn = new Map(
    variant.fields
      .filter((field) => restated.has(field.fieldName))
      .map((field) => [field.columnName, field.fieldName]),
  );
  const outsideJoinKey = (columns: readonly string[]) =>
    columns.filter((column) => !joinKey.has(column));
  const uses: RestatedFieldUse[] = [];
  const check = (node: object, what: string, columns: readonly string[]) => {
    const used = columns.find((column) => fieldOfColumn.has(column));
    const fieldName = used === undefined ? undefined : fieldOfColumn.get(used);
    if (fieldName !== undefined) uses.push({ fieldName, what, node });
  };
  if (variant.id !== undefined) {
    check(variant.id, 'primary key', outsideJoinKey(variant.id.columns));
  }
  for (const unique of variant.uniques ?? []) {
    check(unique, 'unique constraint', outsideJoinKey(unique.columns));
  }
  for (const index of variant.indexes ?? []) {
    check(index, 'index', outsideJoinKey((index.columns ?? []).map(indexColumnName)));
  }
  for (const foreignKey of variant.foreignKeys ?? []) {
    check(foreignKey, 'relation', foreignKey.columns);
  }
  return uses;
}

/** A variant's fields without those it restates exactly as its base declares them. */
export function withoutRestatedFields(
  model: ModelNode,
  restated: ReadonlySet<string> | undefined,
): ModelNode['fields'] {
  return restated === undefined || restated.size === 0
    ? model.fields
    : model.fields.filter((field) => !restated.has(field.fieldName));
}

function restatementDifferences(own: ModelField, inherited: ModelField): readonly string[] {
  const differences: string[] = [];
  if (own.columnName !== inherited.columnName) differences.push('@map');
  if (!sameSqlFieldElementType(modelFieldType(own), modelFieldType(inherited))) {
    differences.push('type');
  }
  if (own.nullable !== inherited.nullable) differences.push('optionality');
  if (
    canonicalStringify([own.many === true, own.elementNullable === true]) !==
    canonicalStringify([inherited.many === true, inherited.elementNullable === true])
  ) {
    differences.push('list shape');
  }
  if (
    canonicalStringify([own.default ?? null, own.executionDefaults ?? null]) !==
    canonicalStringify([inherited.default ?? null, inherited.executionDefaults ?? null])
  ) {
    differences.push('default');
  }
  return differences;
}
