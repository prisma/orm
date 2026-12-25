/**
 * The user-facing journey for the Prisma 7 contract source: a project whose
 * `prisma.config.ts` points `defineConfig` from the Postgres config entry at
 * `prisma7Schema('./schema.prisma')` runs `contract emit`, `db sign`, and
 * `db verify` through the real command family against a database built by the
 * SQL Prisma 7.10.0 generated, with exit 0 and zero findings. Prisma 7 creates no check on a list column, so a `String[]` column reads as a list whose elements may be null, and verifies with no migration. The contract keeps the columns of `@ignore` fields and the tables of `@@ignore` models, so `db verify --strict` reports no findings either. A schema with `relationMode = "prisma"` emits with one warning, and `contract print` refuses it. A schema with a `view` that has an `@id`, which Prisma 7 refuses too, fails `contract emit` with one diagnostic and writes nothing. `../views/prisma7-views.e2e.test.ts` has the views that are read.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { computeProfileHash } from '@prisma/orm-framework/contract/hashing';
import { withClient } from '@repo/test-utils';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  type JourneyContext,
  runContractEmit,
  runContractPrint,
  runDbSign,
  runDbVerify,
  runFormat,
  timeouts,
  useDevDatabase,
} from '../utils/journey-test-helpers';

const PRISMA7_FIXTURES = join(__dirname, '../fixtures/prisma7-source');
const JOURNEY_FIXTURES = join(__dirname, '../fixtures/cli/cli-e2e-test-app/fixtures/cli-journeys');
const MIGRATION_SQL = readFileSync(join(PRISMA7_FIXTURES, 'supported/migration.sql'), 'utf-8');

const REFUSED_VIEW_SCHEMA = `datasource db {
  provider = "postgresql"
}

model User {
  id Int @id
}

view ActiveUsers {
  id Int @id
}
`;

function setupPrisma7Project(
  createTempDir: () => string,
  connectionString: string,
  schema: { readonly copyFrom: string } | { readonly text: string },
): JourneyContext {
  const testDir = createTempDir();
  writeProjectManifest(testDir);
  mkdirSync(join(testDir, 'migrations'), { recursive: true });
  if ('copyFrom' in schema) {
    copyFileSync(schema.copyFrom, join(testDir, 'schema.prisma'));
  } else {
    writeFileSync(join(testDir, 'schema.prisma'), schema.text, 'utf-8');
  }
  const config = readFileSync(join(JOURNEY_FIXTURES, 'prisma.config.prisma7.ts'), 'utf-8').replace(
    /\{\{DB_URL\}\}/g,
    () => connectionString,
  );
  const configPath = join(testDir, 'prisma.config.ts');
  writeFileSync(configPath, config, 'utf-8');
  return { testDir, configPath, outputDir: testDir };
}

interface SourceDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly sourceId?: string;
  readonly span?: { readonly start: { readonly line: number } };
}

/** What a `db verify --json` run found: its outcome and mode, whether it was strict, and the schema warnings of every space. */
function verifyFindings(run: { readonly presented?: { readonly data: unknown } | undefined }) {
  const data = run.presented?.data as {
    readonly outcome: string;
    readonly mode: string;
    readonly strict?: boolean;
    readonly spaces?: readonly { readonly warnings: readonly unknown[] }[];
  };
  return {
    outcome: data.outcome,
    mode: data.mode,
    strict: data.strict,
    warnings: data.spaces?.flatMap((space) => space.warnings),
  };
}

function output(run: { readonly stdout: string; readonly stderr: string }): string {
  return `${stripAnsi(run.stderr)}\n${stripAnsi(run.stdout)}`;
}

withTempDir(({ createTempDir }) => {
  describe('Journey: Prisma 7 schema as the contract source', () => {
    const db = useDevDatabase({
      onReady: (cs) => withClient(cs, (client) => client.query(MIGRATION_SQL)),
    });

    it(
      'contract emit, db sign, and db verify succeed against the database Prisma 7 built',
      async () => {
        const ctx = setupPrisma7Project(createTempDir, db.connectionString, {
          copyFrom: join(PRISMA7_FIXTURES, 'supported/schema.prisma'),
        });

        const emit = await runContractEmit(ctx, ['--json']);
        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
        const contractJsonPath = join(ctx.testDir, 'contract.json');
        const contractDtsPath = join(ctx.testDir, 'contract.d.ts');
        expect(existsSync(contractJsonPath)).toBe(true);
        expect(existsSync(contractDtsPath)).toBe(true);
        const contractDts = readFileSync(contractDtsPath, 'utf-8');
        expect(contractDts).toContain("['public']['Post']['title']");
        expect(contractDts).not.toContain("['public']['Post']['search']");
        expect(emit.presented?.data).toMatchObject({
          contract: { storageHash: expect.any(String) },
          files: { json: expect.any(String), dts: expect.any(String) },
        });

        // The emitted contract carries the rules the interpreter applied, so
        // a rule regression fails here before it fails db verify.
        const contract: unknown = JSON.parse(readFileSync(contractJsonPath, 'utf-8'));
        const namespaces = (
          contract as {
            storage: {
              namespaces: Record<
                string,
                {
                  entries: {
                    table: Record<string, unknown>;
                    native_enum?: Record<string, unknown>;
                  };
                }
              >;
            };
          }
        ).storage.namespaces;
        expect(Object.keys(namespaces).sort()).toEqual(['audit', 'public']);
        expect(
          Object.fromEntries(
            Object.entries(namespaces).map(([id, namespace]) => [
              id,
              {
                tables: Object.keys(namespace.entries.table).sort(),
                enums: Object.keys(namespace.entries.native_enum ?? {}).sort(),
              },
            ]),
          ),
        ).toEqual({
          audit: {
            tables: ['Composite', 'CompositeChild', 'Label', '_LabelToPost', 'audit_log'],
            enums: ['AuditAction'],
          },
          public: {
            tables: [
              'Defaults',
              'LegacyThing',
              'ListDefaults',
              'NativeTypes',
              'NumberDefaults',
              'Post',
              'Profile',
              'Review',
              'Scalars',
              'Settings',
              'Tag',
              'TemporalDefaults',
              'Timestamps',
              'User',
              '_Favorites',
              '_Follows',
              '_PostToTag',
              'mapped_indexes',
            ],
            enums: ['user_role'],
          },
        });
        const publicTables = namespaces['public']?.entries.table;
        expect(publicTables?.['_PostToTag']).toMatchObject({
          primaryKey: { columns: ['A', 'B'] },
          indexes: [expect.objectContaining({ name: '_PostToTag_B_index' })],
          foreignKeys: [
            expect.objectContaining({ onDelete: 'cascade', onUpdate: 'cascade' }),
            expect.objectContaining({ onDelete: 'cascade', onUpdate: 'cascade' }),
          ],
        });
        expect(publicTables?.['Post']).toMatchObject({
          foreignKeys: expect.arrayContaining([
            expect.objectContaining({
              source: expect.objectContaining({ columns: ['authorId'] }),
              onDelete: 'restrict',
              onUpdate: 'cascade',
            }),
          ]),
        });

        const scalars = publicTables?.['Scalars'] as
          | { readonly columns: Record<string, unknown>; readonly checks?: readonly unknown[] }
          | undefined;
        expect({
          stringList: scalars?.columns['stringList'],
          checks: scalars?.checks ?? [],
        }).toEqual({
          stringList: {
            dataType: 'pg/text',
            codecId: 'pg/text@1',
            nullable: true,
            many: { elementNullable: true },
          },
          checks: [],
        });

        const sign = await runDbSign(ctx, ['--json']);
        expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);

        const verify = await runDbVerify(ctx, ['--json']);
        expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(0);
        expect(verifyFindings(verify)).toEqual({
          outcome: 'match',
          mode: 'full',
          strict: false,
          warnings: [],
        });

        const strictVerify = await runDbVerify(ctx, ['--json', '--strict']);
        expect(strictVerify.exitCode, `db verify --strict\n${output(strictVerify)}`).toBe(0);
        expect(verifyFindings(strictVerify)).toEqual({
          outcome: 'match',
          mode: 'full',
          strict: true,
          warnings: [],
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'contract emit writes the profile hash of the capabilities it writes',
      async () => {
        const ctx = setupPrisma7Project(createTempDir, db.connectionString, {
          copyFrom: join(PRISMA7_FIXTURES, 'supported/schema.prisma'),
        });

        const emit = await runContractEmit(ctx, ['--json']);

        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
        const contract = JSON.parse(readFileSync(join(ctx.testDir, 'contract.json'), 'utf-8')) as {
          readonly target: string;
          readonly targetFamily: string;
          readonly requiredCapabilities: readonly string[];
          readonly profileHash: string;
        };
        expect([
          ...new Set(contract.requiredCapabilities.map((key) => key.slice(0, key.indexOf('.')))),
        ]).toEqual(['conn', 'db']);
        expect(contract.profileHash).toBe(
          computeProfileHash({
            requiredCapabilities: contract.requiredCapabilities,
          }),
        );
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'contract format aligns the fields of a view, attributes included',
      async () => {
        const schema = (view: string) =>
          `datasource db {\n  provider = "postgresql"\n}\n\nmodel User {\n  id Int @id\n}\n\n${view}`;
        const ctx = setupPrisma7Project(createTempDir, db.connectionString, {
          text: schema(
            'view ActiveUsers {\nid Int @unique\nemail   String @map("user_email")\n}\n',
          ),
        });

        const format = await runFormat(ctx);

        expect(format.exitCode, `contract format\n${output(format)}`).toBe(0);
        expect(readFileSync(join(ctx.testDir, 'schema.prisma'), 'utf-8')).toBe(
          schema(
            'view ActiveUsers {\n  id    Int    @unique\n  email String @map("user_email")\n}\n',
          ),
        );
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'a schema with relationMode = "prisma" emits with one warning, and contract print refuses it',
      async () => {
        const ctx = setupPrisma7Project(createTempDir, db.connectionString, {
          copyFrom: join(PRISMA7_FIXTURES, 'relation-mode/schema.prisma'),
        });
        const warningStart =
          './schema.prisma:3:3 relationMode = "prisma": the database has no foreign keys';
        const relations = [
          'Relations:',
          'onDelete: Cascade: Post.author, Attachment.post, Audit.user',
          'onDelete: SetNull (the Prisma 7 default): Comment.author',
          'onDelete: Restrict (the Prisma 7 default): Profile.user',
          'onUpdate: Cascade (the Prisma 7 default): Post.author, Attachment.post, Comment.author, Profile.user, Audit.user',
        ];

        const terminalRun = await runContractEmit(ctx);
        expect(terminalRun.exitCode, `contract emit\n${output(terminalRun)}`).toBe(0);
        const terminalText = stripAnsi(terminalRun.stderr);
        expect(terminalText.split('[PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED]')).toHaveLength(2);
        expect(terminalText).toContain(warningStart);
        const lines = terminalText.split('\n').map((line) => line.trim());
        const listStart = lines.findIndex((line) => line.endsWith('Relations:'));
        expect([
          lines[listStart]?.slice(-'Relations:'.length),
          ...lines.slice(listStart + 1, listStart + relations.length),
        ]).toEqual(relations);

        const emit = await runContractEmit(ctx, ['--json']);
        expect(emit.exitCode, `contract emit --json\n${output(emit)}`).toBe(0);
        expect(emit.envelope).toMatchObject({
          ok: true,
          diagnostics: [
            {
              code: 'PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED',
              severity: 'warn',
              summary: expect.stringContaining(warningStart),
              where: { path: './schema.prisma', line: 3 },
            },
          ],
        });

        const print = await runContractPrint(ctx);
        expect(print.exitCode, `contract print\n${output(print)}`).toBe(2);
        expect(stripAnsi(print.stderr)).toContain('has no foreign key in storage');
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'a schema that is refused fails contract emit with one diagnostic and writes nothing',
      async () => {
        const ctx = setupPrisma7Project(createTempDir, db.connectionString, {
          text: REFUSED_VIEW_SCHEMA,
        });

        const terminalRun = await runContractEmit(ctx);
        expect(terminalRun.exitCode).toBe(2);
        expect(stripAnsi(terminalRun.stderr)).toContain(
          '[PSL.PRISMA7_VIEW_UNSUPPORTED] ./schema.prisma:10:10 View "ActiveUsers" can\'t have @id.',
        );
        expect(stripAnsi(terminalRun.stderr)).not.toContain('return ok(Contract)');

        const emit = await runContractEmit(ctx, ['--json']);
        expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(2);
        expect(existsSync(join(ctx.testDir, 'contract.json'))).toBe(false);
        expect(existsSync(join(ctx.testDir, 'contract.d.ts'))).toBe(false);

        const envelope = emit.envelope;
        expect(envelope).toMatchObject({
          ok: false,
          error: {
            code: 'CONTRACT.SOURCE_LOAD_FAILED',
            why: 'Prisma 7 schema interpretation failed',
          },
          diagnostics: [
            {
              code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
              severity: 'error',
              summary: expect.stringContaining(
                './schema.prisma:10:10 View "ActiveUsers" can\'t have @id.',
              ),
              nextActions: [],
              where: { path: './schema.prisma', line: 10 },
            },
          ],
        });
        const findings =
          envelope !== undefined && 'diagnostics' in envelope ? envelope.diagnostics : undefined;
        expect(findings?.[0]).not.toHaveProperty('meta');
        // The source's diagnostics ride on the error's meta, one per construct.
        const meta = (
          envelope as { error?: { meta?: { diagnostics?: readonly SourceDiagnostic[] } } }
        ).error?.meta;
        expect(meta?.diagnostics).toEqual([
          expect.objectContaining({
            code: 'PSL.PRISMA7_VIEW_UNSUPPORTED',
            message: expect.stringContaining('View "ActiveUsers" can\'t have @id.'),
            sourceId: './schema.prisma',
            span: expect.objectContaining({ start: expect.objectContaining({ line: 10 }) }),
          }),
        ]);
      },
      timeouts.spinUpPpgDev,
    );
  });
});
