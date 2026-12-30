import { enumRefusalOf } from '@internal/framework-components/codec';
import { pgText } from '@internal/target-postgres/data-types';
import { describe, expect, it } from 'vitest';
import { lqueryDescriptor, ltreeDescriptor, ltxtqueryDescriptor } from '../src/core/codecs';
import { ltreeLquery, ltreeLtree, ltreeLtxtquery } from '../src/core/data-types';
import ltreePack from '../src/exports/pack';
import ltreeRuntime from '../src/exports/runtime';
import { fromContractJson, toContractJson } from './contract-json';

const ctx = {};

describe('pg/ltree@1', () => {
  const codec = ltreeDescriptor.factory()({ name: 'path' });

  it('represents ltree/ltree, compared and ordered, written as a JSON string', () => {
    expect({
      codecId: ltreeDescriptor.codecId,
      dataType: ltreeDescriptor.dataType,
      traits: ltreeDescriptor.traits,
      jsonType: ltreeDescriptor.jsonType,
    }).toEqual({
      codecId: 'pg/ltree@1',
      dataType: 'ltree/ltree',
      traits: ['equality', 'order'],
      jsonType: 'string',
    });
  });

  it('sends and reads the path unchanged', async () => {
    expect(await codec.toWire('Top.Science.Astronomy', ctx)).toBe('Top.Science.Astronomy');
    expect(await codec.fromWire('Top.Science.Astronomy', ctx)).toBe('Top.Science.Astronomy');
  });

  it('stores a value in the contract as its text', () => {
    const stored = toContractJson(codec, 'Top.Science');
    expect(stored).toBe('Top.Science');
    expect(fromContractJson(codec, stored)).toBe('Top.Science');
  });

  it('can back an enum, since a path reads back as written', () => {
    expect(enumRefusalOf(ltreeDescriptor)).toBeUndefined();
  });

  it('renders a literal as a TypeScript string', () => {
    expect(ltreeDescriptor.renderValueLiteral('Top.Science')).toBe('"Top.Science"');
  });
});

describe('pg/lquery@1 and pg/ltxtquery@1', () => {
  it('represent the pattern types, with no traits, written as JSON strings', () => {
    expect(
      [lqueryDescriptor, ltxtqueryDescriptor].map((descriptor) => ({
        codecId: descriptor.codecId,
        dataType: descriptor.dataType,
        traits: descriptor.traits,
        jsonType: descriptor.jsonType,
      })),
    ).toEqual([
      { codecId: 'pg/lquery@1', dataType: 'ltree/lquery', traits: [], jsonType: 'string' },
      { codecId: 'pg/ltxtquery@1', dataType: 'ltree/ltxtquery', traits: [], jsonType: 'string' },
    ]);
  });

  it('send and read the pattern unchanged', async () => {
    const lquery = lqueryDescriptor.factory()({ name: 'pattern' });
    const ltxtquery = ltxtqueryDescriptor.factory()({ name: 'query' });
    expect({
      lquery: [
        await lquery.toWire('*.Astronomy.*', ctx),
        await lquery.fromWire('*.Astronomy.*', ctx),
      ],
      ltxtquery: [
        await ltxtquery.toWire('Astronomy & !Cosmology', ctx),
        await ltxtquery.fromWire('Astronomy & !Cosmology', ctx),
      ],
      stored: fromContractJson(lquery, toContractJson(lquery, 'Top.*')),
    }).toEqual({
      lquery: ['*.Astronomy.*', '*.Astronomy.*'],
      ltxtquery: ['Astronomy & !Cosmology', 'Astronomy & !Cosmology'],
      stored: 'Top.*',
    });
  });

  it('refuse an enum, having no equality', () => {
    expect(enumRefusalOf(lqueryDescriptor)).toBeDefined();
    expect(enumRefusalOf(ltxtqueryDescriptor)).toBeDefined();
  });
});

describe('the ltree data types', () => {
  it('are written and reported as ltree, lquery and ltxtquery', () => {
    expect([ltreeLtree, ltreeLquery, ltreeLtxtquery].map((type) => type.sql.texts)).toEqual([
      [{ text: 'ltree', written: true, catalog: true }],
      [{ text: 'lquery', written: true, catalog: true }],
      [{ text: 'ltxtquery', written: true, catalog: true }],
    ]);
  });

  it('ltree takes text unchanged and nothing else', () => {
    expect(Object.keys(ltreeLtree.casts)).toEqual([pgText.id]);
    expect(ltreeLtree.casts[pgText.id]?.('Top')).toBe('Top');
  });

  it('refuse a stored value that is not a string', () => {
    expect(() => ltreeLtree.fromContract(1, {})).toThrow();
    expect(() => ltreeLquery.fromContract(1, {})).toThrow();
    expect(() => ltreeLtxtquery.fromContract(1, {})).toThrow();
  });
});

describe('the ltree pack', () => {
  it('offers ltree.Ltree, inferred, producing pg/ltree@1', () => {
    expect(ltreePack.authoring.type.ltree.Ltree).toMatchObject({
      kind: 'typeConstructor',
      inferred: true,
      output: { codecId: 'pg/ltree@1' },
    });
  });

  it('registers its data types and codecs on both planes, and its types for contract.d.ts', () => {
    expect({
      dataTypes: ltreePack.dataTypes.map((type) => type.id),
      runtimeCodecs: ltreeRuntime.codecs().map((descriptor) => descriptor.codecId),
      codecTypesImport: ltreePack.types.codecTypes.import,
      queryOperationTypesImport: ltreePack.types.queryOperationTypes.import,
    }).toEqual({
      dataTypes: ['ltree/ltree', 'ltree/lquery', 'ltree/ltxtquery'],
      runtimeCodecs: ['pg/ltree@1', 'pg/lquery@1', 'pg/ltxtquery@1'],
      codecTypesImport: {
        package: '@internal/extension-ltree/codec-types',
        named: 'CodecTypes',
        alias: 'LtreeTypes',
      },
      queryOperationTypesImport: {
        package: '@internal/extension-ltree/operation-types',
        named: 'QueryOperationTypes',
        alias: 'LtreeQueryOperationTypes',
      },
    });
  });
});
