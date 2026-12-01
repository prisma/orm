---
changes:
  - id: data-type-param-keys
    summary: |
      A data type with a parameter schema now declares its parameters beside it as `paramKeys`, each one `'required'` or `'optional'`, in `sqlDataType(...)` from `@prisma/orm-family-sql/contract/data-type`, `mongoDataType(...)` from `@prisma/orm-family-mongo/contract/data-type` and `dataType(...)` from `@prisma/orm-framework/components/codec`. A declaration with `params` and no `paramKeys` no longer type-checks, and fails at run time with an `InvariantError`. `params` is now typed as a Standard Schema (`StandardSchemaV1` from `@standard-schema/spec`), so a schema built by any copy of arktype is accepted without a cast and its refusals are honoured. A type constructor may map an argument only onto a key the data type's `paramKeys` declares.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?:sqlDataType|mongoDataType|(?<![\w$.])dataType)\s*(?:<[^>]*>)?\s*\([\s\S]*?\bparams\s*[:,}]'
  - id: data-type-schema-key-helpers-removed
    summary: |
      `objectSchemaKeys`, `requiredSchemaKeys` and `schemaKeysAllowing` are no longer exported by `@prisma/orm-framework/components` and `@prisma/orm-framework/components/codec`. Read a data type's parameters from its `paramKeys` instead, or call `requiredParamKeys(type)`. `DataType.params` is a Standard Schema: check parameters with `dataTypeParamsProblem(type, params)` or `params['~standard'].validate(value)`, not by calling it.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\w$])(?:objectSchemaKeys|requiredSchemaKeys|schemaKeysAllowing)(?![\w$])'
        - '\.params\s*(?:\?\.)?\s*\('
---

# Data types declare their parameter keys

## `data-type-param-keys`

Add `paramKeys` beside every `params` in a data type declaration. List each key of the parameter schema, in the schema's order, as `'required'` when the schema requires it and `'optional'` when the key ends in `?`. Leave out arktype's `'+'` key, which is not a parameter. A declaration without `params` needs no change.

When `params` names a schema declared as a constant, such as `geometryParams`, declare its keys once, right after that constant's statement, as a constant named after it with `Params` replaced by `ParamKeys`, and write `paramKeys` on the line after `params`:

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

const geometryParamKeys = { srid: 'optional' } as const;

export const geometry = sqlDataType('acme/geometry', {
  params: geometryParams,
  paramKeys: geometryParamKeys,
  texts: [{ text: 'geometry({srid})', written: true, catalog: true }],
  read: readGeometry,
});
```

When `params` is written inline, write the keys inline on the next line: `paramKeys: { srid: 'optional' },`. The compiler checks `paramKeys` against the schema: a missing key, an extra key, or `'optional'` for a required key is a type error.

Remove any cast that made a schema from another copy of arktype fit `params`, such as `as unknown as Type<…>`. The cast is no longer needed, and parameters that schema refuses are now refused with `CONTRACT.TYPE_PARAMS_INVALID`.

A type constructor that maps an argument onto a parameter only the codec's own `paramsSchema` declares is now refused when the stack is assembled. Declare that parameter in the data type's `params` and `paramKeys`.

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

`schemaKeysAllowing(schema, value)` has no replacement. Ask the schema about the whole parameter set instead, with `dataTypeParamsProblem(type, params)`.

Replace a direct call of a data type's parameter schema:

```ts
// before
const refused = type.params?.(params) instanceof arktypeType.errors;

// after
const refused = dataTypeParamsProblem(type, params) !== undefined;
```

`dataTypeParamsProblem` is exported by `@prisma/orm-framework/components/codec`. A file this change's detection matches can also call an unrelated `params(...)` function; leave those calls alone.
