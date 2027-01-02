import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { fixturesDir, loadPrisma6Schema, serializeMongoContract } from './support';

const CASES: readonly string[] = [
  'argument-forms',
  'block-dotted-value',
  'block-id',
  'block-name-clash',
  'composite-id',
  'composite-index-path',
  'composite-map-unsupported',
  'composite-types',
  'datasource-name-clash',
  'default-unsupported',
  'duplicate-declaration',
  'enum-refused',
  'enums',
  'fulltext',
  'generator-ignored',
  'generator-not-closed-before-datasource',
  'generator-not-closed-before-model',
  'id-invalid',
  'id-json',
  'id-list-invalid',
  'id-lists',
  'ids',
  'ignore',
  'ignored-field-referenced',
  'ignored-id',
  'ignored-relation-side',
  'ignored-relations',
  'index-already-exists',
  'index-argument-unsupported',
  'index-arguments-without-effect',
  'index-name-duplicate',
  'index-name-invalid',
  'index-on-id-alone',
  'indexes',
  'lists',
  'mapped-id-list',
  'missing-id',
  'multi-file',
  'naming',
  'native-type-unsupported',
  'native-types',
  'optional-generated-field',
  'provider-mismatch',
  'provider-mismatch-with-unreadable-name',
  'provider-missing',
  'referential-actions',
  'relation-argument-invalid',
  'relation-map-unsupported',
  'relation-optional-over-required-key',
  'relation-types-differ',
  'relations',
  'relations-unresolved',
  'scalars',
  'schema-read-failed',
  'schema-unsupported',
  'self-relations',
  'spaces-and-boolean-names',
  'syntax-errors',
  'text-index-limit',
  'timestamps',
  'unknown-attribute',
  'unknown-top-level-block',
  'unnamed-relation-beside-named',
  'unreadable-names',
  'unsupported-fields',
  'unsupported-type',
  'unsupported-type-model-ignored',
  'updated-at-type-unsupported',
  'view',
];

const update = process.env['UPDATE_PRISMA6_FIXTURES'] === '1';

interface ExpectedDiagnostic {
  readonly code: string;
  readonly file: string;
  readonly line: number | undefined;
  readonly message: string;
}

/** Every refusal says where it is and what to change. Only a schema that cannot be read has no line. */
const EDIT =
  /\b(?:[Aa]dd|Close|Correct|Declare|Give|Index|List|Make|[Mm]ark|Merge|[Pp]ass|provide|[Rr]emove|[Rr]ename|Write|are rewritten|name the field)\b/;

function withoutLineOrEdit(diagnostics: readonly ExpectedDiagnostic[]): readonly unknown[] {
  return diagnostics.filter(
    ({ code, line, message }) =>
      code !== 'PSL.PRISMA6_MONGO_SCHEMA_READ_FAILED' &&
      (line === undefined || !EDIT.test(message)),
  );
}

function compareOrWrite(path: string, actual: unknown): void {
  if (update) {
    writeFileSync(path, `${JSON.stringify(actual, null, 2)}\n`);
    return;
  }
  if (!existsSync(path)) {
    throw new Error(
      `Missing expected file ${path}. Review the output, then run with UPDATE_PRISMA6_FIXTURES=1 to write it.`,
    );
  }
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(actual);
}

const cases = readdirSync(fixturesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe('Prisma 6 MongoDB fixtures', () => {
  it('has a case per rule row and error code', () => {
    expect(cases).toEqual(CASES);
  });

  for (const caseName of cases) {
    it(caseName, async () => {
      const directory = join(fixturesDir, caseName, 'schema');
      const schemaPath = existsSync(directory)
        ? directory
        : join(fixturesDir, caseName, 'schema.prisma');
      const result = await loadPrisma6Schema(schemaPath);
      const diagnosticsPath = join(fixturesDir, caseName, 'expected-diagnostics.json');
      const contractPath = join(fixturesDir, caseName, 'expected-contract.json');

      if (result.ok) {
        expect(existsSync(diagnosticsPath)).toBe(false);
        compareOrWrite(contractPath, serializeMongoContract(result.value));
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
      expect(withoutLineOrEdit(diagnostics)).toEqual([]);
      compareOrWrite(diagnosticsPath, diagnostics);
    });
  }
});
