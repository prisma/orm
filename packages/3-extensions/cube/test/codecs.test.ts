import { enumRefusalOf } from '@internal/framework-components/codec';
import { pgText } from '@internal/target-postgres/data-types';
import { describe, expect, it } from 'vitest';
import { cubeDescriptor } from '../src/core/codecs';
import { cubeCube } from '../src/core/data-types';
import cubeControl from '../src/exports/control';
import cubePack from '../src/exports/pack';
import cubeRuntime from '../src/exports/runtime';
import { fromContractJson, toContractJson } from './contract-json';

const ctx = {};

describe('pg/cube@1', () => {
  const codec = cubeDescriptor.factory()({ name: 'position' });

  it('represents cube/cube, compared and ordered, written as a JSON string', () => {
    expect({
      codecId: cubeDescriptor.codecId,
      dataType: cubeDescriptor.dataType,
      traits: cubeDescriptor.traits,
      jsonType: cubeDescriptor.jsonType,
    }).toEqual({
      codecId: 'pg/cube@1',
      dataType: 'cube/cube',
      traits: ['equality', 'order'],
      jsonType: 'string',
    });
  });

  it('sends a point and a box as text and reads them back', async () => {
    const box = { from: [1, 2], to: [3, 4] };
    expect({
      point: await codec.fromWire(await codec.toWire([1.5, -2], ctx), ctx),
      box: await codec.fromWire(await codec.toWire(box, ctx), ctx),
    }).toStrictEqual({ point: [1.5, -2], box });
  });

  it('stores a value in the contract as the text PostgreSQL prints', () => {
    const stored = toContractJson(codec, { from: [1], to: [2] });
    expect(stored).toBe('(1),(2)');
    expect(fromContractJson(codec, stored)).toEqual({ from: [1], to: [2] });
  });

  it('cannot back an enum, since a value reads back as a new object', () => {
    expect(enumRefusalOf(cubeDescriptor)).toContain('text enum');
  });
});

describe('the cube data type', () => {
  it('is written and reported as cube', () => {
    expect(cubeCube.sql.texts).toEqual([{ text: 'cube', written: true, catalog: true }]);
  });

  it('takes text and gives it the spelling PostgreSQL prints', () => {
    expect(Object.keys(cubeCube.casts)).toEqual([pgText.id]);
    expect(cubeCube.valueFrom('(1,2),(3,4)', {}).value).toBe('(1, 2),(3, 4)');
  });

  it('refuses a stored value in another spelling, or that is not a cube', () => {
    expect(() => cubeCube.fromContract('(1,2)', {})).toThrow();
    expect(() => cubeCube.fromContract('a', {})).toThrow();
    expect(() => cubeCube.fromContract(1, {})).toThrow();
  });
});

describe('the cube pack', () => {
  it('offers cube.Cube, inferred, producing pg/cube@1', () => {
    expect(cubePack.authoring.type.cube.Cube).toMatchObject({
      kind: 'typeConstructor',
      inferred: true,
      output: { codecId: 'pg/cube@1' },
    });
  });

  it('registers its data type and codec on both planes, and carries no contract space', () => {
    expect({
      dataTypes: cubePack.dataTypes.map((type) => type.id),
      runtimeCodecs: cubeRuntime.codecs().map((descriptor) => descriptor.codecId),
      codecTypesImport: cubePack.types.codecTypes.import.package,
      contractSpace: cubeControl.contractSpace,
    }).toEqual({
      dataTypes: ['cube/cube'],
      runtimeCodecs: ['pg/cube@1'],
      codecTypesImport: '@internal/extension-cube/codec-types',
      contractSpace: undefined,
    });
  });
});
