---
changes:
  - id: data-type-param-keys
    summary: |
      A data type with a parameter schema now declares its parameters beside it as `paramKeys`, each one `'required'` or `'optional'`, in `sqlDataType(...)` from `@prisma/orm-family-sql/contract/data-type`, `mongoDataType(...)` from `@prisma/orm-family-mongo/contract/data-type` and `dataType(...)` from `@prisma/orm-framework/components/codec`. A declaration with `params` and no `paramKeys` no longer type-checks, and fails at run time with an `InvariantError`. A declaration without `params` must now have parameters that name no keys and narrow no values: the broad `DataTypeParams`, `{}` or `Record<never, never>`. So a declaration without `params` whose hooks are typed with other parameters, taken by `normalize`, `catalogParams` or `render` or returned by `fromReported`, or given as a type argument, no longer type-checks either: it must declare `params`. `params` is now typed as a Standard Schema (`StandardSchemaV1` from `@standard-schema/spec`), so a schema built by any copy of arktype is accepted without a cast and its refusals are honoured. A type constructor may map an argument only onto a key the data type's `paramKeys` declares.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\([\s\S]*?\bparams\s*[:,}]'
        - '(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\([\s\S]*?\b(?:normalize|catalogParams|render|fromReported)\b'
  - id: data-type-schema-key-helpers-removed
    summary: |
      `objectSchemaKeys`, `requiredSchemaKeys` and `schemaKeysAllowing` are no longer exported by `@prisma/orm-framework/components` and `@prisma/orm-framework/components/codec`. Read a data type's parameters from its `paramKeys` instead, or call `requiredParamKeys(type)`. `DataType.params` is a Standard Schema: check parameters with `dataTypeParamsProblem(type, params)` or `params['~standard'].validate(value)`, not by calling it.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\w$])(?:objectSchemaKeys|requiredSchemaKeys|schemaKeysAllowing)(?![\w$])'
        - '\.params\s*(?:\?\.)?\s*\('
  - id: data-type-params-not-arktype
    summary: |
      `DataType.params`, `SqlDataType.params`, `DataTypeSpec.params` and `SqlDataTypeSpec.params` are a Standard Schema, not arktype's `Type`, so arktype's members on them no longer type-check: `dataType.params.and(...)`, `typeof dataType.params.infer`, `.allows(...)`, `.json` and the rest. `DataTypeSpec` from `@prisma/orm-framework/components/codec`, `SqlDataTypeSpec` from `@prisma/orm-family-sql/contract/data-type` and `MongoDataTypeSpec` from `@prisma/orm-family-mongo/contract/data-type` now depend on their parameter type, so an interface that extends one with no type argument, or with a type parameter, no longer compiles, and a function generic over the parameters that removes its own fields from a spec by rest destructuring and passes the rest on no longer type-checks.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\.params\s*(?:\?\.|\.)\s*(?:and|or|merge|pipe|narrow|infer|inferIn|inferOut|json|expression|allows|assert|keyof|omit|pick|partial|describe|configure|onUndeclaredKey|onDeepUndeclaredKey|toJsonSchema|brand|satisfying)(?![\w$])'
        - '\bextends\s+(?:Sql|Mongo)?DataTypeSpec(?![\w$])'
        - '\{[^{}]*\.\.\.\s*([\w$]+)\s*\}\s*[=:][\s\S]*?(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\(\s*[^,()]+,\s*\1\s*,?\s*\)'
---

# Data types declare their parameter keys

## `data-type-param-keys`

Add `paramKeys` beside every `params` in a data type declaration. List each key of the parameter schema, in the schema's order, as `'required'` when the schema requires it and `'optional'` when the schema lets it be absent. In an arktype schema an optional key is written with a trailing `?`, such as `'srid?'`; another library marks it its own way. Leave out arktype's `'+'` key, which is not a parameter. For a schema of a union, list every key any member lists, as `'required'` only when every member requires it. A declaration without `params` needs no change, unless its parameters name keys or narrow their values (see below).

When `params` names a schema declared as a constant, such as `geometryParams`, declare its keys once, right after that constant's statement, as a constant named after it with `Params` replaced by `ParamKeys`, written `as const satisfies DataTypeParamKeysOf<typeof geometryParams.infer>`, and write `paramKeys` on the line after `params`. Import `DataTypeParamKeysOf` as a type from `@prisma/orm-framework/components/codec`, in the file's existing import from that module when it has one. For a schema that is not built with arktype, write `DataTypeParamKeysOf<StandardSchemaV1.InferInput<typeof geometryParams>>`.

```ts
// before
export const geometryParams = arktype({ '+': 'reject', 'srid?': 'number.integer >= 1' });

export const geometry = sqlDataType('acme/geometry', {
  params: geometryParams,
  texts: [{ text: 'geometry({srid})', written: true, catalog: true }],
  read: readGeometry,
});

// after
export const geometryParams = arktype({ '+': 'reject', 'srid?': 'number.integer >= 1' });

const geometryParamKeys = { srid: 'optional' } as const satisfies DataTypeParamKeysOf<typeof geometryParams.infer>;

export const geometry = sqlDataType('acme/geometry', {
  params: geometryParams,
  paramKeys: geometryParamKeys,
  texts: [{ text: 'geometry({srid})', written: true, catalog: true }],
  read: readGeometry,
});
```

When `params` is written inline, write the keys inline on the next line: `paramKeys: { srid: 'optional' },`. The compiler checks `paramKeys` against the schema, inline or through `satisfies`: a missing key, an extra key, or `'optional'` for a required key is a type error. A constant without `satisfies` is not checked for an extra key.

A declaration without `params` must have parameters that name no keys and narrow no values: the broad `DataTypeParams` (or `SqlTypeParams`), `{}` or `Record<never, never>`. The compiler checks this on the parameter type, so a declaration without `params` no longer type-checks when `normalize`, `catalogParams` or `render` is typed to take other parameters, such as `normalize: (params: { readonly length?: number }) => …` or `(params: Readonly<Record<string, number>>) => …`, when `fromReported` returns parameters with named keys, or when the call gives such parameters as a type argument. Nothing checks those parameters before the hooks read them. Add a schema of those parameters as `params`, with its `paramKeys`. A hook whose parameters are not annotated, or are typed as the broad parameters, needs no change. The compiler does not catch a hook that is generic over its parameters, such as `<P extends { readonly length?: number }>(params: P) => …`, or one typed `DataTypeParams & { readonly length?: number }`: such a declaration still compiles without `params`, but its hook reads parameters nothing has checked, so give it a schema too. A file this change's detection matches can also declare a hook that needs no change, or call a function named `render` or `normalize` that is not a hook; leave those alone.

Remove any cast that made a schema from another copy of arktype fit `params`, such as `as unknown as Type<…>`. The cast is no longer needed, and parameters that schema refuses are now refused with `CONTRACT.TYPE_PARAMS_INVALID`.

A type-constructor argument gives a parameter of the data type. A key a codec keeps for itself is set by the codec's TypeScript column helper, never by a type constructor, so a type constructor that maps an argument onto a key only the codec's own `paramsSchema` declares is now refused when the stack is assembled. Remove that argument from the type constructor and set the key through the codec's column helper. Here the codec `acme/text@1` keeps `collation` for itself, beside its data type's `length`:

```ts
// before
export const acmeAuthoringTypes = {
  acme: {
    Text: {
      kind: 'typeConstructor',
      args: [
        { kind: 'value', dataType: 'pg/int4', name: 'length' },
        { kind: 'value', dataType: 'pg/text', name: 'collation', optional: true },
      ],
      output: {
        codecId: 'acme/text@1',
        typeParams: { length: { kind: 'arg', index: 0 }, collation: { kind: 'arg', index: 1 } },
      },
    },
  },
} as const satisfies AuthoringTypeNamespace;

// after
export const acmeAuthoringTypes = {
  acme: {
    Text: {
      kind: 'typeConstructor',
      args: [{ kind: 'value', dataType: 'pg/int4', name: 'length' }],
      output: {
        codecId: 'acme/text@1',
        typeParams: { length: { kind: 'arg', index: 0 } },
      },
    },
  },
} as const satisfies AuthoringTypeNamespace;

export function acmeTextColumn(
  length: number,
  collation?: string,
): ColumnTypeDescriptor<'acme/text@1'> & {
  readonly typeParams: { readonly length: number; readonly collation?: string };
} {
  return {
    codecId: 'acme/text@1',
    typeParams: collation === undefined ? { length } : { length, collation },
  };
}
```

`AuthoringTypeNamespace` is imported from `@prisma/orm-framework/components/authoring`, and `ColumnTypeDescriptor` from `@prisma/orm-framework/components/codec`. A TypeScript contract that wrote `field.column(type.acme.Text(10, 'C'))` writes `field.column(acmeTextColumn(10, 'C'))` instead; a call without the argument, such as `type.acme.Text(10)`, needs no change. PSL has no column helpers, so a PSL schema can no longer set the key. Do not add the key to the data type's `params` and `paramKeys`: the data type's parameters are the ones in its database type name, so the key would have to appear in a written text, and the migration planner would treat a change to it as a change of column type.

A file this change's detection matches can also contain an unrelated `params` property; change only data type declarations.

## `data-type-schema-key-helpers-removed`

Replace the removed helpers with the data type's own declaration:

```ts
// before
const keys = objectSchemaKeys(type.params) ?? [];
const required = requiredSchemaKeys(type.params) ?? [];

// after
const keys = Object.keys(type.paramKeys ?? {});
const required = requiredParamKeys(type);
```

`schemaKeysAllowing(schema, value)` has no replacement: the framework no longer reads a schema's structure, so it cannot say which of a schema's keys accept a value. Remove the code that depended on that answer, or keep that logic in the extension, written against its own schema.

Replace a direct call of a data type's parameter schema:

```ts
// before
const refused = type.params?.(params) instanceof arktypeType.errors;

// after
const refused = dataTypeParamsProblem(type, params) !== undefined;
```

`dataTypeParamsProblem` is exported by `@prisma/orm-framework/components/codec`. A file this change's detection matches can also call an unrelated `params(...)` function; leave those calls alone.

## `data-type-params-not-arktype`

A codec with keys of its own built its `paramsSchema` from its data type's schema with `dataType.params.and(ownKeys)`. `dataType.params` is a Standard Schema and has no `and`. Join the data type's exported arktype schema constant with the codec's own keys instead:

```ts
// before
override readonly paramsSchema = acmeText.params.and(type({ 'collation?': 'string' }));

// after
override readonly paramsSchema = acmeTextParams.and(type({ 'collation?': 'string' }));
```

If the data type is in the same package as the codec, export its schema constant and join that. Only when the data type belongs to another package that does not export its schema, or builds it with another library or another copy of arktype than the codec's, write one arktype object schema that holds both the data type's parameters, with the same bounds, and the codec's own keys. That is the one place a bound is written twice; the contract check still runs the column's data type's own `params` when a column gives type parameters, so a copy that drifts can only refuse more. The codec's own keys stay in its `paramsSchema` only; they never go into the data type's `params` or `paramKeys`.

Replace other arktype members read from a data type's `params` with the same members of the exported schema constant, or with the Standard Schema interface:

```ts
// before
type Params = typeof acmeText.params.infer;
const ok = acmeText.params.allows(params);

// after
type Params = typeof acmeTextParams.infer;
const ok = dataTypeParamsProblem(acmeText, params) === undefined;
```

`DataTypeSpec`, `SqlDataTypeSpec` and `MongoDataTypeSpec` now depend on their parameter type: parameters that name keys or narrow their values need `params` and `paramKeys`, and parameters that do neither take both or neither. An interface that extends one of them with no type argument, or with a type parameter, no longer compiles. Make it a type alias of an intersection:

```ts
// before
interface AcmeDataTypeSpec<P extends SqlTypeParams> extends SqlDataTypeSpec<P> {
  readonly flavour: string;
}

// after
type AcmeDataTypeSpec<P extends SqlTypeParams> = SqlDataTypeSpec<P> & {
  readonly flavour: string;
};
```

An interface that extends one over concrete parameters, such as `interface AcmeDataTypeSpec extends SqlDataTypeSpec<AcmeParams>`, still compiles; leave it as it is.

A function generic over the parameters that takes such a spec, removes its own fields by rest destructuring and passes the rest to `dataType`, `sqlDataType` or `mongoDataType` no longer type-checks. The compiler's message mentions `exactOptionalPropertyTypes`, and may name a field of the spec such as `casts`, not the cause. Do not add a cast. Pass the whole spec: the three functions read only their own fields, so the extra fields are ignored.

```ts
// before
export function acmeDataType<P extends SqlTypeParams>(id: string, spec: AcmeDataTypeSpec<P>) {
  const { flavour, ...rest } = spec;
  return { ...sqlDataType(id, rest), flavour };
}

// after
export function acmeDataType<P extends SqlTypeParams>(id: string, spec: AcmeDataTypeSpec<P>) {
  return { ...sqlDataType(id, spec), flavour: spec.flavour };
}
```

If one of the function's own fields has the same name as a field of the spec, build the spec to pass with spread instead, as `sqlDataType(id, { ...spec, read })`. This change's detection matches a rest-destructured copy passed to one of the three functions; change it only when the destructured value is a data type spec. `SqlTypeParams` is exported by `@prisma/orm-family-sql/contract/data-type`.

A file this change's detection matches can also read `.params` of something that is not a data type, such as a route; change only reads of a data type's `params`.
