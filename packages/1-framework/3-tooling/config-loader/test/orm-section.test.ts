import type { SectionProvenance } from '@prisma/cli-engine';
import { describe, expect, it } from 'vitest';
import { descriptorRelationshipProblems, validateOrmSection } from '../src/orm-section';

const FILE = '/project/prisma.config.ts';

function provenanceFor(raw: Record<string, unknown>): SectionProvenance {
  return { files: [FILE], keys: Object.fromEntries(Object.keys(raw).map((key) => [key, FILE])) };
}

const descriptorBase = {
  familyId: 'sql',
  targetId: 'postgres',
  version: '1.0.0',
  create: () => ({}),
};

function validRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    family: {
      kind: 'family',
      id: 'sql',
      familyId: 'sql',
      version: '1.0.0',
      emission: {},
      create: () => ({}),
    },
    target: { ...descriptorBase, kind: 'target', id: 'postgres' },
    adapter: { ...descriptorBase, kind: 'adapter', id: 'pg' },
    ...overrides,
  };
}

function fields(raw: Record<string, unknown>): readonly string[] {
  const result = validateOrmSection(raw, provenanceFor(raw));
  return result.ok
    ? []
    : result.diagnostics.map((diagnostic) => String(diagnostic.meta?.['field']));
}

describe('the orm section', () => {
  it('supplies the default contract output next to the default source directory', () => {
    const raw = validRaw({ contract: { source: { format: 'typescript', load: () => ({}) } } });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value.contract?.output).toBe('/project/src/prisma/contract.json');
  });

  it('accepts a valid config, supplies the migrations dir, and records baseDir', () => {
    const raw = validRaw();

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value).toMatchObject({
      target: { targetId: 'postgres' },
      migrations: { dir: '/project/migrations' },
      baseDir: '/project',
    });
  });

  it('resolves contract inputs, output and migrations dir against the config file', () => {
    const raw = validRaw({
      contract: {
        source: { format: 'psl', inputs: ['./schema.prisma'], load: () => ({}) },
        output: 'out/contract.json',
      },
      migrations: { dir: './db' },
    });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value).toMatchObject({
      contract: {
        source: { inputs: ['/project/schema.prisma'] },
        output: '/project/out/contract.json',
      },
      migrations: { dir: '/project/db' },
    });
  });

  it('resolves glob pattern inputs against the config file and keeps the pattern', () => {
    const raw = validRaw({
      contract: {
        source: {
          format: 'psl',
          load: () => ({}),
          inputs: ['./prisma/**/*.prisma', './extra.prisma'],
        },
      },
    });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value.contract?.source.inputs).toEqual([
      '/project/prisma/**/*.prisma',
      '/project/extra.prisma',
    ]);
  });

  it('leaves an absolute path alone', () => {
    const raw = validRaw({ migrations: { dir: '/elsewhere/db' } });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value.migrations?.dir).toBe('/elsewhere/db');
  });

  it('keeps the module names generated files import from as written', () => {
    const raw = validRaw({
      contract: {
        source: { format: 'psl', load: () => ({}) },
        typesModule: '@acme/orm-db/contract-types',
      },
      migrations: { module: '@acme/orm-db/migration' },
    });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value).toMatchObject({
      contract: { typesModule: '@acme/orm-db/contract-types' },
      migrations: { dir: '/project/migrations', module: '@acme/orm-db/migration' },
    });
  });

  it('reports module names that are not strings', () => {
    expect(
      fields(
        validRaw({
          contract: { source: { format: 'psl', load: () => ({}) }, typesModule: 1 },
          migrations: { module: false },
        }),
      ),
    ).toEqual(['migrations.module', 'contract.typesModule']);
  });

  it('reports each missing descriptor under its own field', () => {
    expect(fields({})).toEqual(['adapter', 'family', 'target']);
  });

  it('reports descriptor field problems', () => {
    expect(fields(validRaw({ family: { kind: 'family' } }))).toEqual([
      'family.create',
      'family.emission',
      'family.familyId',
      'family.id',
      'family.version',
    ]);
  });

  it('reports a family mismatch on the target', () => {
    expect(
      fields(
        validRaw({ target: { ...descriptorBase, kind: 'target', id: 'x', familyId: 'mongo' } }),
      ),
    ).toEqual(['target.familyId']);
  });

  it('reports adapter, driver and extension mismatches against the target', () => {
    expect(
      fields(
        validRaw({ adapter: { ...descriptorBase, kind: 'adapter', id: 'pg', targetId: 'mysql' } }),
      ),
    ).toEqual(['adapter.targetId']);
    expect(
      fields(
        validRaw({ driver: { ...descriptorBase, kind: 'driver', id: 'd', familyId: 'mongo' } }),
      ),
    ).toEqual(['driver.familyId']);
    expect(
      fields(
        validRaw({
          extensions: [
            { ...descriptorBase, kind: 'extension', id: 'e' },
            { ...descriptorBase, kind: 'extension', id: 'f', targetId: 'mysql' },
          ],
        }),
      ),
    ).toEqual(['extensions.1.targetId']);
  });

  it('checks a relationship only between subsections the caller accepts', () => {
    const mismatched = { familyId: 'mongo', targetId: 'mysql' };
    const config = {
      family: { familyId: 'sql' },
      target: { familyId: 'sql', targetId: 'postgres' },
      driver: mismatched,
      extensions: [mismatched],
    };

    expect(descriptorRelationshipProblems(config, () => true).map((p) => p.path)).toEqual([
      ['driver', 'familyId'],
      ['driver', 'targetId'],
      ['extensions', 0, 'familyId'],
      ['extensions', 0, 'targetId'],
    ]);
    expect(
      descriptorRelationshipProblems(
        config,
        (section) => section !== 'driver' && section !== 'extensions',
      ),
    ).toEqual([]);
  });

  it('reports the removed extensionPacks key', () => {
    expect(fields(validRaw({ extensionPacks: [] }))).toEqual(['extensionPacks']);
  });

  it('reports contract problems under contract fields', () => {
    expect(
      fields(
        validRaw({
          contract: { source: { format: 'psl', inputs: ['a', 1], load: () => ({}) }, output: 3 },
        }),
      ),
    ).toEqual(['contract.source.inputs.1', 'contract.output']);
    expect(fields(validRaw({ contract: {} }))).toEqual(['contract.source']);
  });

  it.each([
    ['no format', { load: () => ({}) }],
    ['a format other than psl or typescript', { format: 'prisma7', load: () => ({}) }],
  ])('reports a contract source with %s', (_label, source) => {
    expect(fields(validRaw({ contract: { source } }))).toEqual(['contract.source.format']);
  });

  it('reports a grammar it does not know, and parser options it does not know', () => {
    const source = (parserOptions: unknown) => ({ format: 'psl', load: () => ({}), parserOptions });

    expect(fields(validRaw({ contract: { source: source({ grammar: 'prisma-5' }) } }))).toEqual([
      'contract.source.parserOptions.grammar',
    ]);
    expect(fields(validRaw({ contract: { source: source(true) } }))).toEqual([
      'contract.source.parserOptions',
    ]);
    expect(fields(validRaw({ contract: { source: source({ grammer: 'prisma-7' }) } }))).toEqual([
      'contract.source.parserOptions.grammer',
    ]);
    expect(fields(validRaw({ contract: { source: source({ grammar: 'prisma-7' }) } }))).toEqual([]);
    expect(fields(validRaw({ contract: { source: source({ grammar: 'prisma-8' }) } }))).toEqual([]);
  });

  it('reports capability mixins that are not a name, keys and a description', () => {
    const source = (capabilityMixins: unknown) => ({
      format: 'psl',
      load: () => ({}),
      capabilityMixins,
    });
    const postgres17 = { name: 'postgres17', keys: ['db.returning'], description: 'PostgreSQL 17' };

    expect(fields(validRaw({ contract: { source: source([postgres17]) } }))).toEqual([]);
    expect(fields(validRaw({ contract: { source: source([]) } }))).toEqual([]);
    expect(fields(validRaw({ contract: { source: source(postgres17) } }))).toEqual([
      'contract.source.capabilityMixins',
    ]);
    expect(
      fields(validRaw({ contract: { source: source([{ ...postgres17, keys: [1] }]) } })),
    ).toEqual(['contract.source.capabilityMixins.0.keys.0']);
    expect(
      fields(validRaw({ contract: { source: source([{ name: 'postgres17', keys: [] }]) } })),
    ).toEqual(['contract.source.capabilityMixins.0.description']);
    expect(
      fields(validRaw({ contract: { source: source([{ ...postgres17, keyword: 'model' }]) } })),
    ).toEqual(['contract.source.capabilityMixins.0.keyword']);
  });

  it('reports migrations and formatter problems', () => {
    expect(fields(validRaw({ migrations: { dir: 42 } }))).toEqual(['migrations.dir']);
    expect(fields(validRaw({ formatter: { indent: 0, newline: 'CR' } }))).toEqual([
      'formatter.indent',
      'formatter.newline',
    ]);
    expect(fields(validRaw({ formatter: { indent: 'tab', newline: 'LF' } }))).toEqual([]);
  });

  it.each([true, false])('keeps db.ledgerContracts: %s', (ledgerContracts) => {
    const raw = validRaw({ db: { ledgerContracts } });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value.db).toEqual({ ledgerContracts });
  });

  it.each(['yes', 1, null])(
    'refuses db.ledgerContracts: %j, naming its path',
    (ledgerContracts) => {
      const raw = validRaw({ db: { ledgerContracts } });

      const result = validateOrmSection(raw, provenanceFor(raw));

      expect(
        result.ok
          ? []
          : result.diagnostics.map((diagnostic) => ({
              code: diagnostic.code,
              field: diagnostic.meta?.['field'],
            })),
      ).toEqual([{ code: 'CLI.CONFIG_FIELD_INVALID', field: 'db.ledgerContracts' }]);
    },
  );

  it.each(['storeContracts', 'ledgerContract'])(
    'refuses an unknown key db.%s, so a renamed or misspelled setting is not ignored',
    (key) => {
      const raw = validRaw({ db: { [key]: false } });

      const result = validateOrmSection(raw, provenanceFor(raw));

      expect(
        result.ok
          ? []
          : result.diagnostics.map((diagnostic) => ({
              code: diagnostic.code,
              field: diagnostic.meta?.['field'],
            })),
      ).toEqual([{ code: 'CLI.CONFIG_FIELD_INVALID', field: `db.${key}` }]);
    },
  );

  it('keeps every descriptor and the connection as the config file built them', () => {
    class Serializer {
      deserializeContract(json: unknown): unknown {
        return json;
      }
    }
    const target = {
      ...descriptorBase,
      kind: 'target',
      id: 'postgres',
      contractSerializer: new Serializer(),
      create() {
        return this.id;
      },
    };
    const source = { format: 'psl', inputs: ['./schema.prisma'], load: () => ({}) };
    const connection = { pool: new Serializer() };
    const raw = validRaw({ target, contract: { source }, db: { connection } });

    const result = validateOrmSection(raw, provenanceFor(raw));

    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.value.target).toBe(target);
    expect(result.value.family).toBe(raw['family']);
    expect(result.value.adapter).toBe(raw['adapter']);
    expect(result.value.db?.connection).toBe(connection);
    expect((result.value.target as unknown as typeof target).create()).toBe('postgres');
    expect(result.value.contract?.source.load).toBe(source.load);
    expect(result.value.contract?.source.inputs).toEqual(['/project/schema.prisma']);
  });

  it('keeps fields the schema does not name, on descriptors and on the contract source', () => {
    const raw = validRaw({
      family: { ...(validRaw()['family'] as object), manifest: { note: 1 } },
      contract: { source: { format: 'typescript', load: () => ({}), dialect: 'sql' } },
    });

    const result = validateOrmSection(raw, provenanceFor(raw));

    expect(result.ok && result.value).toMatchObject({
      family: { manifest: { note: 1 } },
      contract: { source: { dialect: 'sql' } },
    });
  });

  describe('a generated file module named by a path', () => {
    const source = { format: 'typescript', load: () => ({}) };
    const withModules = (module: string) =>
      validRaw({ contract: { source, typesModule: module }, migrations: { module } });

    it.each([
      './contract-types',
      '../contract-types',
      '/project/contract-types',
      '.',
      '..',
      '.\\contract-types',
      '..\\contract-types',
      '\\project\\contract-types',
      'C:\\project\\contract-types',
      'C:/project/contract-types',
      'file:///project/contract-types.ts',
      'https://example.com/contract-types.js',
      'node:module',
    ])('refuses %s for both modules, saying why and what to name instead', (module) => {
      const raw = withModules(module);
      const result = validateOrmSection(raw, provenanceFor(raw));

      expect(result.ok ? [] : result.diagnostics.map((d) => d.meta?.['field'])).toEqual([
        'contract.typesModule',
        'migrations.module',
      ]);
      expect(result.ok ? '' : (result.diagnostics[0]?.summary ?? '')).toMatch(
        /names the path or URL .*generated files are written into more than one folder.*`#`/,
      );
    });

    it('refuses an empty name for both modules', () => {
      const raw = withModules('');
      const result = validateOrmSection(raw, provenanceFor(raw));

      expect(result.ok ? [] : result.diagnostics.map((d) => d.meta?.['field'])).toEqual([
        'contract.typesModule',
        'migrations.module',
      ]);
      expect(result.ok ? '' : (result.diagnostics[0]?.summary ?? '')).toMatch(
        /Config\.contract\.typesModule is empty.*`#`/,
      );
    });

    it.each(['#contract-types', '@acme/orm-db/contract-types', 'orm-db/migration', 'orm-db'])(
      'accepts %s',
      (module) => {
        expect(fields(withModules(module))).toEqual([]);
      },
    );
  });

  it('never throws on hostile input', () => {
    for (const raw of [
      null,
      7,
      [],
      { family: 1 },
      {
        get family() {
          throw new Error('boom');
        },
      },
    ]) {
      expect(() => validateOrmSection(raw, { files: [FILE], keys: {} })).not.toThrow();
    }
  });
});
