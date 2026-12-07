---
changes:
  - id: orm-update-one-type-argument
    summary: |
      `updateFirst` on an ORM collection has a second type parameter, so a call with one explicit type argument, such as `updateFirst<typeof posts>(...)`, no longer compiles. Remove the type argument.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.update(?:First)?<'
  - id: orm-update-first-parameter-field
    summary: |
      A type that reads a field from the first parameter of `updateFirst`, such as `Parameters<Db['public']['Post']['updateFirst']>[0]['comments']`, no longer compiles. Write `MutationUpdateInput<Contract, 'Post'>['comments']`. For a scalar field, write `ScalarUpdateInput<Contract, 'Post'>['title']`, which has the type the parameter's field had; `MutationUpdateInput<Contract, 'Post'>['title']` now also includes `Expression`. In code generic over the model, read a relation callback's mutator with `... extends (mutator: infer P) => unknown ? P : never` instead of `Parameters<NonNullable<MutationUpdateInput<C, M>[R]>>`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'Parameters<[^>]*update[^>]*>\[0\]\['
        - 'Parameters<NonNullable<MutationUpdateInput<'
  - id: orm-update-function-on-model-without-relations
    summary: |
      On a model without relations, a function passed to `updateFirst` compiled as the object form and the call changed nothing; it is now the callback form, and the values it returns are written. An object held in a variable with no field of the model and a key that is not a field compiled and failed with `ORM.FIELD_UNKNOWN`; it no longer compiles. Do not edit such a call: report it to the user, say what it did before and what it does now, and ask.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.update(?:First)?\(\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>(?!\s*\[)'
        - '\.update(?:First)?\(\s*(?:async\s+)?function\b'
        - '\.update(?:First)?\(\s*[\w$.]+\s*\)(?!\s*\.digest\()'
  - id: orm-update-callback-list-expression-for-scalar-field
    summary: |
      In the callback of `updateFirst`, `updateAll` and `updateAndCount`, an expression whose type is a list (`many: true`) set to a field that is not a list no longer compiles; the database refused that statement before. The type error finds it. Do not edit such a call: report it to the user and ask which value was meant.
  - id: orm-update-input-scalar-field-expression
    summary: |
      A scalar field of `MutationUpdateInput`, such as `MutationUpdateInput<Contract, 'Post'>['title']`, now also has the type `Expression`, so code that reads it as a plain value, or passes a `MutationUpdateInput` value as the `update` part of `upsert`, no longer compiles. Use `ScalarUpdateInput<Contract, 'Post'>`, which has the plain field types.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'MutationUpdateInput<'
---

# `updateFirst` takes a callback

`updateFirst` on an ORM collection from `@prisma/orm-postgres/orm-client` and the other database entries now takes a callback that returns the values to set, as `updateAll` and `updateAndCount` do.

`updateFirst` is the method that was named `update` before the change `orm-update-first-delete-first` of the same release. The detection patterns below match both names, so a call is found whether that rename has been applied to the code or not; the instructions name the method `updateFirst`.

## `orm-update-one-type-argument`

`updateFirst` has two type parameters. Remove an explicit type argument from a call to `updateFirst`; the types are inferred from the argument.

## `orm-update-first-parameter-field`

The first parameter of `updateFirst` is a union of the object form and the callback, so a type that indexes it by a field no longer compiles. `MutationUpdateInput<Contract, 'Post'>['comments']` names the type that `Parameters<Db['public']['Post']['updateFirst']>[0]['comments']` named. For a scalar field, write `ScalarUpdateInput<Contract, 'Post'>['title']`, which has the type the parameter's field had; `MutationUpdateInput<Contract, 'Post'>['title']` now also includes `Expression`. In a type generic over the model `M`, `Parameters<NonNullable<MutationUpdateInput<C, M>[R]>>` no longer compiles; write `NonNullable<MutationUpdateInput<C, M>[R]> extends (mutator: infer P) => unknown ? P : never`.

## `orm-update-function-on-model-without-relations`

On a model without relations, `updateFirst` accepted two arguments as its object form that it now treats differently:

- A function, such as `updateFirst(() => ({ body: 'x' }))`, ran as `updateFirst({})`: it read the row and changed nothing. Now it is the callback form: it is called, its result is type-checked, and the values it returns are written. A function whose result is not an object of the model's fields, such as `() => 5`, no longer compiles.
- An object held in a variable, with no field of the model and a key that is not a field, compiled (an object literal was already refused) and failed at run time with `ORM.FIELD_UNKNOWN`. Now it does not compile.

So a call that still compiles after the upgrade can write where it wrote nothing before, and a call that no longer compiles must not be changed to compile. The first two patterns find a function written inline in the call; the third finds a call whose argument is a name, which can be a function passed by name or an object held in a variable. An object held in a variable is also found by the new type error. A function passed by name is found by the type error only when its result does not type-check; when it does, the call compiles as before and only the third pattern, or reading each `updateFirst` call on a model without relations, finds it. The detection also finds `update` calls that are not on an ORM collection, such as `table.update(callback)` of the SQL query builder and `hash.update(content)` of `node:crypto`, which this change does not affect; check that a call is on an ORM collection of a model without relations before reporting it. Do not edit such a call. Report each one to the user and ask: for a function, say that before the upgrade the call changed nothing and that now it writes the values the function returns, or does not compile; for an object, say that before the upgrade the call failed with `ORM.FIELD_UNKNOWN` and that now it does not compile.

## `orm-update-callback-list-expression-for-scalar-field`

The callback form of `updateAll` and `updateAndCount`, released in `8.0.0-rc.26`, accepted an expression whose type is a list, with `many: true` in its `returnType`, as the value of a field that is not a list, and the database refused the `UPDATE` it sent. The callbacks of `updateFirst`, `updateAll` and `updateAndCount` now refuse it at compile time. No pattern finds such a call; the new type error names the field. The call is a mistake, and which value was meant cannot be known from the code: do not edit it. Report each one to the user, say that the database refused it before and that it no longer compiles, and ask.

## `orm-update-input-scalar-field-expression`

The object form of `updateFirst`, `updateAll` and `updateAndCount` now takes the values their callback returns: for each scalar field, a plain value or an expression, with the same checks. A call that passes an object to one of them compiles as before, except in the case `orm-update-function-on-model-without-relations` describes. `MutationUpdateInput`, the type of the object `updateFirst` takes, changed with it: the type of each scalar field includes `Expression`. With `data: MutationUpdateInput<Contract, 'Post'>`, these no longer compile:

- reading a scalar field as a plain value, such as `const title: string | undefined = data.title`;
- passing `data` as the `update` part of `upsert`, which takes plain values only.

`ScalarUpdateInput<Contract, 'Post'>` has the scalar fields `MutationUpdateInput` had, with the same types, and no relation fields. Type such a value with it, or read the field from it: `ScalarUpdateInput<Contract, 'Post'>['title']`. A value typed `ScalarUpdateInput` is still accepted by `updateFirst`, `updateAll` and `updateAndCount`. The object form of `updateAll` and `updateAndCount`, released in `8.0.0-rc.26`, took `ScalarUpdateInput`; it now takes `ScalarUpdateValues`, the type their callback returns.
