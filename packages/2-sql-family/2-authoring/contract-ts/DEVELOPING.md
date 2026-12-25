# Developing `@internal/sql-contract-ts`

This note keeps contributor-facing lowering details and warning semantics out of the package README.

## Lowering Pipeline

1. `defineContract(...)` captures structural authoring state from `field`, `model`, `rel`, and any pack-composed helper namespaces.
2. Internal SQL resolution normalizes table and column names, relation anchors, indexes, foreign keys, registered database types, and FK defaults into the shared contract definition shape.
3. SQL contract generation turns that definition into the canonical SQL contract consumed by emitted `contract.json`, emitted `contract.d.ts`, `schema()`, `sql()`, `orm()`, the runtime, and migration tooling.

## Building the contract from the definition

`buildSqlContractFromDefinition` (`src/build-contract.ts`) runs in two stages, so a model's columns and the columns a table node declares go through the same lowering. ADR 267 (prisma/orm#30641) gives the reason.

1. Describe. `describeModel` (`src/describe-model.ts`) turns each model on its own into the table it describes and its domain model; it reads other models only to resolve references (`src/model-references.ts`, `src/model-relations.ts`, `src/resolve-foreign-key.ts`). `describeTableNode` (`src/describe-table-node.ts`) does the same for each table node. Both build their columns with `describeColumn` (`src/describe-column.ts`). The description types are in `src/storage-description.ts`.
2. Lower. `mergeTables` (`src/merge-tables.ts`) merges the descriptions into one per namespace and table name, and refuses conflicting declarations. `lowerTable` (`src/lower-table.ts`) lowers each table, calling `lowerColumn` (`src/lower-column.ts`) for every column. Then `build-contract.ts` assembles roots, namespaces, enums, the storage hash and the domain.

Errors name the declaration the author wrote, through `src/declaration-sites.ts`.

## Validation and Warnings

- Duplicate named primary keys, uniques, indexes, and foreign keys are rejected during build and validation. Later declarations do not silently override earlier ones.
- `field.namedType(...)` takes only an enum handle. A type alias is a field builder constant, which lowering expands into each column; no column stores a `typeRef`. A definition's `types` key is refused with `CONTRACT.TYPES_KEY_REMOVED`, and `databaseTypes` writes `storage.types` entries that no column references.
- Prefer named model tokens plus `User.refs.id` or `User.ref('id')` for cross-model foreign-key and relation authoring. String fallbacks still work, but they emit typed-fallback warnings when the named model token is available in the same contract.
- Keep field-local and FK-local storage overrides next to the authoring site with `field.sql({ column | id | unique })` and `rel.belongsTo(...).sql({ fk })`. Contract-wide defaults belong on `foreignKeyDefaults`.

## Database views

What a view can't state is refused twice. `ContractModelBuilder` computes a message from the whole model (`src/view-types.ts`), and `defineContract` takes only a model without one, so the order of `.sql()`, `.attributes()` and `.relations()` doesn't matter. The build refuses the same (`src/view-refusals.ts`), and also what the types can't know: a value typed more widely than what it holds, a foreign key from a table to a view, and names that don't exist. A foreign key to a view is refused in `src/resolve-foreign-key.ts`, an unknown name in `src/relation-join-fields.ts` and `src/contract-lowering.ts`, and a wrong `control` in `src/describe-view.ts`. `src/view-allowed.ts` lists what each part of the builder may state for a view. The types and the build both read it, and a property added to one of those parts doesn't compile until it is decided there. The lists in `src/describe-view.ts` hold for every contract source.

The types `defineContract` infers for a view are written separately from those the emitter writes. `test/integration/test/views/declared-view.test-d.ts` holds the two together.
