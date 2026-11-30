#!/usr/bin/env node
/**
 * The contract marker is called the contract signature, and the old word does not come back:
 * not in a published name, a message, a comment or a live doc.
 *
 * Before 8.0.0 the record of which contract a contract space was signed with was renamed from
 * "marker" to "signature", so a user, a tool and an extension author meet one word for one thing.
 * After 8.0.0 no published name can change, so a name that brings the old word back would stay
 * for all of Prisma 8. "Marker" still appears where it is a name stored in databases, a record of
 * what earlier releases shipped, or another meaning of the word; each allowance below says which,
 * and why.
 *
 * Exit codes:
 *   0 — no disallowed occurrence
 *   1 — at least one, named by file and line
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORD = /[A-Za-z0-9_$.-]*marker[A-Za-z0-9_$-]*/gi;

export function occurrences(line) {
  return [...line.matchAll(WORD)].map((match) => ({ at: match.index, token: match[0] }));
}

const pathIn = (patterns) => (relPath) => patterns.some((pattern) => pattern.test(relPath));

/**
 * The `verifyMarker` client option and the names built on it. Their public name is not settled
 * yet; the step that settles it removes this allowance.
 */
const TEMPORARY_VERIFY_MARKER = /verifyMarker|VerifyMarker|verify-marker/;

/** Tokens that name what databases store or earlier releases read. */
const STORED_TOKENS =
  /_prisma_marker|prisma_marker_|contract\.marker|^(?:public\.)?(?:marker_view|marker_report)\b|count_markers|latest_marker|refuse_extension_marker|move-marker|^(?:MARKER_TABLE_NAME|SQLITE_MARKER_TABLE|RELEASE_CANDIDATE_MARKER_TABLE|markerTable|markerColumns|releaseCandidateMarker\w*|moveMarkerRowSecurityCheck|\w*RowSecurityHidesNoMarkerRow)$/;

/** The release candidates' table written with quoted or schema-qualified names: `"prisma_contract"."marker"`, `prisma.marker`. */
const STORED_BEFORE = /(?:"prisma(?:_contract)?"\.\s*"|\bprisma(?:_contract)?\.)$/;

/**
 * Files that build, read or move the release candidates' table `marker` or the SQLite and MySQL
 * table `_prisma_marker`, where `marker` is that table's name.
 */
const STORED_FILES = new Set([
  'docs/architecture docs/adrs/ADR 338 - Names Prisma puts in a database or a query begin with prisma.md',
  "docs/architecture docs/adrs/ADR 339 - Each target has a contract space for Prisma's own tables.md",
  'docs/reference/error-reference.md',
  'packages/3-targets/postgres/1-target/src/core/prisma-tables.ts',
  'packages/3-targets/postgres/1-target/test/contract-free/ddl.test.ts',
  'packages/3-targets/postgres/2-adapter/test/adapter.test.ts',
  'packages/3-targets/postgres/2-adapter/test/ddl-create-table-lowering.test.ts',
]);

/** Files about the release candidates' table, where every occurrence names that table or its rows. */
const STORED_TABLE_FILES = new Set([
  'packages/3-targets/postgres/1-target/test/contract-free/columns.test.ts',
  'packages/3-targets/postgres/1-target/test/prisma-tables-first-migration.test.ts',
  'packages/3-targets/postgres/2-adapter/test/migrations/prisma-tables-space.integration.test.ts',
  'packages/3-targets/sqlite/1-target/test/contract-free/columns.test.ts',
  'upgrade-instructions/pending/prisma-signatures-and-config/app/instructions.md',
]);

/** Phrases that are another meaning wherever they appear. */
const OTHER_MEANING_PHRASE =
  /\bversion marker\b|\$prismaConfig` marker|\/\/ use prisma-8` marker|\bphantom markers?\b|\bmarker types?\b|\benablement marker\b|\bts_headline\b|\bStartSel\b|\bStopSel\b|\bPrisma(?:'s)? marker for a sequence-backed\b/;

/** Another meaning of the word, tied to the files it is in: each file with the tokens or phrases allowed there. */
const OTHER_MEANING_FILES = new Map([
  [
    '.agents/rules/config-validation-and-normalization.mdc',
    /^(?:CONFIG\.VERSION_MARKER_MISSING|marker)$/,
  ],
  ['.github/workflows/scripts/api-changes.mjs', /^(?:MARKER|marker)$/],
  ['.github/workflows/scripts/api-changes.test.mjs', /^(?:MARKER)$/],
  ['docs/Public API Compatibility.md', /^(?:marker)$/],
  ['docs/Telemetry.md', /^(?:marker|markers)$/],
  ['docs/architecture docs/adrs/ADR 013 - Lane Agnostic Plan Identity.md', /^(?:markers)$/],
  ['docs/architecture docs/adrs/ADR 025 - Plan Caching Memoization.md', /^(?:markers)$/],
  ['docs/architecture docs/adrs/ADR 030 - Result decoding & codecs registry.md', /^(?:marker)$/],
  [
    'docs/architecture docs/adrs/ADR 129 - Template-Tagged Literals for Extensions.md',
    /^(?:marker|markers)$/,
  ],
  ['docs/architecture docs/adrs/ADR 162 - Kysely lane emits PN SQL AST.md', /^(?:marker|markers)$/],
  [
    'docs/architecture docs/adrs/ADR 200 - Placeholder utility for scaffolded migration slots.md',
    /^(?:TodoMarker|marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 201 - State-machine pattern for typed DSL builders.md',
    /^(?:Marker-table|marker|markers|phantom-markers)$/,
  ],
  ['docs/architecture docs/adrs/ADR 204 - Single-Path Async Codec Runtime.md', /^(?:marker)$/],
  ['docs/architecture docs/adrs/ADR 204 - Single-tier runtime.md', /^(?:markers)$/],
  [
    'docs/architecture docs/adrs/ADR 229 - Migration graph renderer uses a line-plane-occlusion model.md',
    /^(?:marker|markers)$/,
  ],
  ['docs/architecture docs/adrs/ADR 236 - Target-contributed model attributes.md', /^(?:marker)$/],
  [
    'docs/architecture docs/adrs/ADR 239 - Errors are structural envelopes with dotted namespace codes.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 243 - Name-identified indexes and exact-name adoption.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 244 - Check constraints are opaque wire-named expressions.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 247 - Whole-query raw SQL is the fragment mechanism at statement position.md',
    /^(?:marker)$/,
  ],
  ['docs/architecture docs/adrs/ADR 249 - Central attribute-spec registry.md', /^(?:markers)$/],
  [
    'docs/architecture docs/adrs/ADR 250 - Models and views are emitted from the contract.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 258 - List cardinality has independent container and element nullability.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 268 - Raw SQL is a value of the data type sql-expression.md',
    /^(?:marker)$/,
  ],
  ['docs/architecture docs/adrs/ADR 269 - PSL mixins.md', /^(?:marker)$/],
  [
    'docs/architecture docs/adrs/ADR 308 - Community packages are named prisma-orm-name.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 322 - Each target declares the scalar convenience types over its own explicit types.md',
    /^(?:marker)$/,
  ],
  [
    'docs/architecture docs/adrs/ADR 336 - CI finds breaking and accidental API changes against the last release.md',
    /^(?:marker)$/,
  ],
  ['docs/architecture docs/patterns/declaration-merging-registries.md', /^(?:marker)$/],
  ['docs/architecture docs/subsystems/3. Query Lanes.md', /^(?:marker)$/],
  [
    'docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md',
    /^(?:Markers|marker|markers)$/,
  ],
  ['docs/reference/framework-gaps.md', /^(?:marker)$/],
  ['docs/reference/typescript-patterns.md', /^(?:marker)$/],
  ['examples/prisma-8-postgis-demo/app/components/map.tsx', /^(?:CircleMarker|cafeMarkers)$/],
  ['examples/prisma-8-postgis-demo/app/globals.css', /^(?:-webkit-details-marker)$/],
  ['examples/retail-store/test/migration-chain.test.ts', /^(?:marker)$/],
  ['packages/1-framework/0-foundation/contract/README.md', /^(?:markers)$/],
  ['packages/1-framework/1-core/config/src/config-types.ts', /^(?:marker)$/],
  [
    'packages/1-framework/1-core/errors/src/control.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING|errorConfigVersionMarkerMissing)$/,
  ],
  [
    'packages/1-framework/1-core/errors/src/exports/control.ts',
    /^(?:errorConfigVersionMarkerMissing)$/,
  ],
  [
    'packages/1-framework/1-core/errors/test/control.test.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING|errorConfigVersionMarkerMissing)$/,
  ],
  ['packages/1-framework/1-core/framework-components/README.md', /^(?:marker)$/],
  ['packages/1-framework/1-core/framework-components/src/execution/query-plan.ts', /^(?:marker)$/],
  [
    'packages/1-framework/1-core/framework-components/src/execution/runtime-middleware.ts',
    /^(?:Marker)$/,
  ],
  [
    'packages/1-framework/1-core/framework-components/test/control-stack.model-attributes.test.ts',
    /^(?:auditMarker)$/,
  ],
  ['packages/1-framework/2-authoring/contract/test/enum-type.test.ts', /^(?:Marker|marker)$/],
  [
    'packages/1-framework/2-authoring/psl-parser/src/attribute-spec/types.ts',
    /^(?:OptionalMarker)$/,
  ],
  [
    'packages/1-framework/2-authoring/psl-parser/src/syntax/ast-helpers.ts',
    /^(?:marker|stripDocCommentMarker|withoutMarker)$/,
  ],
  [
    'packages/1-framework/2-authoring/psl-parser/test/attribute-spec-assembly.test.ts',
    /^(?:auditMarker)$/,
  ],
  [
    'packages/1-framework/2-authoring/psl-parser/test/attribute-spec-combinators.test-d.ts',
    /^(?:markers)$/,
  ],
  [
    'packages/1-framework/2-authoring/psl-parser/test/attribute-spec-documentation.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/1-framework/2-authoring/psl-printer/src/ast-to-print-document.ts',
    /^(?:PRISMA_8_MARKER)$/,
  ],
  ['packages/1-framework/2-authoring/psl-printer/test/print-psl-from-ast.test.ts', /^(?:marker)$/],
  ['packages/1-framework/3-tooling/cli-telemetry/src/enrich.ts', /^(?:marker)$/],
  ['packages/1-framework/3-tooling/cli-telemetry/src/payload.ts', /^(?:marker)$/],
  ['packages/1-framework/3-tooling/cli-telemetry/test/enrich.test.ts', /^(?:marker)$/],
  ['packages/1-framework/3-tooling/cli-telemetry/test/integration.test.ts', /^(?:marker|markers)$/],
  ['packages/1-framework/3-tooling/cli/src/commands/init/prisma7-detect.ts', /^(?:marker)$/],
  ['packages/1-framework/3-tooling/cli/test/orm/init-prisma7-detect.test.ts', /^(?:marker)$/],
  [
    'packages/1-framework/3-tooling/cli/test/orm/load-config.test.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING)$/,
  ],
  [
    'packages/1-framework/3-tooling/config-loader/README.md',
    /^(?:CONFIG\.VERSION_MARKER_MISSING)$/,
  ],
  [
    'packages/1-framework/3-tooling/config-loader/src/load.ts',
    /^(?:engineMarker|errorConfigVersionMarkerMissing|marker|markers|version-marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/config-loader/test/evaluate-config-module.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/config-loader/test/load.test.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING|marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/config-loader/test/section-requirements.test.ts',
    /^(?:marker)$/,
  ],
  ['packages/1-framework/3-tooling/language-server/README.md', /^(?:markers)$/],
  ['packages/1-framework/3-tooling/language-server/src/semantic-tokens.ts', /^(?:marker)$/],
  [
    'packages/1-framework/3-tooling/language-server/test/attribute-spec-consumability.test.ts',
    /^(?:marker|markerSpec|rlsMarker)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/completion-provider.attributes.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/completion-provider.field-types.test.ts',
    /^(?:Marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/completion-provider.mixin-bodies.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/config-resolution.test.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/helpers/completion-provider.ts',
    /^(?:marker|markerAttribute)$/,
  ],
  [
    'packages/1-framework/3-tooling/language-server/test/server.test.ts',
    /^(?:marker|markerAttribute)$/,
  ],
  ['packages/1-framework/3-tooling/language-server/test/signature-help.test.ts', /^(?:markers)$/],
  ['packages/2-mongo-family/4-query/query-ast/src/query-plan.ts', /^(?:marker)$/],
  ['packages/2-mongo-family/5-query-builders/query-builder/README.md', /^(?:Marker|marker)$/],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/src/builder.ts',
    /^(?:marker|marker-gated|marker-transition|markers)$/,
  ],
  ['packages/2-mongo-family/5-query-builders/query-builder/src/exports/index.ts', /^(?:markers)$/],
  ['packages/2-mongo-family/5-query-builders/query-builder/src/field-accessor.ts', /^(?:marker)$/],
  ['packages/2-mongo-family/5-query-builders/query-builder/src/lookup-builder.ts', /^(?:Marker)$/],
  ['packages/2-mongo-family/5-query-builders/query-builder/src/markers.ts', /^(?:marker|markers)$/],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/src/resolve-path.ts',
    /^(?:Marker|marker)$/,
  ],
  ['packages/2-mongo-family/5-query-builders/query-builder/src/types.ts', /^(?:marker)$/],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/field-accessor.test-d.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/find-and-modify.test.ts',
    /^(?:marker-gated|markers)$/,
  ],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/pipeline-updates.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/resolve-path.test-d.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/state-machine-surface.test-d.ts',
    /^(?:marker|marker-gated|markers)$/,
  ],
  [
    'packages/2-mongo-family/5-query-builders/query-builder/test/state-machine.test-d.ts',
    /^(?:marker|marker-gated|marker-table|markers)$/,
  ],
  ['packages/2-sql-family/1-core/contract/src/sql-expression.ts', /^(?:SQL_EXPRESSION_MARKER)$/],
  ['packages/2-sql-family/1-core/contract/test/sql-expression.test-d.ts', /^(?:marker)$/],
  ['packages/2-sql-family/1-core/contract/test/sql-expression.test.ts', /^(?:marker)$/],
  ['packages/2-sql-family/1-core/schema-ir/test/naming.test.ts', /^(?:marker)$/],
  [
    'packages/2-sql-family/1-core/schema-ir/test/sql-schema-ir-node.test.ts',
    /^(?:marker|target\.marker)$/,
  ],
  [
    'packages/2-sql-family/2-authoring/contract-ts/test/contract-dsl.default-sql-expression.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/2-sql-family/2-authoring/contract-ts/test/entities-namespace.exemplar.test.ts',
    /^(?:Marker)$/,
  ],
  [
    'packages/2-sql-family/4-lanes/relational-core/src/exports/functions.ts',
    /^(?:SubqueryMarker)$/,
  ],
  [
    'packages/2-sql-family/4-lanes/relational-core/src/expression.ts',
    /^(?:RowReturningStatementMarker)$/,
  ],
  ['packages/2-sql-family/4-lanes/relational-core/src/functions.ts', /^(?:SubqueryMarker)$/],
  ['packages/2-sql-family/4-lanes/relational-core/src/plan.ts', /^(?:marker)$/],
  ['packages/2-sql-family/4-lanes/relational-core/src/sql-execution-plan.ts', /^(?:marker)$/],
  ['packages/2-sql-family/4-lanes/relational-core/test/ast/raw-query.test.ts', /^(?:marker)$/],
  [
    'packages/2-sql-family/4-lanes/relational-core/test/expression/raw-statement.test.ts',
    /^(?:marker)$/,
  ],
  ['packages/2-sql-family/4-lanes/sql-builder/src/runtime/query-impl.ts', /^(?:SubqueryMarker)$/],
  [
    'packages/2-sql-family/4-lanes/sql-builder/src/types/mutation-query.ts',
    /^(?:RowReturningStatementMarker)$/,
  ],
  ['packages/2-sql-family/5-runtime/test/prepared.test.ts', /^(?:__preparedSlotMarker|markers)$/],
  ['packages/2-sql-family/5-runtime/test/seeded-secret-codec.ts', /^(?:marker)$/],
  [
    'packages/2-sql-family/9-family/test/psl-contract-infer/relation-inference.test.ts',
    /^(?:marker)$/,
  ],
  ['packages/3-extensions/postgis/test/ewkb.test.ts', /^(?:marker)$/],
  [
    'packages/3-extensions/sql-orm-client/test/collection-methods-fixture.ts',
    /^(?:MARKER|collectionMethodsTestMarker)$/,
  ],
  ['packages/3-extensions/sql-orm-client/test/collection-methods.types.test-d.ts', /^(?:marker)$/],
  [
    'packages/3-extensions/sql-orm-client/test/fixtures/collection-methods/generated/contract.d.ts',
    /^(?:collectionMethodsTestMarker)$/,
  ],
  [
    'packages/3-extensions/sql-orm-client/test/fixtures/collection-methods/generated/contract.json',
    /^(?:collectionMethodsTestMarker)$/,
  ],
  ['packages/3-extensions/sql-orm-client/test/orm.test.ts', /^(?:instanceMarker)$/],
  ['packages/3-targets/mysql/1-mysql/1-target/src/core/sql-lexer.ts', /^(?:marker)$/],
  ['packages/3-targets/postgres/1-target/src/contract-free/checks.ts', /^(?:marker)$/],
  ['packages/3-targets/postgres/1-target/src/core/authoring.ts', /^(?:marker)$/],
  [
    'packages/3-targets/postgres/1-target/src/core/full-text-options.ts',
    /^(?:MARKER|checkMarker|markers)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/src/core/migrations/contract-to-postgres-database-schema-node.ts',
    /^(?:Marker-driven)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/src/core/postgres-rls-enablement.ts',
    /^(?:Markers|marker)$/,
  ],
  ['packages/3-targets/postgres/1-target/src/core/psl-infer/infer-model-blocks.ts', /^(?:marker)$/],
  [
    'packages/3-targets/postgres/1-target/src/core/schema-ir/postgres-table-schema-node.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/test/migrations/contract-to-postgres-database-schema-node.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/test/migrations/rls-enablement-planner.test.ts',
    /^(?:Marker-driven|marker|marker-driven|marker-removal)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/test/migrations/rls-verdict-matrix.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/3-targets/postgres/1-target/test/psl-infer/infer-psl-contract-described-contracts.test.ts',
    /^(?:contractWithRlsMarker|marker)$/,
  ],
  ['packages/3-targets/postgres/1-target/test/psl-policy-predicates.test.ts', /^(?:marker)$/],
  ['packages/3-targets/postgres/1-target/test/psl-rls-authoring.test.ts', /^(?:marker)$/],
  ['packages/3-targets/postgres/1-target/test/query-operations.test.ts', /^(?:marker)$/],
  ['packages/3-targets/postgres/9-facade/README.md', /^(?:CONFIG\.VERSION_MARKER_MISSING)$/],
  ['packages/3-targets/postgres/9-facade/src/contract/rls.ts', /^(?:markers)$/],
  [
    'packages/3-targets/postgres/9-facade/test/contract-builder/rls-entities.test.ts',
    /^(?:marker)$/,
  ],
  [
    'packages/9-public/@prisma/orm-family-sql/api.txt',
    /^(?:RowReturningStatementMarker|SQL_EXPRESSION_MARKER|SubqueryMarker)$/,
  ],
  [
    'packages/9-public/@prisma/orm-framework/api.txt',
    /^(?:OptionalMarker|errorConfigVersionMarkerMissing)$/,
  ],
  ['packages/9-public/value-sets.json', /^(?:marker)$/],
  ['scripts/check-commit-signoff.mjs', /^(?:marker)$/],
  ['scripts/check-publish-deps.mjs', /^(?:marker)$/],
  ['scripts/codemods/platform-internal-names.test.mjs', /^(?:marker)$/],
  ['scripts/migrate-migrations-layout.mjs', /^(?:marker)$/],
  ['scripts/public-api/api-compat.mjs', /^(?:marker)$/],
  ['scripts/public-api/api-examples.mjs', /^(?:TSC_MARKER|withTscMarker)$/],
  ['scripts/public-api/api-examples.test.mjs', /^(?:marker)$/],
  ['scripts/public-api/api-lines.mjs', /^(?:TYPE_ONLY_MARKER)$/],
  ['scripts/public-api/compat-declarations.mjs', /^(?:marker|markers)$/],
  ['scripts/public-api/compat.mjs', /^(?:marker)$/],
  [
    'scripts/public-api/compat.test.mjs',
    /^(?:fixture-marker-dep|marker|marker-dep|marker-forward|shape-marker)$/,
  ],
  ['scripts/public-api/fixtures/compat/marker-dep/package.json', /^(?:fixture-marker-dep)$/],
  ['scripts/public-api/fixtures/compat/marker-forward/lib/index.d.mts', /^(?:fixture-marker-dep)$/],
  ['scripts/public-api/flatten.mjs', /^(?:marker)$/],
  ['scripts/public-api/internal-names.mjs', /^(?:marker)$/],
  ['scripts/public-api/signature-levels.mjs', /^(?:marker)$/],
  ['scripts/publish-packages.mjs', /^(?:markers)$/],
  ['scripts/regen-example-migrations.mjs', /^(?:marker)$/],
  ['scripts/run-logged.test.mjs', /^(?:marker)$/],
  ['skills-contrib/draft-release-notes/SKILL.md', /^(?:marker)$/],
  [
    'skills-contrib/review-fetch-phase/scripts/review-artifacts.mjs',
    /^(?:stripReviewFrameworkMarkers)$/,
  ],
  ['skills/prisma-8/references/contract.md', /^(?:CONFIG\.VERSION_MARKER_MISSING)$/],
  ['skills/prisma-8/references/debug.md', /^(?:CONFIG\.VERSION_MARKER_MISSING)$/],
  ['skills/prisma-8/references/feedback.md', /^(?:markers)$/],
  [
    'test/integration/test/cli-journeys/stale-contract-default-existing-tables.e2e.test.ts',
    /^(?:TEXT_MARKER|marker|scenario\.marker|stale-default-marker)$/,
  ],
  ['test/integration/test/cli.config-section-requirements.test.ts', /^(?:marker)$/],
  ['test/integration/test/cli.emit-command.test.ts', /^(?:CONFIG\.VERSION_MARKER_MISSING)$/],
  [
    'test/integration/test/fixtures/cli/cli-integration-test-app/fixtures/emit-command/prisma.config.missing-output.ts',
    /^(?:CONFIG\.VERSION_MARKER_MISSING)$/,
  ],
  ['test/integration/test/ports/engines/failing.md', /^(?:marker)$/],
  ['test/integration/test/ports/prisma/failing.md', /^(?:marker)$/],
  [
    'test/integration/test/sql-orm-client/fixtures/collection-methods/contract.prisma',
    /^(?:collectionMethodsTestMarker)$/,
  ],
  [
    'test/integration/test/sql-orm-client/fixtures/collection-methods/generated/contract.d.ts',
    /^(?:collectionMethodsTestMarker)$/,
  ],
  [
    'test/integration/test/sql-orm-client/fixtures/collection-methods/generated/contract.json',
    /^(?:collectionMethodsTestMarker)$/,
  ],
  ['test/integration/test/utils/node-without-temporal.ts', /^(?:marker)$/],
]);

/** Names of another meaning that nothing else is called. */
const OTHER_MEANING_TOKENS = /^(?:CONFIG\.VERSION_MARKER_MISSING|errorConfigVersionMarkerMissing)$/;

const ALLOWED = [
  {
    why: 'a record of what earlier releases shipped or of past work: release notes, the changelog, released upgrade instructions, the shipped upgrade guides, project records, the tests and fixtures of upgrade scripts, the CLI recordings until the record-cli workflow regenerates them, and the API records that name each renamed export and error code by its old name',
    matches: pathIn([
      /^(CHANGELOG\.md|docs\/releases\/|upgrade-instructions\/releases\/|skills\/prisma-8\/upgrading\/|projects\/|drive\/)/,
      /^test\/integration\/test\/upgrade-instructions\//,
      /^packages\/1-framework\/3-tooling\/cli\/recordings\/(ascii|svgs)\//,
      /^packages\/9-public\/(@prisma\/[^/]+\/api-breaks\.json|removed-error-codes\.json)$/,
    ]),
  },
  {
    why: "a name stored in databases or read by earlier releases: the SQLite and MySQL table `_prisma_marker`, the lock names, the release candidates' PostgreSQL table `prisma_contract.marker` and its op ids in the Prisma space's first migration, and, in the files that create, read or move those tables, the table's name `marker`",
    matches: (relPath, line, token, before) =>
      STORED_TOKENS.test(token) ||
      STORED_BEFORE.test(before) ||
      relPath.startsWith('packages/3-targets/postgres/1-target/migrations/') ||
      STORED_TABLE_FILES.has(relPath) ||
      (STORED_FILES.has(relPath) && /^markers?$/.test(token) && /[`'"]$/.test(before)),
  },
  {
    why: 'another meaning of the word: the config and PSL version markers, PSL syntax, type brands, query-builder phantom types, the migration graph glyphs, `ts_headline` selectors, test fixtures named so, and the compatibility checker of this repository; each allowed only in the files listed for it, or as one of a few whole phrases',
    matches: (relPath, line, token) =>
      OTHER_MEANING_PHRASE.test(line) ||
      OTHER_MEANING_TOKENS.test(token) ||
      (OTHER_MEANING_FILES.get(relPath)?.test(token) ?? false),
  },
  {
    why: 'the `verifyMarker` client option and the names built on it, whose public name is not settled yet; temporary, removed by the step that renames the option',
    matches: (relPath, line, token) =>
      TEMPORARY_VERIFY_MARKER.test(token) || TEMPORARY_VERIFY_MARKER.test(line),
  },
  {
    why: 'the upgrade fragment for this rename, which names every old name it rewrites, and any other unreleased upgrade fragment or script naming an old name on purpose: a renamed or removed export, error code, flag, path or `--json` field that a project still holds and the fragment rewrites. Its prose says contract signature like any live doc',
    matches: (relPath, line, token) =>
      relPath.startsWith('upgrade-instructions/pending/contract-signature-names/') ||
      (relPath.startsWith('upgrade-instructions/pending/') &&
        (/^(?:[\w$]*(?:Marker|MARKER_)[\w$]*|marker[A-Z][\w$]*)$/.test(
          token.replace(/^[./-]+/, ''),
        ) ||
          /(?:^|[./-])marker-(?:lock|only)\b|--marker-only|^marker(?:Hash)?$/.test(token) ||
          /^(?:CONTRACT|MIGRATION|CONFIG)\.\w*MARKER_\w+$/.test(token.replace(/[^\w.]+$/, '')))),
  },
  {
    why: 'the error reference naming the code a code was renamed from, as it does for every renamed code',
    matches: (relPath, line) =>
      relPath === 'docs/reference/error-reference.md' &&
      /Renamed from `(CONTRACT|MIGRATION)\.MARKER_[A-Z_]+`\./.test(line),
  },
  {
    why: 'the glossary noting the former name once, and this check with its test',
    matches: (relPath, line, token) =>
      /^scripts\/lint-marker-word(\.test)?\.mjs$/.test(relPath) ||
      /marker-word/.test(token) ||
      (relPath === 'docs/glossary.md' && /Formerly \*marker\*/.test(line)),
  },
];

const SKIP_PATH = /(^|\/)(node_modules|dist|dist-tsc|dist-tsc-prod|coverage|\.turbo)\//;
const BINARY = /\.(png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot|pdf|zip|tgz|wasm)$/i;

export function trackedFiles(scanDir) {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd: scanDir,
    encoding: 'utf-8',
    stdio: 'pipe',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
    .filter((relPath) => !SKIP_PATH.test(relPath) && !BINARY.test(relPath));
}

/** The allowance covering the occurrence `token` on `line` of `relPath`, or undefined. */
export function allowanceFor(relPath, line, token, before = '') {
  return ALLOWED.find((allowance) => allowance.matches(relPath, line, token, before));
}

/** Every disallowed occurrence in one file's text. */
export function violationsIn(relPath, content) {
  const violations = [];
  if (!/marker/i.test(content)) return violations;
  content.split('\n').forEach((line, index) => {
    for (const { at, token } of occurrences(line)) {
      if (allowanceFor(relPath, line, token, line.slice(0, at)) !== undefined) continue;
      violations.push({ file: relPath, line: index + 1, column: at + 1, text: line.trim() });
      return;
    }
  });
  return violations;
}

export function findViolations(scanDir, files = trackedFiles(scanDir)) {
  const violations = [];
  for (const relPath of files) {
    let content;
    try {
      content = readFileSync(join(scanDir, relPath), 'utf-8');
    } catch {
      continue;
    }
    violations.push(...violationsIn(relPath, content));
  }
  return violations;
}

export function main(scanDir = process.cwd()) {
  const violations = findViolations(scanDir);
  if (violations.length === 0) {
    console.log('No disallowed "marker": the record is the contract signature.');
    return 0;
  }
  console.error(`${violations.length} disallowed "marker" occurrence(s):\n`);
  for (const violation of violations.slice(0, 60)) {
    console.error(`  ${violation.file}:${violation.line}: ${violation.text.slice(0, 140)}`);
  }
  if (violations.length > 60) console.error(`  … and ${violations.length - 60} more`);
  console.error(
    '\nThe record of which contract a space was signed with is the contract signature: write "contract signature" on first use and "signature" after, and name code after it. "Marker" is allowed only where:\n',
  );
  for (const allowance of ALLOWED) console.error(`  - ${allowance.why}\n`);
  return 1;
}

if (process.argv[1] === import.meta.filename) process.exit(main());
