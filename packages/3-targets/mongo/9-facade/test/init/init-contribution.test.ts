import { readFileSync } from 'node:fs';
import type { ReadmeInput } from '@internal/cli/init-contribution';
import type { ContractSourceFormat } from '@internal/config/config-types';
import { MONGO_MIN_SERVER_VERSION } from '@internal/target-mongo/server-version';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import contribution from '../../src/exports/init';

const INIT_DIR = join(import.meta.dirname, '../../src/init');

function placeholders(templateFile: string): Set<string> {
  const content = readFileSync(join(INIT_DIR, templateFile), 'utf-8');
  return new Set([...content.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1] ?? ''));
}

const REQUIREMENTS = [
  '## Requirements',
  '',
  '- **MongoDB 8.0 or newer.** Older servers are not supported. Run `db.runCommand({ buildInfo: 1 })` against your server to verify.',
  "- `pnpm prisma orm init` doesn't connect to your database unless you pass `--probe-db`, which checks the server's version. Commands that work on a database, such as `db update` and `db migrate`, do connect.",
].join('\n');

function quickReferenceFor(mode: ContractSourceFormat, schemaPath: string): string {
  return contribution.quickReference({
    mode,
    schemaPath,
    cliCommand: 'pnpm prisma',
    requirements: REQUIREMENTS,
  });
}

function readme(input: ReadmeInput): string {
  if (contribution.readme === undefined) {
    throw new Error('the contribution writes no README');
  }
  return contribution.readme(input);
}

interface Field {
  readonly name: string;
  readonly nullable: boolean;
}

function sampleFields(sample: string): Field[] {
  return [...sample.matchAll(/^\s+(\w+)(?::\s+field\.|\s+(?:Int|String|ObjectId)\b)(.*)$/gm)].map(
    ([, name = '', rest = '']) => ({
      name,
      nullable: rest.startsWith('?') || rest.includes('.optional()'),
    }),
  );
}

function resultFields(reference: string): Field[] {
  const type = reference.match(/^\/\/ \{ (.*) \} \| null$/m)?.[1] ?? '';
  return type.split('; ').map((field) => ({
    name: field.split(':')[0] ?? '',
    nullable: field.endsWith(' | null'),
  }));
}

describe('templates', () => {
  it('states the server version the target package supports', () => {
    expect(contribution.serverRequirement).toEqual({
      minVersion: MONGO_MIN_SERVER_VERSION,
      checkCommand: 'db.runCommand({ buildInfo: 1 })',
    });
  });

  it('installs the driver it declares as a peer dependency', () => {
    expect(contribution.peerPackages).toEqual(['mongodb']);
  });

  it('cannot take a Prisma 7 schema', () => {
    expect(contribution.prisma7QuickReference).toBeUndefined();
  });

  describe('starterContract', () => {
    it('uses ObjectId ids for PSL', () => {
      const schema = contribution.starterContract('psl');

      expect(schema).toContain('model User');
      expect(schema).toContain('model Post');
      expect(schema).toContain('username String?');
      expect(schema).toContain('ObjectId @id @map("_id")');
      expect(schema).not.toContain('autoincrement');
    });

    it('includes @@map collection names for PSL', () => {
      const schema = contribution.starterContract('psl');

      expect(schema).toContain('@@map("users")');
      expect(schema).toContain('@@map("posts")');
    });

    it('uses defineContract for TypeScript imported from facade', () => {
      const schema = contribution.starterContract('typescript');

      expect(schema).toContain('defineContract');
      expect(schema).toContain("from '@internal/mongo/contract-builder'");
      expect(schema).toContain('username: field.scalar(type.String()).optional()');
    });

    it('only imports from the facade package for TypeScript', () => {
      const schema = contribution.starterContract('typescript');

      const specifiers = [
        ...schema.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g),
      ].map((match) => match[1]);
      expect(specifiers.length).toBeGreaterThan(0);
      for (const specifier of specifiers) {
        expect(specifier).toMatch(/^@internal\/mongo(\/.+)?$/);
      }
    });

    it('uses the callback-factory defineContract signature', () => {
      const schema = contribution.starterContract('typescript');

      expect(schema).toMatch(
        /defineContract\(\s*\{\s*\},\s*\(\{ field, model, rel(, gen)?, type \}\) => [({]/,
      );
      expect(schema).not.toMatch(/\{ family:/);
      expect(schema).toContain('models: {');
    });

    it('does not import field/model/rel as bare top-level helpers', () => {
      const schema = contribution.starterContract('typescript');

      expect(schema).not.toMatch(/import \{[^}]*\bfield\b[^}]*\} from/);
      expect(schema).not.toMatch(/import \{[^}]*\bmodel\b[^}]*\} from/);
      expect(schema).not.toMatch(/import \{[^}]*\brel\b[^}]*\} from/);
    });

    it('keeps string references and inline relations — its builder has no token chain', () => {
      const schema = contribution.starterContract('typescript');

      expect(schema).toContain("rel.belongsTo('User'");
      expect(schema).toContain('relations: {');
      expect(schema).not.toMatch(/\}\)\.relations\(/);
    });
  });

  describe('databaseFile', () => {
    it('generates db.ts with lazy facade and DATABASE_URL binding', () => {
      const db = contribution.databaseFile();

      expect(db).toContain("import mongo from '@internal/mongo/runtime'");
      expect(db).toContain("import { contractFromJson } from '@internal/mongo/static'");
      expect(db).toContain('export const contract = contractFromJson<Contract>(contractJson);');
      expect(db).toContain('mongo({\n  contract,\n');
      expect(db).toContain("url: process.env['DATABASE_URL']!,");
      expect(db).not.toContain('await db.connect');
      const internalImports = db.split('\n').filter((l) => l.includes("from '@internal/"));
      expect(internalImports).toHaveLength(2);
    });
  });

  describe('envExample', () => {
    it('states the connection string shape and the minimum server version', () => {
      expect(contribution.envExample()).toBe(
        [
          '# Connection string for MongoDB.',
          '# Requires MongoDB >= 8.0.',
          '',
          '# Standalone local mongod / `docker run mongo:8` — no replica set required for first-run queries.',
          '# Transactions and change streams need a replica set; add ?replicaSet=... only after initiating one.',
          '',
          'DATABASE_URL="mongodb://user:password@localhost:27017/mydb"',
          '',
        ].join('\n'),
      );
    });
  });

  describe('quickReference', () => {
    it('contains mongo-specific content', () => {
      const md = quickReferenceFor('psl', 'src/prisma/contract.prisma');

      expect(md).toContain('MongoDB');
      expect(md).toContain('@internal/mongo');
      expect(md).toContain('mongodb://');
    });

    it('contains lazy ORM query example (no manual connect step)', () => {
      const md = quickReferenceFor('psl', 'src/prisma/contract.prisma');

      expect(md).toContain('db.orm.users');
      expect(md).toContain('.where({ email:');
      expect(md).toContain('.first()');
      expect(md).not.toContain('await db.connect(');
      expect(md).not.toContain('client.orm.User');
    });

    it('places the requirements it is given', () => {
      expect(quickReferenceFor('psl', 'src/prisma/contract.prisma')).toContain(REQUIREMENTS);
    });

    it('says nothing about features that a later release can add', () => {
      const md = quickReferenceFor('psl', 'src/prisma/contract.prisma');

      expect(md).not.toMatch(/linear\.app|TML-|roadmap|transaction|\byet\b/i);
    });

    it('documents the escape hatches and steers users away from db.runtime()', () => {
      const md = quickReferenceFor('psl', 'src/prisma/contract.prisma');

      expect(md).toContain('db.query');
      expect(md).toContain('mongoClient');
      expect(md).not.toMatch(/drop down[^\n]*via `db\.runtime\(\)`/);
      expect(md).not.toMatch(/use `db\.runtime\(\)`[^.\n]*if you need transactions/i);
    });

    describe('schema sample (FR5.1)', () => {
      it('psl: shows a PSL `model { ... }` block', () => {
        const md = quickReferenceFor('psl', 'src/prisma/contract.prisma');

        expect(md).toContain('```prisma');
        expect(md).toContain('model User');
        expect(md).toContain('ObjectId @id @map("_id")');
        expect(md).not.toContain('defineContract');
      });

      it('typescript: shows a TS `defineContract` block (no PSL)', () => {
        const md = quickReferenceFor('typescript', 'src/prisma/contract.ts');

        expect(md).toContain('```typescript');
        expect(md).toContain('defineContract');
        expect(md).toContain("from '@internal/mongo/contract-builder'");
        expect(md).not.toContain('```prisma');
        expect(md).not.toMatch(/^model User \{/m);
      });
    });
  });

  describe.each([
    ['psl', 'src/prisma/contract.prisma', 'string'],
    ['typescript', 'src/prisma/contract.ts', 'string'],
  ] as const)(
    'the %s quick reference holds for any contract and config',
    (mode, schemaPath, idType) => {
      const reference = quickReferenceFor(mode, schemaPath);

      it('links to the contract and the config, and prints neither', () => {
        expect(reference).toContain(`[\`${schemaPath}\`](${schemaPath})`);
        expect(reference).toContain('[`prisma.config.ts`](prisma.config.ts)');
        expect(reference).not.toContain('definePrismaConfig');
        expect(reference).toContain('This is an example of a model');
      });

      it('names no required capabilities, whose server version the project can change', () => {
        expect(contribution.contractSample(mode)).not.toMatch(/capabilities/i);
        expect(reference).not.toMatch(/capabilities/i);
      });

      it('gives the query result the fields of the example model', () => {
        expect(resultFields(reference)).toEqual([
          { name: 'id', nullable: false },
          { name: 'email', nullable: false },
          { name: 'username', nullable: true },
          { name: 'name', nullable: true },
        ]);
        expect(sampleFields(contribution.contractSample(mode))).toEqual(resultFields(reference));
        expect(reference).toContain(`// { id: ${idType}; email: string;`);
      });

      it('offers the Vite plugin only for a Prisma schema, because it emits a TypeScript contract once', () => {
        expect(reference).toContain(
          'If you use Vite and your contract is a Prisma schema, `prismaVitePlugin`',
        );
      });

      it('names the emitted files by the contract file, whose name the project chooses', () => {
        expect(reference).toContain('take its name');
        expect(reference).not.toMatch(/contract\.(json|d\.ts)/);
      });

      it('leads to the help for planning a migration, whose flags depend on the project', () => {
        expect(reference).toContain('`pnpm prisma db update`');
        expect(reference).toContain('`pnpm prisma migration plan --help`');
        expect(reference.slice(reference.indexOf('### Workflow'))).not.toContain('db migrate');
      });

      it('gives the import path that `nodenext` and `node16` need', () => {
        expect(reference).toContain('`./src/prisma/db.js`');
      });

      it('says nothing about how a package manager picks versions', () => {
        expect(reference).not.toMatch(/pnpm-workspace|catalog/);
      });

      it('claims no `.env` file, plugin or output folder that the project may not have', () => {
        expect(reference).toContain('Set `DATABASE_URL` in the environment or in a `.env` file.');
        expect(reference).not.toContain('](./.env)');
        expect(reference).not.toContain('Next.js');
        expect(reference).toContain('unless `output` in `prisma.config.ts` names another folder');
      });

      it('sends coding agents to the skill before the first section', () => {
        const start = reference.slice(0, reference.indexOf('\n## '));

        expect(start).toContain(
          '**Coding agents:** start at the `SKILL.md` of the `prisma-8` skill',
        );
        expect(start).toContain('here or at the workspace root');
        expect(start).toContain(
          '`pnpm prisma skills sync` installs it, unless `prisma.config.ts` turns skills off',
        );
      });
    },
  );

  describe('rendering', () => {
    it('inserts values as they are, even ones that look like placeholders or patterns', () => {
      const schemaPath = 'src/cost$&$$/{{pkg}}/contract.prisma';

      const md = quickReferenceFor('psl', schemaPath);

      expect(md).toContain(schemaPath);
    });
  });

  describe('per-cell snapshots (FR5.4)', () => {
    for (const authoring of ['psl', 'typescript'] as const) {
      describe(`mongo + ${authoring}`, () => {
        const schemaPath =
          authoring === 'typescript' ? 'src/prisma/contract.ts' : 'src/prisma/contract.prisma';

        it('starterSchema is stable', () => {
          expect(contribution.starterContract(authoring)).toMatchSnapshot();
        });

        it('dbFile is stable', () => {
          expect(contribution.databaseFile()).toMatchSnapshot();
        });

        it('quickReferenceMd is stable', () => {
          expect(quickReferenceFor(authoring, schemaPath)).toMatchSnapshot();
        });
      });
    }
  });

  describe('template variable consistency', () => {
    it('init-quick-reference.md has the placeholders the quick reference fills', () => {
      expect(placeholders('init-quick-reference.md')).toEqual(
        new Set([
          'schemaPath',
          'schemaDir',
          'dbImportPath',
          'pkgRun',
          'pkg',
          'schemaSample',
          'requirements',
        ]),
      );
    });

    it('init-readme.md has the placeholders the README fills', () => {
      expect(placeholders('init-readme.md')).toEqual(
        new Set([
          'projectName',
          'contractPath',
          'runDev',
          'runContractEmit',
          'runDbUp',
          'runDbDown',
          'runDbReset',
          'runMigrationPlan',
          'runMigrate',
          'runDbSeed',
        ]),
      );
    });
  });

  describe('minimalProjectReadmeMd', () => {
    it('leads with db:up before dev', () => {
      const md = readme({
        projectName: 'my-app',
        contractPath: 'prisma/contract.prisma',
        runScript: (script) => `npm run ${script}`,
      });

      expect(md).toMatch(/## First run/);
      expect(md).toContain('npm run db:up');
      expect(md).toContain('npm run dev');
      expect(md.indexOf('npm run db:up')).toBeLessThan(md.indexOf('npm run dev'));
      expect(md).not.toContain('Run the migration and seed scripts first');
    });

    describe('per-target snapshots', () => {
      it('mongo readme is stable', () => {
        expect(
          readme({
            projectName: 'my-app',
            contractPath: 'prisma/contract.ts',
            runScript: (script) => `pnpm run ${script}`,
          }),
        ).toMatchSnapshot();
      });
    });
  });
});
