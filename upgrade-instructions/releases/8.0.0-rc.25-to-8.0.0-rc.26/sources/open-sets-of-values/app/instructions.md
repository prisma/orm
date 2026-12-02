---
changes:
  - id: app-middleware-handles-later-activities
    summary: |
      A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is a `FutureCase`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `FutureCase` (a type every entry of your facade and of the extensions exports, such as `@prisma/orm-postgres/runtime`) only stands for a later kind in the type, and no code can write it; at run time a later kind arrives under its own name, so check for the kinds the middleware knows. Likewise `StatementActivity.returns` accepts any string beside `'rows'` and `'stats'`, and `StatementEnded` gains a member whose `returns` is a `FutureCase`: read `rowCount` after `returns === 'rows'` and `stats` after `returns === 'stats'`, not in an `else` branch.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:activity(?:Started|Ended|Finalized)|onQuery|onExecute|onActivity|onRow|beforeEncode)\s*[(:]'
  - id: app-switches-over-later-values
    summary: |
      Sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`. `NonExhaustive` and `FutureCase` are types every entry of your facade and of the extensions exports, so import them as types from the entry you import the union from, such as `import type { ColumnDefault, FutureCase } from '@prisma/orm-postgres/contract-builder'`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` (or, for a migration statement, `entity`; for the other unions below, the property named) is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

      - a column default (`ColumnDefault`, kinds `'literal'` and `'function'`) and a field's type (`ContractFieldType`, kinds `'scalar'`, `'valueObject'` and `'union'`);
      - the database policies a ref declares (`ChangeStrategy`, `DataLossLevel`, `AccessWideningLevel`);
      - a migration statement (`ResolvedMigrationStatement` and `MigrationStatementJson`, told apart by `kind` and `entity`) and a migration subject (`MigrationSubject` and `MigrationSubjectJson`);
      - the PSL parser's symbols, scope resolutions, token kinds, syntax kinds and diagnostic codes (`PslSymbol`, `ScopeResolution`, `TokenKind`, `SyntaxKind`, `PslDiagnosticCode`);
      - the `mode` of the result of the control API's `dbInit()` and `dbUpdate()`;
      - more of what the control API hands back: the `outcome` of a `spanEnd` progress event an `onProgress` callback receives, the `kind` of each entry of a result's `perSpace`, the `kind` of a migration plan's `migrationsToTarget`, what a plan question's `namespaceAnswer()` returns, the `reason` of the `unreachable` position `classifyInstalledSpaceRow()` returns, and the `verb` an `answerQuestions` callback receives for each subject answered without asking;
      - the `appliedStatements` of a `dbUpdate()` or migration plan result: a consent statement's `statement.kind` accepts any string beside `'delete'` and `'allow'`, and `AppliedStatementReport` gains a member whose `verb` is a `FutureCase` and which has no `statement`;
      - what the control API's `dbSign()` returns for each space (`DbSignSpaceOutcome`): its `status` gains a member whose `status` is a `FutureCase`, and a signature conflict gains a member whose `reason` is a `FutureCase` and which has no `expected` or `found`;
      - the `setting` of each policy difference a result's `databasePoliciesUpdated` lists (`DatabasePolicyDifference`), whose new member's `declared` and `inForce` are a string or a list of strings;
      - the `by` of a migration runner failure's `failedTypeChange` (`FailedTypeChange`), and the `provenance` of what `contractAt()` returns (`ContractAtResult`);
      - the `format` of a contract source (`ContractSourceProvider`, as `loadConfig()`, `loadConfigForFile()` and `loadConfigForSections()` return it in `contract.source`), which gains a member whose `format` is a `FutureCase`;
      - the `setting` and `subject` of the MongoDB contract builder's refusals (`BuildRefusal`, in a `BuildFailure`);
      - what the SQL contract DSL hands back: the state `RelationBuilder.build()` returns (its `kind`, and the `kind` and `source` of its `toModel` and `through`) and the `source` of a `TargetFieldRef` from `constraints.ref()`.

      What to do:

      - Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch that acts as for a value the code does not know: report it, skip it, or throw.
      - To keep the compiler's check that every kind you know is handled, assign the value in the `default` branch to `FutureCase` in place of `never`: `const later: FutureCase = columnDefault.kind`. A kind the code forgets is still a compile error, and only a kind a later release adds reaches the branch.
      - Where code reads a member's own property in an `else` branch, such as `columnDefault.expression` after ruling out `'literal'`, check for the kind it means instead: `columnDefault.kind === 'function'`.
      - For `AppliedStatementReport`, read `statement` only after narrowing on a `verb` you handle.
      - For `DbSignSpaceOutcome`, `status === 'conflict'` no longer narrows to the conflict over the signature's hashes: read `expected` and `found` after `reason === 'storageHash'`.
      - For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the code does not read, never as TypeScript.
      - For the `mode` of a `dbInit()` or `dbUpdate()` result, use the `mode` the call was given.
      - A table keyed by one of these sets, such as a `Record` from each value to a message, accepts any key once the set is open, so a lookup with a value a later release adds returns `undefined` although its type says otherwise: check that the key is present, for example with `Object.hasOwn(table, key)`, before using what it returns.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ColumnDefault|ContractFieldType|ChangeStrategy|DataLossLevel|AccessWideningLevel|ResolvedMigrationStatement|ResolvedRenameStatement|MigrationStatementJson|MigrationSubject|MigrationSubjectJson|PslSymbol|ScopeResolution|TokenKind|SyntaxKind|PslDiagnosticCode)\b'
        - '\b(?:dbInit|dbUpdate)\s*\('
        - '\.build\(\)\.(?:kind|toModel|through)\b'
        - '\b(?:onProgress|perSpace|migrationsToTarget|namespaceAnswer|classifyInstalledSpaceRow|appliedStatements|AppliedStatementReport|answerQuestions|AnsweredWithoutAsking|BuildRefusal|BuildFailure|TargetFieldRef)\b'
        - '\b(?:dbSign|DbSignSpaceOutcome|databasePoliciesUpdated|DatabasePolicyDifference|failedTypeChange|FailedTypeChange|contractAt|ContractAtResult|ContractSourceProvider|loadConfig|loadConfigForFile|loadConfigForSections)\b'
---
