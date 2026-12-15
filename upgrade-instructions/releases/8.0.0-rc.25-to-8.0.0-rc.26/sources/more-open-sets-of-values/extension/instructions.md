---
changes:
  - id: extension-more-open-sets-of-values
    summary: |
      More sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`, from `@prisma/orm-framework/utils/types`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind`, or whichever property tells its members apart (`reason`, `status`, `by`, `setting`, `format`), is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

      - an attribute spec's argument types (`ArgType` and `InspectableArgType`, by `kind`);
      - the declaration that owns a field in `UnsupportedAttribute.owner` and `UnresolvedTypeReference.owner`;
      - why a tagged literal has no written value (`ParsedWrittenScalar`'s `reason`);
      - the syntax of an `unwritable` `ReadRefusal`, and the result of `temporalToText()`;
      - a PostgreSQL extension node's `location`, and the `objectType` of a PostgreSQL, MySQL or SQLite migration operation's target details;
      - a branch of an ORM `combine()` include, and the `aliasSource` of a prepared statement's `decodeContext`;
      - why a tagged literal's text cannot be canonicalized (`TaggedLiteralCanonicalization`'s `reason`; `describeTaggedLiteralFailure()` now takes any string);
      - why `readWrittenScalar()` read no value (`WrittenScalarResult`'s `reason`, and its `found`), and why a generator function did not resolve (`GeneratorFunctionResolution`'s `reason`);
      - what a family's `signSpaces()` returns (`SpaceSignOutcome`'s `status`, and `SpaceSignConflict`'s `reason`), the `by` of a `FailedTypeChange` a target's runner reports, and the `setting` of a `DatabasePolicyDifference`;
      - the `format` of a contract source (`ContractSourceProvider`, as the config loaders return it).

      What to do:

      - Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. To keep the compiler's check that every kind the code knows is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = value.kind`: a kind the code forgets is still a compile error. If your extension hands applications any of these sets, re-export the two helper types from every entry of the extension, as Prisma's own extensions do, since an entry can reach a set through types it does not name: `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`. Without it, an application file that imports only your extension and exports a value taken from such a set fails declaration emit with TS2742 under pnpm.
      - An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know. In the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows.
      - For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the integration does not read, never as TypeScript.
      - A `describeUnsupportedAttribute` that reads `owner.node` first checks that `owner.kind` is `'model'`, `'compositeType'` or `'mixin'`, since the new member has no `node`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ArgType|InspectableArgType|UnsupportedAttribute|UnresolvedTypeReference|describeUnsupportedAttribute|ParsedWrittenScalar|ReadRefusal|temporalToText|PostgresExtensionSchemaNode|IncludeCombineBranch|decodeContext|aliasSource)\b'
        - '\.objectType\b'
        - '\b(?:TaggedLiteralCanonicalization|describeTaggedLiteralFailure|canonicalizeTaggedLiteralBody|WrittenScalarResult|readWrittenScalar|GeneratorFunctionResolution|SpaceSignOutcome|SpaceSignConflict|signSpaces|FailedTypeChange|DatabasePolicyDifference|ContractSourceProvider|loadConfig|loadConfigForFile|loadConfigForSections)\b'
---
