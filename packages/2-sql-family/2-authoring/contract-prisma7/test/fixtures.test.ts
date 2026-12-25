import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { prisma7PostgresBinding } from '@internal/target-postgres/prisma7-binding';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { basename, dirname, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { prisma7Contract } from '../src/provider';
import { composedExtensionsOf, postgresSourceContext, requiredCapabilities } from './support';

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const update = process.env['UPDATE_PRISMA7_FIXTURES'] === '1';

interface ExpectedDiagnostic {
  readonly code: string;
  readonly file: string;
  readonly line: number | undefined;
  readonly message: string;
}

function expectedPath(caseName: string, file: string): string {
  return join(fixturesDir, caseName, file);
}

function compareOrWrite(path: string, actual: unknown): void {
  if (update) {
    writeFileSync(path, `${JSON.stringify(actual, null, 2)}\n`);
    return;
  }
  if (!existsSync(path)) {
    throw new Error(
      `Missing expected file ${path}. Review the output, then run with UPDATE_PRISMA7_FIXTURES=1 to write it.`,
    );
  }
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(actual);
}

const cases = readdirSync(fixturesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const casesWithoutPacks = cases.filter(
  (caseName) => composedExtensionsOf(join(fixturesDir, caseName)).length === 0,
);

describe('Prisma 7 fixtures', () => {
  it('has a case per rule row', () => {
    expect(cases).toEqual([
      'block-dotted-value',
      'constraint-names',
      'datetime-default-finer-than-column',
      'datetime-defaults',
      'dbgenerated-without-expression',
      'dbgenerated-without-expression-optional',
      'defaults',
      'enum-default-member',
      'enum-default-member-unmapped-type',
      'enum-default-quoted-string',
      'enum-namespace-mismatch',
      'enum-native',
      'enum-unreferenced',
      'explicit-relations',
      'extensions-map-refused',
      'extensions-no-pack',
      'extensions-pack-composed',
      'extensions-pack-composed-in-schema',
      'extensions-preview-feature-missing',
      'extensions-schema',
      'extensions-version-refused',
      'generator-optional',
      'generators',
      'ignore',
      'ignored-field-defaults',
      'ignored-field-in-index',
      'ignored-field-in-primary-key',
      'ignored-field-in-references',
      'ignored-field-in-relation',
      'ignored-field-no-codec',
      'ignored-id-in-implicit-many-to-many',
      'ignored-model-many-to-many',
      'ignored-models',
      'ignored-objects-meet-every-rule',
      'ignored-relation-back-relations',
      'ignored-relation-field',
      'implicit-many-to-many',
      'index-argument-unsupported',
      'index-sort',
      'indexes',
      'integer-default-not-whole-number',
      'json-null-default',
      'junction-composite-id',
      'junction-name-collision',
      'junction-name-in-other-schema',
      'junction-table-collision',
      'junction-table-name-in-other-schema',
      'keys',
      'list-defaults',
      'long-names',
      'multi-file',
      'multi-file-duplicate',
      'multi-file-errors',
      'multi-file-nested',
      'multi-file-relation-unresolved',
      'multi-schema',
      'naming',
      'native-type-bit',
      'native-type-citext-pack-missing',
      'native-type-defaults',
      'native-type-defaults-refused',
      'native-type-model-ignored',
      'native-type-money',
      'native-type-oid',
      'native-type-varbit',
      'native-type-xml',
      'native-types-accepted',
      'native-types-without-arguments',
      'number-default-spellings',
      'number-defaults',
      'preview-features-ignored',
      'provider-mismatch',
      'provider-missing',
      'referential-action-defaults',
      'referential-action-not-null',
      'referential-action-not-null-variants',
      'referential-integrity',
      'relation-ambiguous',
      'relation-argument-invalid',
      'relation-mode',
      'relation-mode-optional-over-required',
      'relation-name-in-two-schemas',
      'relation-name-shared',
      'relation-nullability',
      'relation-unresolved',
      'relations-ignored',
      'scalars',
      'table-collision',
      'type-constructor-unknown',
      'unknown-attribute',
      'unknown-default',
      'unsupported-type',
      'unsupported-type-default-refused',
      'unsupported-type-ignored',
      'unsupported-type-in-primary-key',
      'unsupported-type-in-relation',
      'unsupported-type-model-ignored',
      'unsupported-type-native-type',
      'unsupported-type-no-argument',
      'unsupported-type-not-a-string',
      'unsupported-type-text-refused',
      'unsupported-type-two-arguments',
      'updated-at',
      'updated-at-date-time',
      'updated-at-list',
      'updated-at-native-type-integer',
      'updated-at-native-type-text',
      'updated-at-native-type-varchar',
      'updated-at-not-date-time',
      'updated-at-optional',
      'updated-at-with-default',
      'view',
      'view-attributed-fields',
      'view-fields',
      'view-refused',
      'view-relation-mode',
      'view-relations',
    ]);
  });

  for (const caseName of casesWithoutPacks) {
    it(caseName, async () => {
      const directory = join(fixturesDir, caseName, 'schema');
      const schemaPath = existsSync(directory)
        ? directory
        : join(fixturesDir, caseName, 'schema.prisma');
      const config = prisma7Contract(schemaPath, {
        binding: prisma7PostgresBinding,
        requiredCapabilities,
      });
      const result = await config.source.load(postgresSourceContext([schemaPath]));
      const diagnosticsPath = expectedPath(caseName, 'expected-diagnostics.json');
      const contractPath = expectedPath(caseName, 'expected-contract.json');

      if (result.ok) {
        expect(existsSync(diagnosticsPath)).toBe(false);
        const serializer = new PostgresContractSerializer();
        const serialized: unknown = JSON.parse(
          JSON.stringify(serializer.serializeContract(result.value as Contract<SqlStorage>)),
        );
        // The full SQL validator with the Postgres entity kinds registered, as
        // `contract emit` and `db verify` run it.
        expect(() => serializer.deserializeContract(serialized)).not.toThrow();
        compareOrWrite(contractPath, serialized);
        return;
      }

      expect(existsSync(contractPath)).toBe(false);
      const diagnostics: ExpectedDiagnostic[] = result.failure.diagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        file: basename(diagnostic.sourceId ?? ''),
        line: diagnostic.span?.start.line,
        message: diagnostic.message,
      }));
      expect(diagnostics.length).toBeGreaterThan(0);
      compareOrWrite(diagnosticsPath, diagnostics);
    });
  }
});
