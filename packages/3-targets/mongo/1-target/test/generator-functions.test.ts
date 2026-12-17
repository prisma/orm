import {
  assembleGeneratorFunctions,
  createGeneratorHelpers,
} from '@internal/framework-components/components';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptorMeta } from '../src/core/descriptor-meta';

const registry = assembleGeneratorFunctions([mongoTargetDescriptorMeta]);

const stringField = { codecId: 'mongo/string@1', typeParams: undefined, length: undefined };

function generator(id: string, params?: Record<string, unknown>) {
  return {
    ok: true,
    generator: params === undefined ? { kind: 'generator', id } : { kind: 'generator', id, params },
  };
}

describe('the Mongo generator functions', () => {
  it('resolve now() on DateTime to timestampNow', () => {
    expect(
      registry.resolve(
        { name: 'now', args: {} },
        { codecId: 'mongo/date@1', typeParams: undefined, length: undefined },
      ),
    ).toEqual({ ok: true, generator: { kind: 'generator', id: 'timestampNow' } });
  });

  it.each([
    ['mongo/date-instant@1', 'instantNow'],
    ['mongo/date-instant-string@1', 'instantStringNow'],
    ['mongo/date-string@1', 'dateStringNow'],
    ['mongo/date-temporal@1', 'plainDateNow'],
    ['mongo/time-string@1', 'timeStringNow'],
    ['mongo/time-temporal@1', 'plainTimeNow'],
  ])('resolve now() on %s to %s', (codecId, generatorId) => {
    expect(
      registry.resolve(
        { name: 'now', args: {} },
        { codecId, typeParams: undefined, length: undefined },
      ),
    ).toEqual({ ok: true, generator: { kind: 'generator', id: generatorId } });
  });

  it('bind no now() on a duration', () => {
    expect(registry.functionsFor('mongo/duration-string@1').map((fn) => fn.name)).toEqual([]);
  });

  it('bind only now', () => {
    expect(registry.functionsFor('mongo/date@1').map((fn) => fn.name)).toEqual(['now']);
  });

  it('bind the identifier functions to String', () => {
    expect(registry.functionsFor('mongo/string@1').map((fn) => fn.name)).toEqual([
      'cuid',
      'ksuid',
      'nanoid',
      'ulid',
      'uuid',
    ]);
  });

  it('resolve every identifier function on String', () => {
    const resolve = (name: string, args: Record<string, unknown> = {}) =>
      registry.resolve({ name, args }, stringField);
    expect({
      uuid: resolve('uuid'),
      uuid7: resolve('uuid', { version: 7 }),
      cuid: resolve('cuid', { version: 2 }),
      ulid: resolve('ulid'),
      ksuid: resolve('ksuid'),
      nanoid: resolve('nanoid'),
      nanoid16: resolve('nanoid', { size: 16 }),
    }).toEqual({
      uuid: generator('uuidv4'),
      uuid7: generator('uuidv7'),
      cuid: generator('cuid2'),
      ulid: generator('ulid'),
      ksuid: generator('ksuid'),
      nanoid: generator('nanoid'),
      nanoid16: generator('nanoid', { size: 16 }),
    });
  });

  it('check the argument ranges', () => {
    const resolve = (name: string, args: Record<string, unknown>) =>
      registry.resolve({ name, args }, stringField);
    expect({
      uuid: resolve('uuid', { version: 5 }),
      cuid: resolve('cuid', { version: 1 }),
      nanoid: resolve('nanoid', { size: 256 }),
    }).toEqual({
      uuid: { ok: false, reason: 'refused', message: 'uuid: version must be 4 or 7, got 5' },
      cuid: { ok: false, reason: 'refused', message: 'cuid: version must be 2, got 1' },
      nanoid: {
        ok: false,
        reason: 'refused',
        message: 'nanoid: size must be between 2 and 255, got 256',
      },
    });
  });

  it.each([
    [{ kind: 'generator', id: 'uuidv7' } as const, 'uuid(7)'],
    [{ kind: 'generator', id: 'cuid2' } as const, 'cuid(2)'],
    [{ kind: 'generator', id: 'nanoid', params: { size: 16 } } as const, 'nanoid(16)'],
    [{ kind: 'generator', id: 'ulid' } as const, 'ulid()'],
  ])('print %o back as %s', (stored, text) => {
    const call = registry.callFor(stored, stringField);
    expect({
      text: call?.text,
      readBack: call && registry.resolve(call.call, stringField),
    }).toEqual({ text, readBack: { ok: true, generator: stored } });
  });

  it('give gen a helper per identifier function, taking its positional arguments', () => {
    const gen = createGeneratorHelpers([mongoTargetDescriptorMeta]);
    expect([
      gen.uuid(7),
      gen.cuid(2),
      gen.nanoid(),
      gen.nanoid(16),
      gen.ulid(),
      gen.ksuid(),
    ]).toEqual([
      { name: 'uuid', args: { version: 7 } },
      { name: 'cuid', args: { version: 2 } },
      { name: 'nanoid', args: {} },
      { name: 'nanoid', args: { size: 16 } },
      { name: 'ulid', args: {} },
      { name: 'ksuid', args: {} },
    ]);
  });
});
