// Re-exported so a Mongo `migration.ts` only needs the single
// `@internal/target-mongo/migration` import for its base class and the
// CLI entrypoint, mirroring the Postgres and SQLite targets. The renderer
// emits the entrypoint call as `MigrationCLI.run(import.meta.url, M)`.
export { MigrationCLI } from '@internal/cli/migration-cli';
// Re-exported so user-edited migration.ts files only need to depend on
// `@internal/target-mongo/migration` to fill in planner-emitted
// `placeholder("…")` slots, instead of pulling in `@internal/errors`
// directly. The planner emits an import from this same module.
export { placeholder } from '@internal/errors/migration';
// The user-facing Mongo migration base lives in the family package rather
// than here, because the family owns `targetId` and the contract views. It
// is forwarded so the scaffold names one package instead of two.
export { encodeBsonValues, Migration } from '@internal/family-mongo/migration';
export {
  castField,
  collMod,
  createCollection,
  createIndex,
  dataTransform,
  deleteDocuments,
  dropCollection,
  dropIndex,
  fillField,
  fillStoredKey,
  rawAggregate,
  rawUpdateMany,
  removeStoredKey,
  removeStoredValue,
  renameCollection,
  renameField,
  renameStoredKey,
  replaceStoredValue,
  setValidation,
  unsetField,
  validatedCollection,
} from '../core/migrations/migration-factories';
