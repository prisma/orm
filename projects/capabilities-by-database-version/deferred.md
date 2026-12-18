# Deferred

Every entry recorded here during the project now has a Linear ticket, or was dropped with the reason below (2026-12-18). New findings become a ticket or a slice when they are recorded, not an entry here.

| Entry | Outcome |
| --- | --- |
| A contract source given no capabilities is not refused | Filed: TML-4162 |
| What the ORM client does without interactive transactions | Dropped: every driver provides `conn.interactiveTransactions` (`packages/3-targets/**/3-driver/src/core/capabilities.ts`); the decision belongs with the first driver that does not |
| `init` writes the newest version, not the server's | Filed: TML-4163 |
| The CLI's general advice after a drift guesses the workflow | Covered: TML-4002 |
| The database refusal travels as a schema issue | Filed: TML-4164 |
| "Capability" also names an optional family feature | Filed: TML-4165 |
| A driver instance that does not declare its capabilities | Dropped: decided to leave the field optional (cost of changing every driver class and about 50 test files); Prisma's drivers declare both from one constant and the README says they must match |
| Signing does not notice a MySQL stack on a MariaDB server, or the reverse | Filed: TML-4166 |
| MySQL, MariaDB and SQLite `init` set no `serverRequirement` | Filed: TML-4167 |
| `db migrate` with nothing to apply keeps the old capability list in the signature | Filed: TML-4168 |
| Runtime adapters still carry an always-empty `capabilities` member | Filed: TML-4173 |
| MySQL, MariaDB and SQLite clients do not check `conn.interactiveTransactions` | Filed: TML-4169 |
| PostgreSQL extension packs require all of `postgres15` | Filed: TML-4170 |
| ADR 105 and ADR 106 describe an extension encoding the code does not have | Filed: TML-4171 |
| Docs describe an `includeMany` API that does not exist | Filed: TML-4171 |
| ADR 027 and ADR 068 are wholly superseded by ADR 239 | Filed: TML-4171 |
| The contract's `Source` type carries a flat capability map | Filed: TML-4174 |
| Docs whose subject is real but whose text mostly is not | Filed: TML-4172 |
| The namespace diagnostic wording has no rule now | Dropped: note to self with no user effect; the messages still follow the wording |
| Thirteen decision record numbers are used more than once | Covered: TML-3020 |
| An extension's features can depend on the installed version of its database extension | Filed: TML-4175 |
| A contributed block written with no name is dropped silently | Filed: TML-4176 |
| `contract infer` does not write a `capabilities` block | Fixed (TML-4177): `contract infer` writes the block as `init` does, including the supplied list for the database's version (`+postgres17` on PostgreSQL 17) and the supplied driver list, for a config whose Prisma schema source supplies lists |
| The `capabilities` block writes only `prefix.name` keys | Filed: TML-4178 |
