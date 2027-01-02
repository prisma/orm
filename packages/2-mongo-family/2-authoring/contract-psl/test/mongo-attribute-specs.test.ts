import type { ContractSourceContext } from '@internal/config/config-types';
import { emptyCodecLookup } from '@internal/framework-components/codec';
import { EMPTY_GENERATOR_FUNCTIONS } from '@internal/framework-components/components';
import type {
  ArgType,
  AttributeCtx,
  AttributeSpecContext,
  FieldAttributeSpecContext,
  ModelSymbol,
  Param,
  ParsedWrittenScalar,
  ResolvedEntityReference,
  SymbolTable,
} from '@internal/psl-parser';
import {
  buildSymbolTable,
  createBinder,
  createPslDiagnosticCollector,
  EMPTY_DATA_TYPES,
} from '@internal/psl-parser';
import type { PslSources } from '@internal/psl-parser/syntax';
import { parse } from '@internal/psl-parser/syntax';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  describeUnsupportedMongoAttribute,
  interpretModelAttribute,
  mongoAttributeSpecs,
} from '../src/mongo-attribute-specs';

function createBinderFor(symbolTable: SymbolTable, sources: PslSources) {
  const context: ContractSourceContext = {
    composedExtensions: [],
    defaultNamespaceId: 'unbound',
    composedExtensionContracts: new Map(),
    authoringContributions: {
      type: {},
      entityTypes: {},
      pslBlockDescriptors: {},
      modelAttributes: {},
      attributeSpecs: mongoAttributeSpecs,
      dataTypes: {},
    },
    pslDiagnostics: { describeUnsupportedAttribute: describeUnsupportedMongoAttribute },
    codecLookup: { ...emptyCodecLookup, descriptorFor: () => undefined },
    controlMutationDefaults: { defaultFunctionRegistry: new Map(), generatorDescriptors: [] },
    generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
    dataTypes: EMPTY_DATA_TYPES,
    resolvedInputs: [],
  };
  return createBinder({ capabilityMixins: [], symbolTable, sources, context }).binder;
}

function listMetadata<Ctx extends AttributeCtx>(type: ArgType<unknown, Ctx>) {
  if (type.kind !== 'list') throw new Error('argument is a list');
  return type;
}

function recordMetadata<Ctx extends AttributeCtx>(type: ArgType<unknown, Ctx>) {
  if (type.kind !== 'record') throw new Error('argument is a record');
  return type;
}

function oneOfMetadata<Ctx extends AttributeCtx>(type: ArgType<unknown, Ctx>) {
  if (type.kind !== 'oneOf') throw new Error('argument is oneOf');
  return type;
}

function funcCallMetadata<Ctx extends AttributeCtx>(type: ArgType<unknown, Ctx> | undefined) {
  if (type?.kind !== 'funcCall') throw new Error('argument is a function call');
  return type;
}

function positionalType<Ctx extends AttributeCtx>(spec: {
  readonly positional: readonly { readonly type: ArgType<unknown, Ctx> }[];
}): ArgType<unknown, Ctx> {
  const positional = spec.positional[0];
  if (positional === undefined) throw new Error('spec declares a positional argument');
  return positional.type;
}

function namedType<Ctx extends AttributeCtx>(
  spec: { readonly named: Readonly<Record<string, Param<unknown, Ctx>>> },
  key: string,
): ArgType<unknown, Ctx> {
  const type = spec.named[key];
  if (type === undefined) throw new Error(`spec declares named argument ${key}`);
  return type.type;
}

function contexts(): { model: AttributeSpecContext; field: FieldAttributeSpecContext } {
  const { document, sources } = parse(
    `
    model Widget {
      id   ObjectId @id @map("_id")
      name String
    }
  `,
    'test.prisma',
  );
  const { symbolTable } = buildSymbolTable({
    defaultNamespaceId: 'unbound',
    documents: [document],
    sources,
  });
  const model = symbolTable.defaultNamespace.models['Widget'];
  const field = model?.fields['name'];
  if (!model || !field) throw new Error('fixture declares Widget.name');
  const modelContext: AttributeSpecContext = {
    symbols: symbolTable,
    model,
    defaultFunctionRegistry: new Map(),
    generatorFunctions: EMPTY_GENERATOR_FUNCTIONS,
    dataTypes: EMPTY_DATA_TYPES,
  };
  return {
    model: modelContext,
    field: { ...modelContext, field, typeResolution: undefined, contributedType: undefined },
  };
}

describe('mongoAttributeSpecs', () => {
  it('returns the selected forward base declaration instead of a name', () => {
    const { document, sources } = parse(
      `model Variant { @@base(Base, "v") }
model Other { id Int32 }
model Base { id String }`,
      'test.prisma',
    );
    const { symbolTable } = buildSymbolTable({
      defaultNamespaceId: 'unbound',
      documents: [document],
      sources,
    });
    const model = symbolTable.defaultNamespace.models['Variant'];
    if (!model) throw new Error('missing variant');
    const node = model.attributes.find((attr) => attr.name === 'base')?.node;
    if (!node) throw new Error('missing base');
    const diagnostics = createPslDiagnosticCollector(sources);
    const value = interpretModelAttribute({
      node,
      symbols: symbolTable,
      spec: mongoAttributeSpecs.model.base(),
      model,
      sources,
      binder: createBinderFor(symbolTable, sources),
      diagnostics,
    });
    expectTypeOf(value).toEqualTypeOf<
      { base: ResolvedEntityReference<ModelSymbol>; value: ParsedWrittenScalar } | undefined
    >();
    expect(diagnostics.toExternal()).toEqual([]);
    expect(value?.base.declaration).toBe(symbolTable.defaultNamespace.models['Base']);
    expect(value?.base.namespace).toBe(symbolTable.defaultNamespace);
    expect(value?.value.written).toEqual({ kind: 'string', text: 'v' });
  });
  it('registers every Mongo built-in at its level', () => {
    expect({
      model: Object.keys(mongoAttributeSpecs.model).sort(),
      field: Object.keys(mongoAttributeSpecs.field).sort(),
    }).toEqual({
      model: ['base', 'discriminator', 'index', 'map', 'textIndex', 'unique'],
      field: ['id', 'map', 'onCreate', 'onUpdate', 'relation', 'unique'],
    });
  });

  it('yields a model-level spec named by its key from every model factory', () => {
    const { model } = contexts();
    const produced = Object.entries(mongoAttributeSpecs.model).map(([name, factory]) => {
      const spec = factory(model);
      return { key: name, name: spec.name, level: spec.level };
    });
    expect(produced).toEqual(
      Object.keys(mongoAttributeSpecs.model).map((name) => ({ key: name, name, level: 'model' })),
    );
  });

  it('yields a field-level spec named by its key from every field factory', () => {
    const { field } = contexts();
    const produced = Object.entries(mongoAttributeSpecs.field).map(([name, factory]) => {
      const spec = factory(field);
      return { key: name, name: spec.name, level: spec.level };
    });
    expect(produced).toEqual(
      Object.keys(mongoAttributeSpecs.field).map((name) => ({ key: name, name, level: 'field' })),
    );
  });

  it('returns the same static spec object on every call', () => {
    const { model, field } = contexts();
    expect(mongoAttributeSpecs.model.map(model)).toBe(mongoAttributeSpecs.model.map(model));
    expect(mongoAttributeSpecs.field.relation(field)).toBe(
      mongoAttributeSpecs.field.relation(field),
    );
  });

  it('documents wildcard fields only for non-unique indexes', () => {
    const { model } = contexts();
    expect({
      index: mongoAttributeSpecs.model.index(model).positional[0]?.documentation,
      unique: mongoAttributeSpecs.model.unique(model).positional[0]?.documentation,
    }).toEqual({
      index:
        'The nonempty list of indexed fields, or paths into embedded documents such as `address.city`, optionally with sort directions or a wildcard scope.',
      unique:
        'The nonempty list of indexed fields, or paths into embedded documents such as `address.city`, optionally with sort directions. Wildcard scopes are not supported.',
    });
  });

  it('exposes stable index field alternatives from the actual factory', () => {
    const { model } = contexts();
    const fields = listMetadata(positionalType(mongoAttributeSpecs.model.index(model)));
    const element = oneOfMetadata(fields.of);

    expect(fields).toMatchObject({ kind: 'list', allowEmpty: false });
    expect(element.alternatives[0]).toMatchObject({ kind: 'fieldRef' });
    const wildcard = funcCallMetadata(element.alternatives[1]);
    expect(wildcard).toMatchObject({ kind: 'funcCall', name: 'wildcard' });
    expect(wildcard.signature.positional?.[0]).toMatchObject({ key: 'scope' });
    expect(wildcard.signature.positional?.[0]?.type).toMatchObject({
      kind: 'identifier',
      name: undefined,
      optional: true,
    });
    expect(element.alternatives.slice(2).map((alt) => funcCallMetadata(alt).name)).toEqual([
      'sort',
    ]);

    const sortFunction = funcCallMetadata(element.alternatives[2]);
    expect(sortFunction.signature.positional?.[0]).toMatchObject({
      key: 'field',
      type: { kind: 'fieldRef' },
    });
    const sort = sortFunction.signature.positional?.[1];
    if (sort === undefined) throw new Error('sort direction argument is present');
    expect(sort.key).toBe('direction');
    expect(sortFunction.signature.named).toBeUndefined();
    expect(sortFunction.signature.documentation).toBe(
      'Selects an index field with an explicit sort direction.',
    );
    expect(sort.documentation).toBe('The index order for this field: `Asc` or `Desc`.');
    expect(oneOfMetadata(sort.type).alternatives).toEqual([
      expect.objectContaining({ kind: 'identifier', name: 'Asc' }),
      expect.objectContaining({ kind: 'identifier', name: 'Desc' }),
    ]);
  });

  it('exposes nested optional index and text-index metadata from actual factories', () => {
    const { model } = contexts();
    const type = oneOfMetadata(namedType(mongoAttributeSpecs.model.index(model), 'type'));
    expect(type).toMatchObject({ kind: 'oneOf', optional: true });
    expect(type.alternatives).toEqual([
      expect.objectContaining({ kind: 'num', value: 1 }),
      expect.objectContaining({ kind: 'num', value: -1 }),
      expect.objectContaining({ kind: 'str', value: 'text' }),
      expect.objectContaining({ kind: 'str', value: '2dsphere' }),
      expect.objectContaining({ kind: 'str', value: '2d' }),
      expect.objectContaining({ kind: 'str', value: 'hashed' }),
    ]);

    const include = listMetadata(namedType(mongoAttributeSpecs.model.index(model), 'include'));
    expect(include).toMatchObject({ kind: 'list', optional: true });
    expect(include.of).toMatchObject({ kind: 'str', value: undefined });

    const weights = recordMetadata(
      namedType(mongoAttributeSpecs.model.textIndex(model), 'weights'),
    );
    expect(weights).toMatchObject({ kind: 'record', optional: true });
    expect(weights.of).toMatchObject({ kind: 'int', min: 1, max: 99_999 });
  });
});
