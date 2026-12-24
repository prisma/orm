import type {
  AttributeSpec,
  AttributeSpecContext,
  AttributeSpecNamespace,
  Binder,
  DescribeUnsupportedAttribute,
  FieldAttributeCtx,
  FieldAttributeSpecContext,
  FieldSymbol,
  InferAttr,
  ModelAttributeCtx,
  ModelSymbol,
  ResolvedAttribute,
  SymbolTable,
  UnrestrictedIdentifierArgType,
  UnsupportedAttribute,
} from '@internal/psl-parser';
import {
  bool,
  diagnosticSource,
  entityRef,
  fieldAttribute,
  fieldRef,
  funcCall,
  generatorAttributeSpec,
  identifier,
  int,
  interpretAttribute,
  json,
  leafDiagnostic,
  list,
  modelAttribute,
  num,
  oneOf,
  optional,
  type PslDiagnosticCollector,
  record,
  referencedFieldRef,
  str,
  writtenScalar,
} from '@internal/psl-parser';
import type {
  ExpressionAst,
  FieldAttributeAst,
  ModelAttributeAst,
  PslSources,
} from '@internal/psl-parser/syntax';
import { FunctionCallAst, IdentifierAst, PathExprAst } from '@internal/psl-parser/syntax';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok } from '@internal/utils/result';
import type { FutureCase } from '@internal/utils/types';

function buildModelAttributeCtx(input: {
  readonly symbols: SymbolTable;
  readonly selfModel: ModelSymbol;
  readonly sources: PslSources;
  readonly binder: Binder;
}): ModelAttributeCtx {
  return {
    sources: input.sources,
    selfModel: input.selfModel,
    binder: input.binder,
    symbols: input.symbols,
  };
}

function buildFieldAttributeCtx(input: {
  readonly symbols: SymbolTable;
  readonly selfModel: ModelSymbol;
  readonly field: FieldSymbol;
  readonly sources: PslSources;
  readonly binder: Binder;
}): FieldAttributeCtx {
  return {
    sources: input.sources,
    selfModel: input.selfModel,
    field: input.field,
    binder: input.binder,
    symbols: input.symbols,
  };
}

const UNLOWERED_FIELD_ATTRIBUTE_HINTS: ReadonlyMap<string, string> = new Map([
  ['updatedAt', 'Use @onCreate(now()) @onUpdate(now()), or type the field temporal.UpdatedAt.'],
]);

const DEFAULT_NOW_HINT = 'Use @onCreate(now()) instead; MongoDB has no database defaults.';

/** The hint for an attribute MongoDB PSL does not lower, naming what to write instead. */
export function unloweredAttributeHint(attribute: ResolvedAttribute): string | undefined {
  if (attribute.name === 'default' && attribute.args[0]?.value.replace(/\s/g, '') === 'now()') {
    return DEFAULT_NOW_HINT;
  }
  return UNLOWERED_FIELD_ATTRIBUTE_HINTS.get(attribute.name);
}

function ownerDeclaration(owner: UnsupportedAttribute['owner']) {
  switch (owner.kind) {
    case 'model':
      return { label: 'Model', node: owner.node };
    case 'compositeType':
      return { label: 'Composite type', node: owner.node };
    case 'mixin':
      return { label: 'Mixin', node: owner.node };
    default: {
      const later: FutureCase = owner.kind;
      throw new InvariantError(
        `The binder reported an unsupported attribute on a declaration of kind "${later}".`,
      );
    }
  }
}

export function describeUnsupportedMongoAttribute(
  sources: PslSources,
): DescribeUnsupportedAttribute {
  return ({ attribute, level, owner, field }) => {
    if (level === 'model') {
      const declaration = ownerDeclaration(owner);
      return {
        code: 'PSL_UNSUPPORTED_MODEL_ATTRIBUTE',
        message: `${declaration.label} "${owner.name}" uses unsupported attribute "@@${attribute.name}"`,
        ...diagnosticSource(sources, declaration.node.syntax).at(attribute.span),
      };
    }
    if (field === undefined) return undefined;
    const base = `Field "${owner.name}.${field.name}" uses unsupported attribute "@${attribute.name}"`;
    const hint = unloweredAttributeHint(attribute);
    return {
      code: 'PSL_UNSUPPORTED_FIELD_ATTRIBUTE',
      message: hint === undefined ? base : `${base}. ${hint}`,
      ...diagnosticSource(sources, field.node.syntax).at(attribute.span),
    };
  };
}

// Interpret a model-level attribute node against its spec, draining any parse
// failures into `diagnostics`. Returns the typed value, or `undefined` on
// failure so the caller can apply its own default/absence handling.
export function interpretModelAttribute<Out>(input: {
  readonly symbols: SymbolTable;
  readonly node: ModelAttributeAst;
  readonly spec: AttributeSpec<Out, ModelAttributeCtx>;
  readonly model: ModelSymbol;
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): Out | undefined {
  const result = interpretAttribute(
    input.node,
    input.spec,
    buildModelAttributeCtx({
      symbols: input.symbols,
      selfModel: input.model,
      sources: input.sources,
      binder: input.binder,
    }),
  );
  if (!result.ok) {
    input.diagnostics.push(...result.failure);
    return undefined;
  }
  return result.value;
}

// Interpret a field-level attribute node against its spec, draining any parse
// failures into `diagnostics`. Returns the typed value, or `undefined` on
// failure so the caller can apply its own default/absence handling.
export function interpretFieldAttribute<Out>(input: {
  readonly symbols: SymbolTable;
  readonly node: FieldAttributeAst;
  readonly spec: AttributeSpec<Out, FieldAttributeCtx>;
  readonly model: ModelSymbol;
  readonly field: FieldSymbol;
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): Out | undefined {
  const result = interpretAttribute(
    input.node,
    input.spec,
    buildFieldAttributeCtx({
      symbols: input.symbols,
      selfModel: input.model,
      field: input.field,
      sources: input.sources,
      binder: input.binder,
    }),
  );
  if (!result.ok) {
    input.diagnostics.push(...result.failure);
    return undefined;
  }
  return result.value;
}

export const mapModelSpec = modelAttribute('map', {
  documentation: 'Maps this model to a MongoDB collection name.',
  positional: [
    { key: 'name', type: str(), documentation: 'The collection name stored in MongoDB.' },
  ],
});
export const mapFieldSpec = fieldAttribute('map', {
  documentation: 'Maps this field to a stored document key.',
  positional: [{ key: 'name', type: str(), documentation: 'The key stored in MongoDB documents.' }],
});
export const idFieldSpec = fieldAttribute('id', {
  documentation:
    'Marks the field stored as `_id`, the document’s id. The field must be stored as `_id`: name it `_id` or add `@map("_id")`. A model may leave `@id` out; its documents still get an ObjectId `_id`.',
});
const indexMapArg = {
  type: optional(str()),
  documentation:
    'The name MongoDB stores the index under. Without it, the index is named after its keys and directions, such as `email_1`.',
};

export const uniqueFieldSpec = fieldAttribute('unique', {
  documentation: 'Requires values in this field to be unique across the collection.',
  named: { map: indexMapArg },
});

export const relationFieldSpec = fieldAttribute('relation', {
  documentation:
    'Names a relation and associates local fields with fields on the referenced model.',
  positional: [
    {
      key: 'name',
      type: optional(str()),
      documentation: 'The relation name used to pair both sides. May also be supplied by name.',
    },
  ],
  named: {
    name: {
      type: optional(str()),
      documentation:
        'The relation name used to pair both sides. Cannot also be supplied positionally.',
    },
    fields: {
      type: optional(list(fieldRef(), { allowEmpty: false, unique: true })),
      documentation: 'The ordered local fields holding references to related documents.',
    },
    references: {
      type: optional(list(referencedFieldRef(), { allowEmpty: false, unique: true })),
      documentation: 'The corresponding fields on the referenced model.',
    },
  },
});
export type RelationFieldOutput = InferAttr<typeof relationFieldSpec>;

export const discriminatorModelSpec = modelAttribute('discriminator', {
  documentation: 'Selects the field that distinguishes inheritance variants in this collection.',
  positional: [
    { key: 'field', type: fieldRef(), documentation: 'The discriminator field on this model.' },
  ],
});
export function baseModelSpec() {
  return modelAttribute('base', {
    documentation: 'Declares this model as a variant of a base model.',
    positional: [
      {
        key: 'base',
        type: entityRef({ kind: 'model' }),
        documentation: 'The base model to inherit from.',
      },
      {
        key: 'value',
        type: writtenScalar(str()),
        documentation:
          "The discriminator value identifying this variant, a value of the discriminator field's type.",
      },
    ],
  });
}

function dottedPath(arg: ExpressionAst): string | undefined {
  return PathExprAst.cast(arg.syntax)?.path().join('.');
}

/** The direction in Prisma 6's form of a sort, `name(sort: Desc)`. */
function prisma6Sort(call: FunctionCallAst): 'Asc' | 'Desc' | undefined {
  for (const arg of call.args()) {
    const value = arg.value();
    const direction = value === undefined ? undefined : IdentifierAst.cast(value.syntax)?.name();
    if (arg.name()?.name() === 'sort' && (direction === 'Asc' || direction === 'Desc')) {
      return direction;
    }
  }
  return undefined;
}

/** A call that names an index field as Prisma 6 does: any call on a path, and one on a field with `sort:`. */
function fieldCall(arg: ExpressionAst): FunctionCallAst | undefined {
  const call = FunctionCallAst.cast(arg.syntax);
  if (call === undefined) return undefined;
  const [name, ...rest] = call.path();
  if (rest.length > 0) return call;
  const isIndexFunction = name === 'sort' || name === 'wildcard';
  return isIndexFunction || prisma6Sort(call) === undefined ? undefined : call;
}

/**
 * A field of the model, or a path to a field inside an embedded document, such as `address.city`. It keeps the kind `fieldRef`, so that the binder reports an unknown field and the editor completes field names; the builder resolves a path.
 */
function indexFieldRef(): ReturnType<typeof fieldRef> {
  const field = fieldRef();
  return {
    ...field,
    claims: (arg) => dottedPath(arg) !== undefined || fieldCall(arg) !== undefined,
    parse: (arg, ctx) => {
      const path = dottedPath(arg);
      if (path !== undefined) return ok(path);
      const call = fieldCall(arg);
      if (call === undefined) return field.parse(arg, ctx);
      const name = call.path().join('.');
      const direction = prisma6Sort(call);
      return notOk([
        leafDiagnostic(
          ctx,
          arg,
          `"${name}" is a field, not a function. Write ${direction === undefined ? name : `sort(${name}, ${direction})`}.`,
        ),
      ]);
    },
  };
}

/** The scope of a wildcard: any name, which the builder resolves, or a path. */
function wildcardScope(): UnrestrictedIdentifierArgType {
  const name = identifier();
  return {
    ...name,
    parse: (arg, ctx) => {
      const path = dottedPath(arg);
      return path === undefined ? name.parse(arg, ctx) : ok(path);
    },
  };
}

const indexFieldElement = oneOf(
  indexFieldRef(),
  funcCall('wildcard', {
    documentation: 'Indexes document fields using a MongoDB wildcard index.',
    positional: [
      {
        key: 'scope',
        type: optional(wildcardScope()),
        documentation: 'The field path to index recursively. Omit to index all document fields.',
      },
    ],
  }),
  funcCall('sort', {
    documentation: 'Selects an index field with an explicit sort direction.',
    positional: [
      {
        key: 'field',
        type: indexFieldRef(),
        documentation:
          'The field to index: a field of the model, or a path into an embedded document, such as `address.city`.',
      },
      {
        key: 'direction',
        type: oneOf(
          identifier('Asc', { documentation: 'Sort ascending.' }),
          identifier('Desc', { documentation: 'Sort descending.' }),
        ),
        documentation: 'The index order for this field: `Asc` or `Desc`.',
      },
    ],
  }),
);

const collationNamedArgs = {
  collationLocale: {
    type: optional(str()),
    documentation: 'The ICU locale used for string comparison, or `simple` for binary comparison.',
  },
  collationStrength: {
    type: optional(oneOf(num(1), num(2), num(3), num(4), num(5))),
    documentation:
      'The collation comparison level, from `1` (primary differences) through `5` (identical).',
  },
  collationCaseLevel: {
    type: optional(bool()),
    documentation: 'Whether case differences are compared at strength `1` or `2`.',
  },
  collationCaseFirst: {
    type: optional(oneOf(str('upper'), str('lower'), str('off'))),
    documentation: 'Whether uppercase or lowercase sorts first, or `off` for the locale default.',
  },
  collationNumericOrdering: {
    type: optional(bool()),
    documentation: 'Whether numeric strings are compared as numbers rather than lexicographically.',
  },
  collationAlternate: {
    type: optional(oneOf(str('non-ignorable'), str('shifted'))),
    documentation:
      'Whether punctuation and whitespace are significant or shifted to a later comparison level.',
  },
  collationMaxVariable: {
    type: optional(oneOf(str('punct'), str('space'))),
    documentation:
      'Which characters are ignored when alternate handling is `shifted`: punctuation or spaces.',
  },
  collationBackwards: {
    type: optional(bool()),
    documentation: 'Whether secondary differences, such as accents, are compared in reverse order.',
  },
  collationNormalization: {
    type: optional(bool()),
    documentation: 'Whether strings are checked and normalized before comparison.',
  },
};

function buildIndexModelSpec(name: 'index' | 'unique') {
  return modelAttribute(name, {
    documentation:
      name === 'unique'
        ? 'Declares a unique MongoDB index over the selected fields.'
        : 'Declares a MongoDB index over the selected fields.',
    positional: [
      {
        key: 'fields',
        type: list(indexFieldElement, { allowEmpty: false }),
        documentation:
          name === 'unique'
            ? 'The nonempty list of indexed fields, or paths into embedded documents such as `address.city`, optionally with sort directions. Wildcard scopes are not supported.'
            : 'The nonempty list of indexed fields, or paths into embedded documents such as `address.city`, optionally with sort directions or a wildcard scope.',
      },
    ],
    named: {
      map: indexMapArg,
      type: {
        type: optional(
          oneOf(num(1), num(-1), str('text'), str('2dsphere'), str('2d'), str('hashed')),
        ),
        documentation:
          'The MongoDB index key type: ascending `1`, descending `-1`, text, geospatial, or hashed.',
      },
      sparse: {
        type: optional(bool()),
        documentation: 'Whether documents missing indexed fields are omitted from the index.',
      },
      expireAfterSeconds: {
        type: optional(int()),
        documentation: 'The expiration interval in seconds for a TTL index.',
      },
      filter: {
        type: optional(json()),
        documentation:
          'A JSON partial-filter expression limiting which documents are indexed. It names fields as MongoDB stores them, by their `@map` name.',
      },
      include: {
        type: optional(list(str())),
        documentation:
          'Document paths included in the wildcard index projection, named as MongoDB stores them.',
      },
      exclude: {
        type: optional(list(str())),
        documentation:
          'Document paths excluded from the wildcard index projection, named as MongoDB stores them.',
      },
      default_language: {
        type: optional(str()),
        documentation: 'The default language for text-index tokenization and stemming.',
      },
      languageOverride: {
        type: optional(str()),
        documentation: 'The document field that overrides the text-index language.',
      },
      ...collationNamedArgs,
    },
  });
}

function buildTextIndexModelSpec() {
  return modelAttribute('textIndex', {
    documentation:
      'Declares a MongoDB text index with optional field weights and language settings.',
    positional: [
      {
        key: 'fields',
        type: list(indexFieldElement, { allowEmpty: false }),
        documentation:
          'The nonempty list of fields, or paths into embedded documents, whose text is indexed.',
      },
    ],
    named: {
      map: indexMapArg,
      filter: {
        type: optional(json()),
        documentation:
          'A JSON partial-filter expression limiting which documents are indexed. It names fields as MongoDB stores them, by their `@map` name.',
      },
      weights: {
        type: optional(record(int({ min: 1, max: 99_999 }))),
        documentation:
          'Relative text-search weights by field, each from `1` through `99999`. Fields are named as MongoDB stores them, by their `@map` name.',
      },
      language: {
        type: optional(str()),
        documentation: 'The default language for tokenization and stemming.',
      },
      languageOverride: {
        type: optional(str()),
        documentation: 'The document field that overrides the text-index language.',
      },
      ...collationNamedArgs,
    },
  });
}

function staticModelSpec<Spec>(spec: Spec): (ctx: AttributeSpecContext) => Spec {
  return () => spec;
}

function staticFieldSpec<Spec>(spec: Spec): (ctx: FieldAttributeSpecContext) => Spec {
  return () => spec;
}

export const mongoAttributeSpecs = {
  model: {
    map: staticModelSpec(mapModelSpec),
    discriminator: staticModelSpec(discriminatorModelSpec),
    base: baseModelSpec,
    index: staticModelSpec(buildIndexModelSpec('index')),
    unique: staticModelSpec(buildIndexModelSpec('unique')),
    textIndex: staticModelSpec(buildTextIndexModelSpec()),
  },
  field: {
    id: staticFieldSpec(idFieldSpec),
    unique: staticFieldSpec(uniqueFieldSpec),
    map: staticFieldSpec(mapFieldSpec),
    relation: staticFieldSpec(relationFieldSpec),
    onCreate: generatorAttributeSpec('onCreate'),
    onUpdate: generatorAttributeSpec('onUpdate'),
  },
} as const satisfies AttributeSpecNamespace;
