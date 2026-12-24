import type { ContractSourceFormat } from '@internal/config/config-types';
import { describe, expect, it } from 'vitest';
import contribution from '../../src/exports/init';

const MODES: readonly ContractSourceFormat[] = ['psl', 'typescript'];

function moduleSpecifiers(source: string): string[] {
  return [...source.matchAll(/(?:\bfrom\s*|\bimport\s*)['"]([^'"]+)['"]/g)].map(
    (match) => match[1] ?? '',
  );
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

describe('the SQLite init contribution', () => {
  it('names the package, its config module and no drivers to install', () => {
    expect(contribution).toMatchObject({
      label: 'SQLite',
      configModule: '@internal/sqlite/config',
      peerPackages: [],
      authoringModes: ['psl', 'typescript'],
    });
  });

  it('states no server requirement and has no probe, since the database is a file', () => {
    expect(contribution.serverRequirement).toBeUndefined();
    expect(contribution.probe).toBeUndefined();
    expect(contribution.prisma7QuickReference).toBeUndefined();
  });

  it.each(MODES)('imports only from the package in the %s starter contract', (mode) => {
    const specifiers = moduleSpecifiers(contribution.starterContract(mode));
    for (const specifier of specifiers) {
      expect(specifier).toMatch(/^@internal\/sqlite\//);
    }
    expect(contribution.starterContract(mode)).toContain('User');
  });

  it('opens the database file DATABASE_URL names, as the config does', () => {
    const db = contribution.databaseFile();

    expect(db).toContain("import 'dotenv/config';");
    expect(db).toContain("from '@internal/sqlite/runtime'");
    expect(db).toContain("from '@internal/sqlite/static'");
    expect(db).toContain("path: process.env['DATABASE_URL']!");
  });

  it('sets DATABASE_URL to the path of a database file', () => {
    expect(contribution.envExample()).toContain('DATABASE_URL="./dev.db"');
    expect(contribution.envExample()).not.toContain('://');
  });

  it('writes the newest version’s and the driver’s mixins in a capabilities block after the marker of the PSL starter', () => {
    expect(contribution.starterContract('psl')).toMatch(
      /^\/\/ use prisma-8\n\ncapabilities \{\n {2}\+sqlite3_39\n {2}\+sqliteDriver\n\}\n\nmodel User \{/,
    );
  });

  it('writes the contract path alone into the config, so the schema’s block is its only list', () => {
    expect(contribution.contractEntry).toBeUndefined();
  });

  it.each(MODES)('fills every placeholder of the %s quick reference', (mode) => {
    const text = contribution.quickReference({
      mode,
      schemaPath: 'src/prisma/contract.prisma',
      cliCommand: 'pnpm prisma',
      requirements: '',
    });

    expect(text).not.toMatch(/\{\{\w+\}\}/);
    expect(text).toContain('This project is set up for SQLite.');
    expect(text).toContain('DATABASE_URL="./dev.db"');
    expect(text).toContain("import { db } from './src/prisma/db';");
    expect(text).toContain('db.orm.User');
    expect(text).toContain(contribution.contractSample(mode));
  });

  describe.each([
    ['psl', 'src/prisma/contract.prisma', 'number'],
    ['typescript', 'src/prisma/contract.ts', 'string'],
  ] as const)(
    'the %s quick reference holds for any contract and config',
    (mode, schemaPath, idType) => {
      const reference = contribution.quickReference({
        mode,
        schemaPath,
        cliCommand: 'pnpm prisma',
        requirements: '',
      });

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
        if (mode === 'typescript') {
          expect(reference).toContain('return it in `models`');
        }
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
});
