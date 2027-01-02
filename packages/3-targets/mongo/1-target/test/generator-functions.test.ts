import { assembleGeneratorFunctions } from '@internal/framework-components/components';
import { describe, expect, it } from 'vitest';
import { mongoTargetDescriptorMeta } from '../src/core/descriptor-meta';

const registry = assembleGeneratorFunctions([mongoTargetDescriptorMeta]);
const textField = { codecId: 'mongo/string@1', typeParams: undefined, length: undefined };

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

  it('bind only now to a date', () => {
    expect(registry.functionsFor('mongo/date@1').map((fn) => fn.name)).toEqual(['now']);
  });

  it('bind the identifier functions to text, only uuid to Uuid, and none to an ObjectId', () => {
    expect({
      text: registry.functionsFor('mongo/string@1').map((fn) => fn.name),
      uuid: registry.functionsFor('mongo/uuid@1').map((fn) => fn.name),
      objectId: registry.functionsFor('mongo/objectId@1').map((fn) => fn.name),
    }).toEqual({
      text: ['cuid', 'ksuid', 'nanoid', 'ulid', 'uuid'],
      uuid: ['uuid'],
      objectId: [],
    });
  });

  it.each([
    ['uuid', {}, { id: 'uuidv4' }, 'uuid()'],
    ['uuid', { version: 4 }, { id: 'uuidv4' }, 'uuid()'],
    ['uuid', { version: 7 }, { id: 'uuidv7' }, 'uuid(7)'],
    ['cuid', { version: 2 }, { id: 'cuid2' }, 'cuid(2)'],
    ['ulid', {}, { id: 'ulid' }, 'ulid()'],
    ['ksuid', {}, { id: 'ksuid' }, 'ksuid()'],
    ['nanoid', {}, { id: 'nanoid' }, 'nanoid()'],
    ['nanoid', { size: 8 }, { id: 'nanoid', params: { size: 8 } }, 'nanoid(8)'],
  ])('resolve %s(%o) on text, and print it back', (name, args, generator, text) => {
    const written = { kind: 'generator', ...generator } as const;
    expect({
      resolved: registry.resolve({ name, args }, textField),
      printed: registry.callFor(written, textField)?.text,
    }).toEqual({ resolved: { ok: true, generator: written }, printed: text });
  });

  it.each([
    ['uuid', { version: 5 }, 'uuid: version must be 4 or 7, got 5'],
    ['uuid', { version: null }, 'uuid: version must be 4 or 7, got null'],
    ['cuid', { version: 1 }, 'cuid: version must be 2, got 1'],
    ['cuid', {}, 'cuid: version must be 2, got undefined'],
    ['nanoid', { size: 1 }, 'nanoid: size must be between 2 and 255, got 1'],
    ['nanoid', { size: 256 }, 'nanoid: size must be between 2 and 255, got 256'],
    ['nanoid', { size: 2.5 }, 'nanoid: size must be a whole number between 2 and 255, got 2.5'],
  ])('refuse %s(%o)', (name, args, message) => {
    expect(registry.resolve({ name, args }, textField)).toEqual({
      ok: false,
      reason: 'refused',
      message,
    });
  });
});
