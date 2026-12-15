---
changes:
  - id: names-re-exported-from-another-package
    summary: |
      Some paths of each database's facade forward a platform path whole, and that platform path no longer passes on names another package owns, so the facade's path loses them too. Most stay published on another path of the facade, with the same declaration, mainly `components/runtime`; the few that no facade path publishes are not part of what an application uses. `@prisma/orm-extension-supabase/runtime` no longer exports `IsolationLevel`; import it from `@prisma/orm-postgres/runtime`. `@prisma/orm-toolchain/cli/config-types` is no longer published; a config imports `defineConfig` from the facade's `config` path.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import|export)\\s[^;]*?from\\s*['\"`]@prisma/orm-toolchain/cli/config-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-contract/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/family-contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/family-runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mongo|mysql|postgres|sqlite)/migration-tools/spaces['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/orm['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/relational-core/ast['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:sqlite)/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mysql|postgres)/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/target/codec-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:IsolationLevel)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-extension-supabase/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-contract/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/family-contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/family-runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RuntimeTargetInstance)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RuntimeTargetInstance)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mongo|mysql|postgres|sqlite)/migration-tools/spaces['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractSpaceHeadRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractSpaceHeadRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/orm['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SimplifyDeep)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SimplifyDeep)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/relational-core/ast['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:sqlite)/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mysql|postgres)/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/target/codec-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:BsonInputValue|BsonScalar|BsonValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-extension-supabase/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:IsolationLevel)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:IsolationLevel)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:IsolationLevel)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# A facade's forwarded paths pass on fewer names

## `names-re-exported-from-another-package`

From Prisma 8.0, a package that is not a database's facade publishes only its own names. Several paths of each facade forward such a package's path whole, so they lose the names that package passed on from another one. Most of these names are still published on another path of the facade, with the same declaration. Change the import's path; the name and its type do not change.

| Path | Names | Import them from |
| --- | --- | --- |
| `@prisma/orm-<database>/contract-types` | `RelationNamesOf`, `ShapeSpec` | `@prisma/orm-<database>/components/runtime` |
| `@prisma/orm-<database>/contract-types` (`mongo`) | `BsonInputValue`, `BsonScalar`, `BsonValue` | `@prisma/orm-<database>/value` |
| `@prisma/orm-<database>/family-contract/types` (`mariadb`, `mysql`, `postgres`, `sqlite`) | `RelationNamesOf`, `ShapeSpec` | `@prisma/orm-<database>/components/runtime` |
| `@prisma/orm-<database>/family-contract` (`mongo`) | `RelationNamesOf`, `ShapeSpec` | `@prisma/orm-<database>/components/runtime` |
| `@prisma/orm-<database>/family-runtime` (`mariadb`, `mysql`, `postgres`, `sqlite`) | `Activity`, `ActivityEndedResult`, `ActivityFinalizedResult`, `ActivityInterceptResult`, `ActivityParent`, `ClientActivity`, `ClientActivityEnd`, `ClientActivityKind`, `ClientActivityResult`, `ExecuteInterceptResult`, `Log`, `QueryInterceptResult`, `RuntimeMode`, `StartActivity` | `@prisma/orm-<database>/components/runtime` |
| `@prisma/orm-<database>/relational-core/ast` (`mariadb`, `mysql`, `postgres`, `sqlite`) | `CodecDescriptor` | `@prisma/orm-<database>/contract-builder` |
| `@prisma/orm-<database>/target/codec-ids` (`sqlite`) | `SQL_CHAR_CODEC_ID`, `SQL_FLOAT_CODEC_ID`, `SQL_INT_CODEC_ID`, `SQL_RAW_CODEC_ID`, `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-<database>/relational-core/ast` |
| `@prisma/orm-<database>/target/codec-ids` (`mysql`, `postgres`) | `SQL_CHAR_CODEC_ID`, `SQL_RAW_CODEC_ID`, `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-<database>/relational-core/ast` |
| `@prisma/orm-<database>/target/codec-types` (`mongo`) | `BsonInputValue`, `BsonScalar`, `BsonValue` | `@prisma/orm-<database>/value` |

`<database>` is `postgres`, `sqlite`, `mysql`, `mariadb` or `mongo`; a row that names databases applies only to those. `Log` was the framework's `RuntimeLog` under another name: import `RuntimeLog` instead. 

### Names that are not part of an application's code

These names leave the facade's paths and no path of the facade publishes them. They are declared in platform packages, which an application lists as dependencies but never imports, and they are steps of Prisma's own planning, codecs and runtime wiring rather than anything an application writes:

| Path | Names |
| --- | --- |
| `@prisma/orm-<database>/family-runtime` (`mongo`) | `RuntimeTargetInstance` |
| `@prisma/orm-<database>/family/control` (`mariadb`, `mysql`, `postgres`, `sqlite`) | `MigrationOperationClass`, `MigrationOperationPolicy`, `MigrationPlan`, `MigrationPlannerConflict`, `MigrationPlanOperation`, `TargetMigrationsCapability` |
| `@prisma/orm-<database>/migration-tools/spaces` | `ContractSpaceHeadRef` |
| `@prisma/orm-<database>/orm` (`mongo`) | `SimplifyDeep` |
| `@prisma/orm-<database>/relational-core/ast` (`mariadb`, `mysql`, `postgres`, `sqlite`) | `CodecCallContext`, `CodecRef`, `CodecTrait` |

An application that imports one of them reaches into Prisma's internals. Describe what you use it for in an issue at https://github.com/prisma/prisma, so that we can publish what you need on the facade under a name we keep stable.

### A config that imports `defineConfig` from the toolchain

`@prisma/orm-toolchain/cli/config-types` is no longer published. Import `defineConfig` from your facade's `config` path, such as `@prisma/orm-postgres/config`; it takes the facade's options and supplies the family, target, adapter and driver itself, so drop those four from the call.

### Supabase

`@prisma/orm-extension-supabase/runtime` no longer exports `IsolationLevel`. An application that uses Supabase already depends on `@prisma/orm-postgres`: import `IsolationLevel` from `@prisma/orm-postgres/runtime`.
