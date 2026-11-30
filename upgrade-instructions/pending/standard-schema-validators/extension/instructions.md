---
changes:
  - id: index-type-options-standard-schema
    summary: |
      An index type's options validator, `options` in `defineIndexTypes().add(...)` from `@prisma/orm-family-sql/contract/index-types`, is now typed as a Standard Schema (`StandardSchemaV1` from `@standard-schema/spec`) of the options an author writes, instead of arktype's `Type`. A registration written with arktype's `type(...)` needs no change, including one with a morph, a default or `.pipe`. Code that reads a registered entry's `options` back and calls it, whether from `entries`, from `registry.get(...)`, or through a value typed `IndexTypeEntry`, no longer type-checks: call `options['~standard'].validate(value)` and read its `issues` instead.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '^(?=[\s\S]*(?:\.entries\s*(?:\[|\.\w)|IndexTypeEntry|IndexTypeRegistry|indexTypeRegistryOf|defineIndexTypes|indexTypes))[\s\S]*\.options\s*(?:\?\.)?\('
  - id: data-type-params-same-arktype-copy
    summary: |
      A data type's parameter schema, `params` in `sqlDataType(...)`, is unchanged and still typed as arktype's `Type`. Build it with the same copy of arktype as `@prisma/orm-family-sql`, and never cast around a type error there.
    detection:
      glob: "**/*.{ts,mts,cts}"
      contains:
        - "sqlDataType("
---

## `index-type-options-standard-schema`

An extension that registers index types with arktype's `type(...)` has nothing to change, whichever arktype 2 version it uses. Prisma now checks the options through the validator's Standard Schema interface, so a validator built by another copy of arktype than Prisma's is checked correctly, and a validator that answers asynchronously is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`. The index type's options are typed as the validator's input, which is what an author writes, so a validator with a morph such as `string.numeric.parse` now types its options as the string it parses.

If the extension's code or tests call a registered entry's validator directly, replace the call. This applies wherever the entry comes from: `indexTypes.entries`, `registry.get(...)`, a variable, or a function parameter typed `IndexTypeEntry`. A file this change's detection matches can also call an unrelated `options(...)` function; leave those calls alone.

```ts
// before
const result = indexTypes.entries[0].options({ key_column: 'id' });

// after
const result = indexTypes.entries[0].options['~standard'].validate({ key_column: 'id' });
if (result instanceof Promise) throw new Error('the validator must be synchronous');
const problems = result.issues; // undefined when the options are valid
```

## `data-type-params-same-arktype-copy`

A data type's parameter schema (`params` in `sqlDataType(...)`) is still typed as arktype's `Type`. Build it with the same copy of arktype as `@prisma/orm-family-sql`: `pnpm why arktype` should list one copy. The same version is not enough, because two installs of one version are two copies. Prisma's check of a data type's parameters does not recognise the errors of a schema from another copy, so the parameters that schema refuses pass. For example, with `params` requiring `length >= 1` and built by another copy, `renderSqlTypeName(bit, { length: 0 })` writes `bit(0)` instead of raising `CONTRACT.TYPE_PARAMS_INVALID`, and that text reaches a migration's DDL. A cast that silences a type mismatch between two arktype `Type`s does not help: it compiles, and the parameters are still not checked.
