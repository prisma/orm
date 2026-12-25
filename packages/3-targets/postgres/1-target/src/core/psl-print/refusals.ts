import type { AuthoringTypeConstructorCall } from '@internal/framework-components/authoring';
/**
 * Every part of a contract `contract print` cannot write as Prisma 8 PSL that reads back the same,
 * one function per case in the `CONTRACT.PRINT_UNSUPPORTED` list of
 * `docs/reference/error-reference.md`, in the same order. A `refuse…` function that returns `void`
 * checks its input and throws when the case applies; one that returns `never` is called where the
 * printer found the case.
 */

import {
  type Contract,
  type ContractEnum,
  type ContractField,
  type ExecutionMutationDefaultValue,
  type ScalarFieldType,
  UNBOUND_NAMESPACE_ID,
  type ValueObjectReference,
} from '@internal/contract/types';
import type { GeneratorPhase } from '@internal/framework-components/components';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { isPslIdentifier, NAME_THE_PSL_SOURCE_LOSES } from '@internal/psl-parser';
import { sqlTextsReadBack } from '@internal/sql-contract/sql-expression';
import {
  type ForeignKey,
  type Index,
  nonEmptyTypeParams,
  type SqlStorage,
  StorageColumn,
} from '@internal/sql-contract/types';
import { ifDefined } from '@internal/utils/defined';
import { PG_ENUM_CODEC_ID } from '../codec-ids';
import { postgresError } from '../errors';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import type { PostgresExtension } from '../postgres-extension';
import type { PostgresNativeEnum } from '../postgres-native-enum';
import type { PostgresRlsPolicy } from '../postgres-rls-policy';
import {
  type IndexedModel,
  isVariantLinkForeignKey,
  type ModelWithTable,
  sourcesOf,
  type VariantInfo,
  variantLinkColumns,
} from './contract-model-index';
import type { DerivedCheck } from './model-attributes';

const KEEP_SOURCE = 'Keep authoring this contract in its current source.';

function unsupported(message: string, why: string, fix: string, meta: Record<string, unknown>) {
  return postgresError('CONTRACT.PRINT_UNSUPPORTED', `contract print: ${message}`, {
    why,
    fix,
    meta,
  });
}

function sameJson(left: unknown, right: unknown): boolean {
  return canonicalizeJson(left) === canonicalizeJson(right);
}

function sameValues(left: readonly unknown[], right: readonly unknown[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

// Column types and defaults

export function refuseColumnWithoutPslType(column: StorageColumn, coordinate: string): never {
  throw unsupported(
    `column ${coordinate} has data type "${column.dataType}" with codec "${column.codecId}", and no PSL type in the configured stack produces that pair.`,
    'A column is written as a PSL type that reads back with its codec and data type, and none of the types the target, adapter and extensions contribute does.',
    'Add the extension that contributes this type to the config, or keep authoring this contract in its current source.',
    { coordinate, dataType: column.dataType, codecId: column.codecId },
  );
}

/**
 * Refuses a type constructor call whose arguments no PSL literal writes: an argument that is not a value of a data type, or a value no literal of its data type reads back as.
 */
export function refuseUnwritableTypeArgument(
  call: AuthoringTypeConstructorCall,
  coordinate: string,
): never {
  const written = `${call.path.join('.')}(${call.args.map((arg) => JSON.stringify(arg)).join(', ')})`;
  throw unsupported(
    `column ${coordinate} is written ${written}, and an argument has no PSL literal that reads back as it.`,
    'Each argument of a type constructor is written as a literal of its data type, and contract print writes it only when the literal reads back as the same value.',
    KEEP_SOURCE,
    { coordinate, path: call.path.join('.'), arguments: call.args },
  );
}

export function refuseDefaultOutsideEnum(input: {
  readonly coordinate: string;
  readonly value: unknown;
  readonly pslTypeName: string;
}): never {
  throw unsupported(
    `column ${input.coordinate} defaults to ${JSON.stringify(input.value)}, which is not a member of enum ${input.pslTypeName}.`,
    'A default on a domain enum column is written as the member name, and no member carries this value.',
    'Give the column a default that is one of the enum members, or drop it.',
    { coordinate: input.coordinate, pslTypeName: input.pslTypeName },
  );
}

export function refuseUnwritableEnumMember(input: {
  readonly enumName: string;
  readonly member: string;
  readonly value: unknown;
}): never {
  throw unsupported(
    `enum "${input.enumName}" member "${input.member}" stores ${JSON.stringify(input.value)}, which no Prisma 8 PSL literal of the enum's data type writes.`,
    'Writing the value in any other form would parse, but the PSL source would read it back as a different value.',
    'Type the enum with a codec whose values PSL writes, such as pg/text@1, before printing.',
    { enumName: input.enumName, member: input.member },
  );
}

export function refuseUnwritableLiteralDefault(input: {
  readonly coordinate: string;
  readonly written: string;
  readonly pslTypeName: string;
}): never {
  throw unsupported(
    `column ${input.coordinate} has a default that cannot be written in Prisma 8 PSL: no data type the ${input.pslTypeName} type takes writes ${input.written}.`,
    'Writing the value in any other form would parse, but the PSL source would read it back as a different value.',
    'Replace the default with a database expression default, or drop the default before printing.',
    { coordinate: input.coordinate, pslTypeName: input.pslTypeName },
  );
}

// Generated values

const PHASE_TEXT: Readonly<Record<GeneratorPhase, string>> = {
  onCreate: 'on create',
  onUpdate: 'on update',
};

function describeGenerator(generator: ExecutionMutationDefaultValue | undefined): string {
  if (generator === undefined) return 'no generator';
  const params = generator.params ?? {};
  return Object.keys(params).length === 0
    ? `"${generator.id}"`
    : `"${generator.id}" with params ${canonicalizeJson(params)}`;
}

export function refuseGeneratorOnList(input: {
  readonly coordinate: string;
  readonly phase: GeneratorPhase;
  readonly generatorId: string;
}): never {
  throw unsupported(
    `column ${input.coordinate} is a list and generates "${input.generatorId}" ${PHASE_TEXT[input.phase]}, which cannot be written in Prisma 8 PSL.`,
    'Prisma 8 PSL refuses `@onCreate(…)` and `@onUpdate(…)` on a list field, since a list has no generated value per element.',
    KEEP_SOURCE,
    { coordinate: input.coordinate, phase: input.phase, generatorId: input.generatorId },
  );
}

export function refuseGeneratorWithoutPslFunction(input: {
  readonly coordinate: string;
  readonly phase: GeneratorPhase;
  readonly generatorId: string;
  readonly codecId: string;
  readonly registeredBy: { readonly componentId: string | undefined } | undefined;
}): never {
  const { coordinate, phase, generatorId, codecId, registeredBy } = input;
  const meta = { coordinate, phase, generatorId, codecId };
  if (registeredBy === undefined) {
    throw unsupported(
      `column ${coordinate} is generated by "${generatorId}" ${PHASE_TEXT[phase]}, which no component in the configured stack registers.`,
      `The printer writes each generator as \`@${phase}(fn(…))\` with the generator function the configured stack binds to the column's codec, and no component in the stack registers this generator.`,
      'Add the extension that registers the generator and its generator function to the config, or keep authoring this contract in its current source.',
      meta,
    );
  }
  const { componentId } = registeredBy;
  const registrant = componentId === undefined ? 'a configured component' : `"${componentId}"`;
  throw unsupported(
    `column ${coordinate} is generated by "${generatorId}" ${PHASE_TEXT[phase]}, which ${registrant} registers, but no generator function in the configured stack writes it for codec "${codecId}".`,
    `The printer writes each generator as \`@${phase}(fn(…))\` with the generator function the configured stack binds to the column's codec, and no function bound to "${codecId}" produces this generator.`,
    `If ${componentId === undefined ? `the component that registers "${generatorId}"` : `"${componentId}"`} declares a generator function that produces it, its author must bind that function to codec "${codecId}", as the upgrade instructions "default-generators-to-on-create" for extension authors describe. Until then, keep authoring this contract in its current source.`,
    { ...meta, ...ifDefined('componentId', componentId) },
  );
}

export function refuseGeneratorReadingBackDifferently(input: {
  readonly coordinate: string;
  readonly phase: GeneratorPhase;
  readonly call: string;
  readonly stored: ExecutionMutationDefaultValue;
  readonly readBack: ExecutionMutationDefaultValue | undefined;
  readonly refusedBecause: string | undefined;
}): never {
  const readBack =
    input.refusedBecause === undefined
      ? `reads back as ${describeGenerator(input.readBack)}`
      : `is refused: ${input.refusedBecause}`;
  throw unsupported(
    `column ${input.coordinate} generates ${describeGenerator(input.stored)} ${PHASE_TEXT[input.phase]}, but @${input.phase}(${input.call}) ${readBack.endsWith('.') ? readBack.slice(0, -1) : readBack}.`,
    "The printer writes each generator as the call of the generator function the configured stack binds to the column's codec, and that call must resolve back to the stored generator and params on the column.",
    KEEP_SOURCE,
    {
      coordinate: input.coordinate,
      phase: input.phase,
      call: input.call,
      stored: input.stored,
      readBack: input.readBack,
      refusedBecause: input.refusedBecause,
    },
  );
}

// Fields and columns

/**
 * The value-set references the PSL source gives a field typed by a domain enum, one per plane: the
 * domain names the enum and the storage column names the enum's value set, both in the default
 * namespace. A field with no domain enum has neither.
 */
function derivedValueSetRefs(enumName: string | undefined) {
  if (enumName === undefined) return { domain: undefined, storage: undefined };
  const common = { namespaceId: DEFAULT_NAMESPACE_ID, entityName: enumName };
  return {
    domain: { plane: 'domain', entityKind: 'enum', ...common },
    storage: { plane: 'storage', entityKind: 'valueSet', ...common },
  };
}

/**
 * Refuses a field whose column the PSL source would not derive from it: PSL writes the field once,
 * and the PSL source derives the column's nullability, list modifier, codec and type parameters from
 * what is written.
 */
export function refuseFieldColumnMismatch(input: {
  readonly field: ContractField;
  readonly column: StorageColumn;
  readonly coordinate: string;
  readonly modelName: string;
  readonly singleTableVariant: boolean;
  readonly domainEnumNames: ReadonlySet<string>;
}): void {
  const { field, column, coordinate } = input;
  const fix =
    'Make the field and its column agree, or keep authoring this contract in its current source.';
  const fixForEarlierRelease = `If an earlier release emitted this contract, emit it again. ${fix}`;
  if (input.singleTableVariant && !column.nullable) {
    throw unsupported(
      `column ${coordinate} of single-table variant "${input.modelName}" is not nullable, which cannot be written in Prisma 8 PSL.`,
      "The PSL source makes every column of a single-table variant nullable, because the base's other rows leave it empty.",
      fix,
      { coordinate },
    );
  }
  if (!input.singleTableVariant && field.nullable !== column.nullable) {
    throw unsupported(
      `field ${coordinate} is ${field.nullable ? 'optional' : 'required'} but its column is ${column.nullable ? 'nullable' : 'not nullable'}, which cannot be written in Prisma 8 PSL.`,
      'PSL writes `?` once, and the PSL source derives the column from the field.',
      fix,
      { coordinate },
    );
  }
  const fieldListInColumn = field.type.kind === 'scalar' && !!field.many;
  if (fieldListInColumn !== (column.many !== false)) {
    throw unsupported(
      `field ${coordinate} is ${field.many ? 'a list' : 'not a list'} but its column is ${column.many !== false ? 'a list' : 'not a list'}, which cannot be written in Prisma 8 PSL.`,
      'PSL writes `[]` once: the PSL source stores a list of scalars in a list column, and a list of value objects in one JSON column.',
      fix,
      { coordinate },
    );
  }
  if (
    field.type.kind === 'scalar' &&
    (field.type.codecId !== column.codecId ||
      !sameJson(nonEmptyTypeParams(field.type.typeParams), nonEmptyTypeParams(column.typeParams)))
  ) {
    throw unsupported(
      `field ${coordinate} has a different codec or type parameters from its column, which cannot be written in Prisma 8 PSL.`,
      "The PSL source derives a scalar field's codec and type parameters from its column.",
      fixForEarlierRelease,
      { coordinate },
    );
  }
  if (field.type.kind !== 'scalar' || column.codecId === PG_ENUM_CODEC_ID) return;
  const enumName = column.valueSet?.entityName;
  const derived = derivedValueSetRefs(enumName);
  if (
    !sameJson(field.valueSet, derived.domain) ||
    !sameJson(column.valueSet, derived.storage) ||
    (enumName !== undefined && !input.domainEnumNames.has(enumName))
  ) {
    throw unsupported(
      `field ${coordinate} and its column do not name the enum of the default namespace and its value set that the PSL source derives for a field typed by an enum, which cannot be written in Prisma 8 PSL.`,
      'PSL types the field by the enum name, and the PSL source then points the column at the value set of that enum in the default namespace, and the field at the enum.',
      fixForEarlierRelease,
      { coordinate },
    );
  }
}

/**
 * Refuses a field PSL has no form for: one whose type is a union of types, or one that is a
 * dictionary. Runs for model fields and value-object members alike.
 */
export function refuseUnwritableFieldShape(
  field: ContractField,
  coordinate: string,
): asserts field is ContractField & { readonly type: ScalarFieldType | ValueObjectReference } {
  if (field.type.kind === 'union') {
    throw unsupported(
      `field ${coordinate} has a ${field.type.kind} type, which cannot be written in Prisma 8 PSL.`,
      'A PSL field names one scalar, enum, or value-object type; a union of types has no PSL form.',
      'Give the field a single type, or keep authoring this contract in its current source.',
      { coordinate, kind: field.type.kind },
    );
  }
  if (field.dict !== true) return;
  throw unsupported(
    `field ${coordinate} is a dictionary, which cannot be written in Prisma 8 PSL.`,
    'PSL writes a field as one value or a list; it has no form for a keyed dictionary.',
    KEEP_SOURCE,
    { coordinate },
  );
}

/**
 * Refuses a value-object member with a value set other than the one the PSL source derives for a member typed by an enum: the enum of the default namespace, with the enum's codec and no type parameters.
 */
export function refuseUnderivedMemberValueSet(input: {
  readonly field: ContractField;
  readonly type: ScalarFieldType;
  readonly coordinate: string;
  readonly domainEnums: Readonly<Record<string, ContractEnum>>;
}): void {
  const { field, type, coordinate } = input;
  const { valueSet } = field;
  if (valueSet === undefined) return;
  const domainEnum = input.domainEnums[valueSet.entityName];
  if (
    sameJson(valueSet, derivedValueSetRefs(valueSet.entityName).storage) &&
    domainEnum?.codecId === type.codecId &&
    type.typeParams === undefined
  ) {
    return;
  }
  throw unsupported(
    `value-object member ${coordinate} carries a value set other than the value set of an enum of the default namespace, with that enum's codec and no type parameters, which cannot be written in Prisma 8 PSL.`,
    "PSL types the member by the enum name, and the PSL source then points the member at that enum's value set in the default namespace and gives it the enum's codec.",
    KEEP_SOURCE,
    { coordinate },
  );
}

export function refuseMemberCodecWithoutNativeType(codecId: string, coordinate: string): never {
  throw unsupported(
    `value-object member ${coordinate} uses codec "${codecId}", which no Postgres codec in the configured stack names a native type for.`,
    'A value-object member has no storage column, so its PSL type is derived from the native type its codec names.',
    KEEP_SOURCE,
    { coordinate, codecId },
  );
}

export function refuseMemberCodecNeedingTypeParameters(codecId: string, coordinate: string): never {
  throw unsupported(
    `value-object member ${coordinate} uses codec "${codecId}", which names a native type only from type parameters the member does not carry.`,
    'A value-object member has no storage column, so its PSL type is derived from the native type its codec names for its type parameters.',
    KEEP_SOURCE,
    { coordinate, codecId },
  );
}

/** Refuses a column a model stores under a field name the model does not declare. */
export function refuseStorageOfUndeclaredField(input: {
  readonly entry: IndexedModel;
  readonly fieldName: string;
  readonly coordinate: string;
}): never {
  const { entry, fieldName } = input;
  throw unsupported(
    `model "${entry.namespaceId}.${entry.name}" stores "${fieldName}" in column ${input.coordinate}, but the model has no field of that name, so it cannot be written in Prisma 8 PSL.`,
    'PSL declares a field together with the column it is stored in.',
    'Declare the field on the model, or keep authoring this contract in its current source.',
    { namespaceId: entry.namespaceId, modelName: entry.name, field: fieldName },
  );
}

export function refuseColumnControl(column: StorageColumn, coordinate: string): void {
  if (column.control === undefined) return;
  throw unsupported(
    `column ${coordinate} carries its own control policy "${column.control}", which cannot be written in Prisma 8 PSL.`,
    'PSL declares a control policy per model with `@@control`; a field has no control attribute.',
    'Move the policy to the model, or keep authoring this contract in its current source.',
    { coordinate, control: column.control },
  );
}

/** Refuses a storage table or view no model maps, and a column no field or variant link stores. */
export function refuseUnmodelledTablesAndColumns(
  contract: Contract<SqlStorage>,
  models: readonly IndexedModel[],
  variants: ReadonlyMap<IndexedModel, VariantInfo | undefined>,
): void {
  const sourceKey = (namespaceId: string, name: string) => JSON.stringify([namespaceId, name]);
  const coveredColumns = new Map<string, Set<string>>();
  for (const entry of models) {
    const key = sourceKey(entry.namespaceId, entry.sourceName);
    const columns = coveredColumns.get(key) ?? new Set<string>();
    for (const column of entry.ownColumns) columns.add(column);
    for (const column of variantLinkColumns(entry, variants.get(entry))) columns.add(column);
    coveredColumns.set(key, columns);
  }
  const sources = Object.keys(contract.storage.namespaces).flatMap((namespaceId) =>
    sourcesOf(contract, namespaceId),
  );
  for (const { sourceKind, namespaceId, sourceName, columns } of sources) {
    const covered = coveredColumns.get(sourceKey(namespaceId, sourceName));
    if (covered === undefined) {
      throw unsupported(
        sourceKind === 'view'
          ? `view "${namespaceId}"."${sourceName}" has no model read from it, so it cannot be written in Prisma 8 PSL.`
          : `table "${namespaceId}"."${sourceName}" has no model stored in it, so it cannot be written in Prisma 8 PSL.`,
        `PSL declares a ${sourceKind} through the model ${sourceKind === 'view' ? 'read from' : 'stored in'} it.`,
        `Declare a model for the ${sourceKind}, or keep authoring this contract in its current source.`,
        { namespaceId, [sourceKind]: sourceName },
      );
    }
    for (const column of Object.keys(columns)) {
      if (covered.has(column)) continue;
      throw unsupported(
        `column "${namespaceId}"."${sourceName}"."${column}" is not stored by any field, so it cannot be written in Prisma 8 PSL.`,
        'PSL declares a column through the field stored in it; the only columns the PSL source adds are the primary key columns that link a multi-table variant to its base.',
        'Add a field for the column, or keep authoring this contract in its current source.',
        { namespaceId, [sourceKind]: sourceName, column },
      );
    }
  }
}

// Models

export function refuseModelOwner(entry: IndexedModel): void {
  if (entry.model.owner === undefined) return;
  throw unsupported(
    `model "${entry.namespaceId}.${entry.name}" is owned by "${entry.model.owner}", which cannot be written in Prisma 8 PSL.`,
    '`owner` names the model this model is embedded in, and SQL PSL has no syntax for an owned model.',
    KEEP_SOURCE,
    { namespaceId: entry.namespaceId, modelName: entry.name, owner: entry.model.owner },
  );
}

/**
 * Refuses a multi-table variant whose link to its base differs from the one the PSL source derives:
 * the base's primary key columns copied into the variant's table as its unnamed primary key, and
 * the link foreign key.
 */
export function refuseUnderivedVariantLink(entry: ModelWithTable, variant: VariantInfo): void {
  const baseKey = variant.base.table.primaryKey?.columns ?? [];
  const derivedKey = baseKey.length === 0 ? undefined : { columns: baseKey };
  const linkColumnsMatch = variantLinkColumns(entry, variant).every((column) => {
    const base = variant.base.table.columns[column];
    const expected =
      base === undefined
        ? undefined
        : new StorageColumn({
            dataType: base.dataType,
            codecId: base.codecId,
            nullable: false,
            ...ifDefined('typeParams', base.typeParams),
          });
    return sameJson(entry.table.columns[column], expected);
  });
  const linkForeignKeys = entry.table.foreignKeys.filter((fk) =>
    isVariantLinkForeignKey(fk, variant),
  );
  if (
    linkColumnsMatch &&
    sameJson(entry.table.primaryKey, derivedKey) &&
    linkForeignKeys.length === (baseKey.length === 0 ? 0 : 1)
  ) {
    return;
  }
  throw unsupported(
    `multi-table variant "${entry.namespaceId}.${entry.name}" is linked to its base "${variant.base.name}" differently from the link the PSL source derives, so it cannot be written in Prisma 8 PSL.`,
    "The PSL source links a multi-table variant to its base itself: it copies the base's primary key columns into the variant's table as its unnamed primary key, and adds an unnamed foreign key over them to the base that cascades on delete.",
    KEEP_SOURCE,
    { namespaceId: entry.namespaceId, modelName: entry.name },
  );
}

/**
 * The PSL source groups relations by bare model name, so two models with the same name in
 * different namespaces would get each other's relations.
 */
export function refuseDuplicateModelNames(models: readonly IndexedModel[]): void {
  const namespacesByName = new Map<string, string[]>();
  for (const entry of models) {
    const namespaces = namespacesByName.get(entry.name) ?? [];
    namespaces.push(entry.namespaceId);
    namespacesByName.set(entry.name, namespaces);
  }
  for (const [name, namespaces] of namespacesByName) {
    if (namespaces.length <= 1) continue;
    throw unsupported(
      `model "${name}" is declared in more than one namespace (${namespaces.join(', ')}), which Prisma 8 PSL cannot carry: the PSL source groups relations by bare model name.`,
      "The PSL source groups relations by bare model name, so when the file is read back the two models would get each other's relations.",
      'Rename one of the models, then print again.',
      { modelName: name, namespaces },
    );
  }
}

/**
 * A PSL `enum` block is declared at the top level and lands in the default namespace, so only the
 * default namespace's domain enums have a PSL form.
 */
export function refuseEnumsOutsideDefaultNamespace(contract: Contract<SqlStorage>): void {
  for (const [namespaceId, domainNamespace] of Object.entries(contract.domain.namespaces)) {
    const names = Object.keys(domainNamespace.enum ?? {});
    if (namespaceId === DEFAULT_NAMESPACE_ID || names.length === 0) continue;
    throw unsupported(
      `namespace "${namespaceId}" declares the enum${names.length === 1 ? '' : 's'} ${names.join(', ')}, which cannot be written in Prisma 8 PSL: an enum block is declared at the top level and belongs to the default namespace.`,
      'The PSL source refuses an enum block inside a namespace block, so an enum outside the default namespace has no PSL form.',
      'Move the enum to the default namespace, or keep authoring this contract in its current source.',
      { namespaceId, names },
    );
  }
}

/** The PSL source reads every `type` block into the default namespace. */
export function refuseValueObjectsOutsideDefaultNamespace(
  contract: Contract<SqlStorage>,
  namespaceId: string,
): void {
  const names = Object.keys(contract.storage.namespaces[namespaceId]?.entries.valueObject ?? {});
  if (namespaceId === DEFAULT_NAMESPACE_ID || names.length === 0) return;
  throw unsupported(
    `namespace "${namespaceId}" declares the value object${names.length === 1 ? '' : 's'} ${names.join(', ')}, which cannot be written in Prisma 8 PSL: the PSL source reads every value object into the default namespace.`,
    'A `type` block written in any namespace reads back into the default namespace, so the value object would move.',
    'Move the value object to the default namespace, or keep authoring this contract in its current source.',
    { namespaceId, names },
  );
}

// Keys, checks and indexes

/**
 * Refuses a check or index whose name is neither its prefix followed by the hash of its content,
 * which `name:` derives, nor free of a prefix, which `map:` needs.
 */
export function refuseUnwritableObjectName(input: {
  readonly kind: 'check' | 'index';
  readonly entry: ModelWithTable;
  readonly name: string;
  readonly prefix: string;
}): never {
  const { kind, entry, name, prefix } = input;
  throw unsupported(
    `${kind} "${name}" on "${entry.namespaceId}"."${entry.sourceName}" has the prefix "${prefix}", but its name is not that prefix followed by the hash of its ${kind === 'check' ? 'expression' : 'content'}, so it cannot be written in Prisma 8 PSL.`,
    `\`name:\` makes the PSL source derive the name from the prefix and that hash, and \`map:\` writes an exact name with no prefix, so neither reads back as this ${kind}.`,
    KEEP_SOURCE,
    { namespaceId: entry.namespaceId, table: entry.sourceName, name, prefix },
  );
}

/**
 * Refuses a table whose checks differ from the derived ones where they overlap: a derived check the
 * table lacks, or a check with a derived check's name but not its prefix and expression. The PSL
 * source adds the derived checks itself, so they are never written.
 */
export function refuseUnderivedChecks(
  entry: ModelWithTable,
  derived: ReadonlyMap<string, DerivedCheck>,
): void {
  const checks = new Map((entry.table.checks ?? []).map((check) => [check.name, check]));
  for (const [name, expected] of derived) {
    const check = checks.get(name);
    if (check?.prefix === expected.prefix && check.expression === expected.expression) continue;
    throw unsupported(
      `table "${entry.namespaceId}"."${entry.sourceName}" ${check === undefined ? 'lacks' : 'changes'} the check "${name}" the PSL source derives, so it cannot be written in Prisma 8 PSL.`,
      'The PSL source derives, on a managed table, a membership check for each column typed by an enum and for a discriminator column, an element-not-null check for each list column whose elements are not nullable, a value object check for each column that holds a value object, and a check for each column that variants sharing the table store a required field in.',
      KEEP_SOURCE,
      { namespaceId: entry.namespaceId, table: entry.sourceName, name },
    );
  }
}

/**
 * Refuses index options PSL cannot write: `options:` takes string values under identifier keys,
 * and requires a `type`.
 */
export function refuseUnwritableIndexOptions(entry: ModelWithTable, index: Index): void {
  const meta = { namespaceId: entry.namespaceId, table: entry.sourceName, index: index.name };
  if (index.options !== undefined && index.type === undefined) {
    throw unsupported(
      `index "${index.name}" on "${entry.namespaceId}"."${entry.sourceName}" has options but no type, which cannot be written in Prisma 8 PSL.`,
      'The PSL source reads `options:` on an index only together with `type:`.',
      'Give the index a type, or keep authoring this contract in its current source.',
      meta,
    );
  }
  for (const [key, value] of Object.entries(index.options ?? {})) {
    refuseUnwritableName('index option', key);
    if (typeof value === 'string') continue;
    throw unsupported(
      `index "${index.name}" on "${entry.namespaceId}"."${entry.sourceName}" has option "${key}" whose value is not a string, which cannot be written in Prisma 8 PSL.`,
      'The PSL `options:` argument takes string values only, and reads every value back as a string.',
      'Write the option value as a string, or keep authoring this contract in its current source.',
      { ...meta, key },
    );
  }
}

type SqlTextOwner =
  | {
      readonly kind: 'index' | 'check' | 'policy';
      readonly namespaceId: string;
      readonly table: string;
      readonly name: string;
    }
  | { readonly kind: 'default'; readonly coordinate: string };

function describeSqlTextOwner(owner: SqlTextOwner): {
  readonly subject: string;
  readonly meta: Record<string, unknown>;
} {
  if (owner.kind === 'default') {
    return {
      subject: `default of column ${owner.coordinate}`,
      meta: { coordinate: owner.coordinate },
    };
  }
  const { kind, namespaceId, table, name } = owner;
  return {
    subject: `${kind} "${name}" on "${namespaceId}"."${table}"`,
    meta: kind === 'policy' ? { namespaceId, table, policy: name } : { namespaceId, table, name },
  };
}

/** Refuses an index, check, policy or column default whose SQL a `sql` literal cannot write back unchanged, because reading the literal canonicalizes it into different text. */
export function refuseSqlTextThatDoesNotReadBack(
  input: SqlTextOwner & { readonly texts: readonly (string | undefined)[] },
): void {
  if (sqlTextsReadBack(input.texts)) return;
  const { subject, meta } = describeSqlTextOwner(input);
  throw unsupported(
    `${subject} holds SQL that a sql literal cannot write back unchanged, so it cannot be written in Prisma 8 PSL.`,
    'A sql literal is canonicalized when it is read: indentation shared by every line, blank lines at the start or end, a carriage return and a whitespace-only line are removed, so this text would read back as different SQL.',
    "Write the SQL in that canonical form in the contract's source, or keep authoring this contract in its current source.",
    meta,
  );
}

// Relations

export function refuseToOneRelationWithoutForeignKey(modelName: string, fieldName: string): never {
  throw unsupported(
    `relation "${modelName}.${fieldName}" has no foreign key in storage, which Prisma 8 PSL cannot express.`,
    'A to-one relation is authored as `@relation(fields:…, references:…)`, which between two tables always lowers to a foreign key.',
    'Declare a foreign key for the relation, or keep authoring this contract in its current source.',
    { model: modelName, field: fieldName },
  );
}

/**
 * A foreign key backed by a primary key or unique constraint that only starts with its columns is written as the relation's `index: "<name>"`, which needs the key's name; the contract states none.
 */
export function refuseUnnamedForeignKeyBacking(modelName: string, fieldName: string): never {
  throw unsupported(
    `relation "${modelName}.${fieldName}" is backed by a key with no name, which its @relation cannot name.`,
    "The key's first columns are the foreign key's, but it has more columns, so a relation that names nothing would get its own backing index instead.",
    'Give the key a name, or keep authoring this contract in its current source.',
    { model: modelName, field: fieldName },
  );
}

/**
 * A foreign key no relation travels has no PSL form: the PSL source derives every foreign key from
 * a `@relation`, so this one would be lost.
 */
export function refuseUntravelledForeignKeys(
  entry: ModelWithTable,
  variant: VariantInfo | undefined,
  travelled: ReadonlySet<ForeignKey>,
): void {
  for (const fk of entry.table.foreignKeys) {
    if (travelled.has(fk) || isVariantLinkForeignKey(fk, variant)) continue;
    if (variant?.singleTable === true && !fk.source.columns.every((c) => entry.ownColumns.has(c))) {
      continue;
    }
    throw unsupported(
      `table "${entry.namespaceId}"."${entry.sourceName}" has a foreign key on (${fk.source.columns.join(', ')}) that no relation of model "${entry.name}" travels, which cannot be written in Prisma 8 PSL.`,
      'The PSL source derives every foreign key from a `@relation` field; a foreign key without one has no PSL form.',
      'Declare a relation over the foreign key, or keep authoring this contract in its current source.',
      { namespaceId: entry.namespaceId, table: entry.sourceName, columns: fk.source.columns },
    );
  }
}

export function refuseRelationToOtherContractSpace(input: {
  readonly modelName: string;
  readonly fieldName: string;
  readonly targetModel: string;
  readonly space: string | undefined;
}): void {
  if (input.space === undefined) return;
  throw unsupported(
    `relation "${input.modelName}.${input.fieldName}" targets model "${input.targetModel}" in contract space "${input.space}", which contract print cannot write yet.`,
    'The printer writes relations between models of this contract only.',
    KEEP_SOURCE,
    { model: input.modelName, field: input.fieldName, spaceId: input.space },
  );
}

export function refuseManyToManyWithoutJunctionRelation(
  modelName: string,
  fieldName: string,
): never {
  throw unsupported(
    `many-to-many relation "${modelName}.${fieldName}" goes through a table whose model has no relation back to "${modelName}", so it cannot be written in Prisma 8 PSL.`,
    'PSL writes a many-to-many list field through the relations of the junction model, one to each side.',
    'Declare a model for the junction table with a relation to each side, or keep authoring this contract in its current source.',
    { model: modelName, field: fieldName },
  );
}

/** Why the PSL source doesn't read a many-to-many relation from the relations of its junction. */
export type JunctionProblem =
  | 'no-relation-to-target'
  | 'target-without-key'
  | 'target-not-by-key'
  | 'junction-key'
  | 'several-relations-to-target'
  | 'join';

/** A many-to-many relation that the PSL source would not read, or read as another join, from the relations of its junction. */
export function refuseManyToManyJoinedDifferently(input: {
  readonly problem: JunctionProblem;
  readonly modelName: string;
  readonly fieldName: string;
  readonly junctionModel: string;
  readonly targetModel: string;
}): never {
  const { modelName, fieldName, junctionModel, targetModel } = input;
  const [problem, fix] = {
    'no-relation-to-target': [
      `its junction model "${junctionModel}" has no relation to "${targetModel}"`,
      `Give "${junctionModel}" a relation to "${targetModel}"`,
    ],
    'target-without-key': [
      `model "${targetModel}" has no primary key, which its junction model "${junctionModel}" has to refer to`,
      `Give "${targetModel}" a primary key`,
    ],
    'target-not-by-key': [
      `its junction model "${junctionModel}" refers to other fields of "${targetModel}" than its primary key`,
      `Make the relation from "${junctionModel}" to "${targetModel}" refer to the primary key of "${targetModel}"`,
    ],
    'junction-key': [
      `the primary key of its junction model "${junctionModel}" is not exactly the fields of the two relations to "${modelName}" and "${targetModel}"`,
      `Make those fields the primary key of "${junctionModel}"`,
    ],
    'several-relations-to-target': [
      `its junction model "${junctionModel}" has several relations to "${targetModel}" that could each be the other side`,
      `Remove all but one of the relations from "${junctionModel}" to "${targetModel}"`,
    ],
    join: [
      `it does not join the fields that the relations of its junction model "${junctionModel}" name, or names them in another order`,
      `Make the relation and those of "${junctionModel}" name the same fields in the same order, for a table that of its primary key`,
    ],
  }[input.problem];
  throw unsupported(
    `many-to-many relation "${modelName}.${fieldName}" cannot be written in Prisma 8 PSL, because ${problem}.`,
    'The PSL source reads what a many-to-many list field joins from the relations of the junction model: one to each side, the primary key of a table or the columns of a view in the order the relation names them, with a primary key of exactly these fields.',
    `${fix}, or keep authoring this contract in its current source.`,
    { model: modelName, field: fieldName, reason: input.problem },
  );
}

interface JoinedFields {
  readonly localFields: readonly string[];
  readonly targetFields: readonly string[];
}

/** Two sides of one relation that join on different fields, or on the same in another order. A schema names the fields once. */
export function refuseContradictingSides(input: {
  readonly relation: string;
  readonly on: JoinedFields;
  readonly other: string;
  readonly otherOn: JoinedFields;
  readonly meta: { readonly model: string; readonly field: string };
}): never {
  const { relation, on, other, otherOn } = input;
  const names = (fields: readonly string[]) => fields.map((name) => `"${name}"`).join(', ');
  const written = (fields: readonly string[]) =>
    fields.length === 1 ? `'${fields[0]}'` : `[${fields.map((name) => `'${name}'`).join(', ')}]`;
  const localFields = on.targetFields.map(
    (field) => otherOn.targetFields[otherOn.localFields.indexOf(field)] ?? field,
  );
  const sameJoin = localFields.every((field, position) => field === on.localFields[position]);
  throw unsupported(
    sameJoin
      ? `relation "${relation}" names the fields it joins on in another order than its other side, "${other}", so the two cannot be written in Prisma 8 PSL.`
      : `relation "${relation}" joins on ${names(on.localFields)}, but its other side, "${other}", joins on ${names(localFields)}, so the two cannot be written in Prisma 8 PSL.`,
    'A Prisma 8 schema names the fields of a relation once, on the side that holds the reference, and the PSL source reads the other side from it.',
    sameJoin
      ? `Write by: ${written(otherOn.localFields)} and localFields: ${written(otherOn.targetFields)} in "${relation}".`
      : `Write localFields: ${written(localFields)} in "${relation}", or correct the fields that "${other}" names in "to". Until then, queries through the two sides give different rows.`,
    input.meta,
  );
}

export function refuseBackRelationWithoutOwningRelation(input: {
  readonly modelName: string;
  readonly fieldName: string;
  readonly targetModel: string;
}): never {
  throw unsupported(
    `relation "${input.modelName}.${input.fieldName}" has no foreign key of its own, and model "${input.targetModel}" has no relation back to "${input.modelName}" over the same columns, so it cannot be written in Prisma 8 PSL.`,
    'The PSL source reads a relation field without `fields:` and `references:` only as the other side of a relation field that has them.',
    `Declare the relation on "${input.targetModel}" that holds the foreign key, or keep authoring this contract in its current source.`,
    { model: input.modelName, field: input.fieldName },
  );
}

/** Two relations of one model that are the other side of the same relation, to or from a view. */
export function refuseSecondBackRelation(input: {
  readonly modelName: string;
  readonly fieldName: string;
  readonly firstFieldName: string;
}): never {
  const { modelName, fieldName, firstFieldName } = input;
  throw unsupported(
    `relations "${modelName}.${firstFieldName}" and "${modelName}.${fieldName}" join the same fields of a view, so they cannot both be written in Prisma 8 PSL.`,
    'The PSL source reads both as the other side of one relation, and refuses that when a view is on either side, because it is nearly always a many-to-many relation without a name.',
    'Remove one of the two relations, or keep authoring this contract in its current source.',
    { model: modelName, field: fieldName },
  );
}

export function refuseRelationWithoutJoin(modelName: string, fieldName: string): never {
  throw unsupported(
    `relation "${modelName}.${fieldName}" names no fields to join on, which cannot be written in Prisma 8 PSL.`,
    'The PSL source reads every relation as a join between fields of the two models; a relation with no `on` part has no PSL form.',
    KEEP_SOURCE,
    { model: modelName, field: fieldName },
  );
}

// Enums and value sets

/**
 * Refuses a namespace whose value sets differ from the ones the PSL source derives from the enum
 * and `native_enum` blocks the printer writes for it.
 */
export function refuseUnderivedValueSets(input: {
  readonly namespaceId: string;
  readonly actual: ReadonlyMap<string, readonly unknown[]>;
  readonly derived: ReadonlyMap<string, readonly unknown[]>;
}): void {
  const { namespaceId } = input;
  for (const [name, values] of input.actual) {
    const derived = input.derived.get(name);
    if (derived !== undefined && sameValues(derived, values)) continue;
    throw unsupported(
      `value set "${name}" in namespace "${namespaceId}" is not the value set of an enum or native enum of that name holding exactly its values, so it cannot be written in Prisma 8 PSL.`,
      'The PSL source derives each value set from an `enum` or `native_enum` block, named after the block and holding its members.',
      KEEP_SOURCE,
      { namespaceId, name },
    );
  }
  for (const name of input.derived.keys()) {
    if (input.actual.has(name)) continue;
    throw unsupported(
      `enum "${name}" in namespace "${namespaceId}" has no value set holding its members, which cannot be written in Prisma 8 PSL.`,
      'The PSL source derives a value set from every enum, so the file would read back with a value set this contract does not have.',
      KEEP_SOURCE,
      { namespaceId, name },
    );
  }
}

export function refuseEnumAndNativeEnumSharingName(namespaceId: string, name: string): never {
  throw unsupported(
    `enum "${name}" and a native enum written under the same name both derive the value set "${name}" in namespace "${namespaceId}", which cannot be written in Prisma 8 PSL.`,
    'The PSL source refuses one name declared both as an enum and as a native enum.',
    KEEP_SOURCE,
    { namespaceId, name },
  );
}

export function refuseNativeEnumWithoutValueSet(
  namespaceId: string,
  nativeEnum: PostgresNativeEnum,
): never {
  throw unsupported(
    `native enum "${nativeEnum.typeName}" in namespace "${namespaceId}" has no value set holding its members, which cannot be written in Prisma 8 PSL.`,
    'The PSL source derives a value set from every `native_enum` block, named after the block and holding its members, so the file would read back with a value set this contract does not have.',
    KEEP_SOURCE,
    { namespaceId, typeName: nativeEnum.typeName },
  );
}

export function refuseNativeEnumControl(namespaceId: string, nativeEnum: PostgresNativeEnum): void {
  if (nativeEnum.control === undefined) return;
  throw unsupported(
    `native enum "${nativeEnum.typeName}" in namespace "${namespaceId}" carries its own control policy "${nativeEnum.control}", which cannot be written in Prisma 8 PSL.`,
    'A `native_enum` block has no control attribute.',
    'Drop the policy from the enum, or keep authoring this contract in its current source.',
    { namespaceId, typeName: nativeEnum.typeName, control: nativeEnum.control },
  );
}

export function refuseExtensionControl(namespaceId: string, extension: PostgresExtension): void {
  if (extension.control === undefined) return;
  throw unsupported(
    `extension "${extension.name}" in namespace "${namespaceId}" carries its own control policy "${extension.control}", which cannot be written in Prisma 8 PSL.`,
    'An `extension` block has no control attribute.',
    'Drop the policy from the extension, or keep authoring this contract in its current source.',
    { namespaceId, name: extension.name, control: extension.control },
  );
}

// Namespaces, meta and roots

/**
 * Refuses a storage or domain namespace the PSL source would not create again: one holding nothing
 * the printer writes. The PSL source creates the default namespace in both planes, a storage
 * namespace for every namespace block it writes into, and a domain namespace for each namespace
 * with models.
 */
export function refuseUnwrittenNamespaces(input: {
  readonly contract: Contract<SqlStorage>;
  readonly models: readonly IndexedModel[];
  readonly writtenStorageNamespaces: ReadonlySet<string>;
}): void {
  const { contract } = input;
  const storageNamespaces = new Set([DEFAULT_NAMESPACE_ID, ...input.writtenStorageNamespaces]);
  const defaultDomain = contract.domain.namespaces[DEFAULT_NAMESPACE_ID];
  const domainNamespaces = new Set(input.models.map((entry) => entry.namespaceId));
  if (domainNamespaces.size === 0 || Object.keys(defaultDomain?.enum ?? {}).length > 0) {
    domainNamespaces.add(DEFAULT_NAMESPACE_ID);
  }
  const planes = [
    {
      plane: 'storage',
      expected: storageNamespaces,
      actual: Object.keys(contract.storage.namespaces),
    },
    {
      plane: 'domain',
      expected: domainNamespaces,
      actual: Object.keys(contract.domain.namespaces),
    },
  ];
  for (const { plane, expected, actual } of planes) {
    for (const namespaceId of actual) {
      if (expected.has(namespaceId)) continue;
      throw unsupported(
        `${plane} namespace "${namespaceId}" holds nothing Prisma 8 PSL writes, so it would not read back.`,
        'The PSL source creates a namespace only for what is written in it.',
        'Remove the empty namespace, or keep authoring this contract in its current source.',
        { plane, namespaceId },
      );
    }
    for (const namespaceId of expected) {
      if (actual.includes(namespaceId)) continue;
      throw unsupported(
        `the contract has no ${plane} namespace "${namespaceId}", which the PSL source would create.`,
        'The PSL source always creates the default namespace, and a namespace for everything it writes.',
        KEEP_SOURCE,
        { plane, namespaceId },
      );
    }
  }
}

/** Refuses top-level `meta` entries: the PSL source reads back an empty `meta`. */
/** Refuses a contract that registers database types in `storage.types`: only an extension's contract space does, and PSL has no syntax to declare one. */
export function refuseRegisteredDatabaseTypes(contract: Contract<SqlStorage>): void {
  const types = Object.keys(contract.storage.types ?? {}).sort();
  if (types.length === 0) return;
  throw unsupported(
    `This contract registers the database types ${types.join(', ')}, which PSL cannot declare. It is an extension's contract space, written in TypeScript.`,
    'Printing it would drop the registered types and change its storage hash.',
    'Keep authoring this contract space in TypeScript.',
    { types },
  );
}

export function refuseContractMeta(contract: Contract<SqlStorage>): void {
  const keys = Object.keys(contract.meta);
  if (keys.length === 0) return;
  throw unsupported(
    `the contract carries meta entries (${keys.join(', ')}), which cannot be written in Prisma 8 PSL.`,
    'The PSL source writes no top-level meta, so the file would read back with an empty meta.',
    KEEP_SOURCE,
    { keys },
  );
}

/**
 * Refuses roots that differ from the ones the PSL source derives: one per model that is not a
 * variant, keyed by its table or view name, or by `<namespace>.<name>` when two such models share that
 * name.
 */
export function refuseUnderivedRoots(
  contract: Contract<SqlStorage>,
  models: readonly IndexedModel[],
  variants: ReadonlyMap<IndexedModel, VariantInfo | undefined>,
): void {
  const tableEntries = models.filter((entry) => variants.get(entry)?.singleTable !== true);
  const sourceNameCounts = new Map<string, number>();
  for (const entry of tableEntries) {
    sourceNameCounts.set(entry.sourceName, (sourceNameCounts.get(entry.sourceName) ?? 0) + 1);
  }
  const derived = new Map<string, IndexedModel>();
  for (const entry of tableEntries) {
    if (variants.get(entry) !== undefined) continue;
    const key =
      (sourceNameCounts.get(entry.sourceName) ?? 0) > 1
        ? `${entry.namespaceId}.${entry.sourceName}`
        : entry.sourceName;
    derived.set(key, entry);
  }
  const refuse = (root: string) =>
    unsupported(
      `root "${root}" is not a root the PSL source derives, so the contract's roots cannot be written in Prisma 8 PSL.`,
      'The PSL source derives one root per model that is not a variant, keyed by the name of its table or view.',
      KEEP_SOURCE,
      { root },
    );
  for (const [root, reference] of Object.entries(contract.roots)) {
    const entry = derived.get(root);
    if (
      entry === undefined ||
      reference.space !== undefined ||
      reference.namespace !== entry.namespaceId ||
      reference.model !== entry.name
    ) {
      throw refuse(root);
    }
  }
  for (const root of derived.keys()) {
    if (!Object.hasOwn(contract.roots, root)) throw refuse(root);
  }
}

// Row-level security

export function refuseRlsWithoutModel(namespaceId: string, tableName: string): never {
  throw unsupported(
    `table "${namespaceId}"."${tableName}" has row-level security enabled but no model, so it cannot be written in Prisma 8 PSL.`,
    'Row-level security is written as `@@rls` on the model stored in the table.',
    'Declare a model for the table, or keep authoring this contract in its current source.',
    { namespaceId, table: tableName },
  );
}

function unwritablePolicy(policy: PostgresRlsPolicy, why: string, fix: string) {
  return unsupported(
    `policy "${policy.name}" on "${policy.namespaceId}"."${policy.tableName}" cannot be written in Prisma 8 PSL.`,
    why,
    fix,
    { namespaceId: policy.namespaceId, table: policy.tableName, name: policy.name },
  );
}

export function refusePolicyWithoutModel(policy: PostgresRlsPolicy): never {
  throw unwritablePolicy(
    policy,
    'A policy block names its table through the model stored there, and no model is stored in this table.',
    'Declare a model for the table, or keep authoring this contract in its current source.',
  );
}

export function refusePolicyWithoutRls(policy: PostgresRlsPolicy): never {
  throw unwritablePolicy(
    policy,
    'The PSL source reads a policy only on a model that declares `@@rls`, and this table does not have row-level security enabled.',
    'Enable row-level security on the table, or keep authoring this contract in its current source.',
  );
}

export function refusePolicyNameNotDerived(policy: PostgresRlsPolicy): never {
  throw unwritablePolicy(
    policy,
    'The PSL source names a wire-named policy by its block name and the hash of its content, and this name is not that.',
    KEEP_SOURCE,
  );
}

/** Refuses a role outside the unbound namespace: the PSL source reads a `role` block only there. */
export function refuseRoleOutsideUnbound(namespaceId: string, name: string): void {
  if (namespaceId === UNBOUND_NAMESPACE_ID) return;
  throw unsupported(
    `role "${name}" is declared in namespace "${namespaceId}", and Prisma 8 PSL declares a role only in the unbound namespace.`,
    'The PSL source reads a `role` block only inside `namespace unbound`, because roles belong to the whole database.',
    'Declare the role in the unbound namespace, or keep authoring this contract in its current source.',
    { namespaceId, name },
  );
}

const FILED_UNDER: Readonly<Record<'rls' | 'role' | 'extension', string>> = {
  rls: 'The PSL source files the row-level security setting written as `@@rls` under the name of the table.',
  role: 'The PSL source files a role under the name its block is written with.',
  extension: 'The PSL source files an extension under the name its block is written with.',
};

/** Refuses a row-level security setting, role or extension filed under a key the PSL source would not use. */
export function refuseEntryFiledUnderAnotherName(input: {
  readonly namespaceId: string;
  readonly kind: 'rls' | 'role' | 'extension';
  readonly name: string;
  readonly readsBackAs: string;
}): void {
  if (input.name === input.readsBackAs) return;
  throw unsupported(
    `namespace "${input.namespaceId}" has a "${input.kind}" entry "${input.name}" that would read back as "${input.readsBackAs}", so it cannot be written in Prisma 8 PSL.`,
    FILED_UNDER[input.kind],
    KEEP_SOURCE,
    { namespaceId: input.namespaceId, kind: input.kind, name: input.name },
  );
}

/** Refuses an entry that records a namespace other than the one it is stored in. */
export function refuseEntryInOtherNamespace(input: {
  readonly namespaceId: string;
  readonly kind: string;
  readonly name: string;
  readonly recordedNamespaceId: string;
}): void {
  if (input.recordedNamespaceId === input.namespaceId) return;
  throw unsupported(
    `the "${input.kind}" entry "${input.name}" is stored in namespace "${input.namespaceId}" but records namespace "${input.recordedNamespaceId}", so it cannot be written in Prisma 8 PSL.`,
    'The PSL source records the namespace a block is written in, so the entry would read back with the namespace it is stored in.',
    'The contract source produced an entry that disagrees with its namespace. Fix the entry if the source is a TypeScript contract; otherwise report the bug to the source that produced it.',
    { namespaceId: input.namespaceId, kind: input.kind, name: input.name },
  );
}

// Names and storage entries

function refuseNameThePslSourceLoses(kind: string, name: string): void {
  if (name !== NAME_THE_PSL_SOURCE_LOSES) return;
  throw unsupported(
    `${kind} "${name}" cannot be written in Prisma 8 PSL, because the PSL source loses this name when it reads it.`,
    'The PSL source keeps names as keys of plain objects, where this name sets the prototype instead of adding a key.',
    'Rename it, or keep authoring this contract in its current source.',
    { kind, name },
  );
}

/**
 * Refuses a table, view or column named `__proto__`, which the printer would write inside `@@map` or
 * `@map` and the PSL source loses when it reads it.
 */
export function refuseUnwritableMappedName(kind: 'table' | 'view' | 'column', name: string): void {
  refuseNameThePslSourceLoses(kind, name);
}

/**
 * Refuses a name the printer writes where PSL reads an identifier: a namespace, model, field, value
 * object, enum, enum member, native enum, policy, role or index option key.
 */
export function refuseUnwritableName(kind: string, name: string): void {
  refuseNameThePslSourceLoses(kind, name);
  if (isPslIdentifier(name)) return;
  throw unsupported(
    `${kind} "${name}" is not a PSL identifier, so it cannot be written in Prisma 8 PSL.`,
    'PSL writes this name as an identifier: a letter or underscore, then letters, ASCII digits, underscores or hyphens, other than the number words `NaN` and `Infinity`.',
    'Rename it to an identifier, or keep authoring this contract in its current source.',
    { kind, name },
  );
}

/** The storage entry kinds the printer writes; any other kind is refused, whichever component defines it. */
const PRINTED_ENTRY_KINDS: ReadonlySet<string> = new Set([
  'table',
  'view',
  'valueSet',
  'valueObject',
  'native_enum',
  'rls',
  'policy',
  'role',
  'extension',
]);

export function refuseUnprintedEntryKinds(
  namespaceId: string,
  entries: SqlStorage['namespaces'][string]['entries'],
): void {
  for (const [kind, entities] of Object.entries(entries)) {
    if (PRINTED_ENTRY_KINDS.has(kind)) continue;
    const names = Object.keys(entities ?? {});
    if (names.length === 0) continue;
    throw unsupported(
      `namespace "${namespaceId}" declares ${names.length} "${kind}" ${names.length === 1 ? 'entity' : 'entities'} (${names.join(', ')}), which the Postgres printer cannot write.`,
      'The printer writes tables, views, value sets, value objects, native enums, row-level security settings, policies, roles and extensions, and no other entity kind.',
      KEEP_SOURCE,
      { namespaceId, kind, names },
    );
  }
}
