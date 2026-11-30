---
changes:
  - id: extension-more-open-sets-of-values
    summary: |
      More sets of values that a later 8.x release may grow now say so in their types, so a `switch` that handles every value needs a `default` branch: an attribute spec's argument types (`ArgType` and `InspectableArgType`, by `kind`), the declaration that owns a field in `UnsupportedAttribute.owner` and `UnresolvedTypeReference.owner`, why a tagged literal has no written value (`ParsedWrittenScalar`'s `reason`), the syntax of an `unwritable` `ReadRefusal`, the result of `temporalToText()`, a PostgreSQL extension node's `location`, the `objectType` of a PostgreSQL, MySQL or SQLite migration operation's target details, a branch of an ORM `combine()` include, and the `aliasSource` of a prepared statement's `decodeContext`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` is `'%future added value'`. Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know: in the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows. A `describeUnsupportedAttribute` that reads `owner.node` first checks that `owner.kind` is `'model'`, `'compositeType'` or `'mixin'`, since the new member has no `node`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ArgType|InspectableArgType|UnsupportedAttribute|UnresolvedTypeReference|describeUnsupportedAttribute|ParsedWrittenScalar|ReadRefusal|temporalToText|PostgresExtensionSchemaNode|IncludeCombineBranch|decodeContext|aliasSource)\b'
        - '\.objectType\b'
---
