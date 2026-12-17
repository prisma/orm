---
changes:
  - id: target-postgres-names-an-extension-uses
    summary: |
      `@prisma/orm-postgres`'s `target/codec-ids` and `target/runtime` paths no longer export names nothing outside the PostgreSQL target imported. An application that imports one of them changes the import as the step says.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# `@prisma/orm-postgres` forwards fewer target names

## `target-postgres-names-an-extension-uses`

`@prisma/orm-postgres` forwards some paths of the PostgreSQL target whole. The target no longer publishes names that nothing outside it imported, so these facade paths lose them too:

| Path | Names |
| --- | --- |
| `@prisma/orm-postgres/target/codec-ids` | `PG_CHAR_CODEC_ID`, `PG_FLOAT_CODEC_ID`, `PG_TEXT_ARRAY_CODEC_ID`, `PG_VARCHAR_CODEC_ID`, `SQL_FLOAT_CODEC_ID`, `SQL_INT_CODEC_ID`, `SQL_TEXT_CODEC_ID` |
| `@prisma/orm-postgres/target/runtime` | `PostgresFullTextMethods`, `decodePostgresListText`, `postgresNowGenerators`, `validatePostgresIsolationLevel` |

Import these from the facade path that still exports them:

| Name | Before | After |
| --- | --- | --- |
| `SQL_FLOAT_CODEC_ID` | `@prisma/orm-postgres/target/codec-ids` | `@prisma/orm-postgres/relational-core/ast` |
| `SQL_INT_CODEC_ID` | `@prisma/orm-postgres/target/codec-ids` | `@prisma/orm-postgres/relational-core/ast` |
| `SQL_TEXT_CODEC_ID` | `@prisma/orm-postgres/target/codec-ids` | `@prisma/orm-postgres/relational-core/ast` |
| `PostgresFullTextMethods` | `@prisma/orm-postgres/target/runtime` | `@prisma/orm-postgres/runtime` |

The others are no longer published. An application has no use for them: they are the target's codec ids for SQL types it maps to other codecs, and its own runtime helpers. If your application imports one, tell us what you use it for in an issue at https://github.com/prisma/prisma.
