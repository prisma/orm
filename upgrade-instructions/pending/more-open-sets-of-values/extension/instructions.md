---
changes:
  - id: extension-switches-over-more-later-values
    summary: |
      More sets of values that a later 8.x release may grow now say so in their types, so a `switch` that handles every value needs a `default` branch: an attribute spec's argument types (`ArgType` and `InspectableArgType`, by `kind`), the declaration that owns a field in `UnsupportedAttribute.owner` and `UnresolvedTypeReference.owner`, why a tagged literal has no written value (`ParsedWrittenScalar`'s `reason`), the syntax of an `unwritable` `ReadRefusal`, the result of `temporalToText()`, a PostgreSQL extension node's `location`, the `objectType` of a PostgreSQL, MySQL or SQLite migration operation's target details, and a branch of an ORM `combine()` include. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` is `'%future added value'`. Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch: an extension usually throws there, since the same release never hands it such a value. A `describeUnsupportedAttribute` that reads `owner.node` first checks that `owner.kind` is `'model'`, `'compositeType'` or `'mixin'`, since the new member has no `node`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ArgType|InspectableArgType|UnsupportedAttribute|UnresolvedTypeReference|describeUnsupportedAttribute|ParsedWrittenScalar|ReadRefusal|temporalToText|PostgresExtensionSchemaNode|IncludeCombineBranch)\b'
        - '\.objectType\b'
---
