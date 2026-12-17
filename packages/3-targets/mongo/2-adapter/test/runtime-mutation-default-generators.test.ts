import { describe, expect, it } from 'vitest';
import mongoRuntimeAdapterDescriptor from '../src/exports/runtime';

const generators = () => mongoRuntimeAdapterDescriptor.mutationDefaultGenerators?.() ?? [];

describe('the generators the Mongo runtime adapter registers', () => {
  it('are the identifier generators, one value per field, then timestampNow and a now generator for each date and time codec, one value per operation', () => {
    expect(generators().map(({ id, stability }) => [id, stability])).toEqual([
      ['ulid', 'field'],
      ['nanoid', 'field'],
      ['uuidv7', 'field'],
      ['uuidv4', 'field'],
      ['cuid2', 'field'],
      ['ksuid', 'field'],
      ['timestampNow', 'query'],
      ['instantNow', 'query'],
      ['plainDateNow', 'query'],
      ['plainTimeNow', 'query'],
      ['instantStringNow', 'query'],
      ['dateStringNow', 'query'],
      ['timeStringNow', 'query'],
    ]);
  });

  it('generate the values their codecs write, the ones that need no Temporal among them', () => {
    const generated = Object.fromEntries(
      ['timestampNow', 'dateStringNow', 'timeStringNow'].map((id) => [
        id,
        generators()
          .find((generator) => generator.id === id)
          ?.generate(),
      ]),
    );
    expect({
      timestampNow: generated['timestampNow'] instanceof Date,
      dateStringNow: generated['dateStringNow'],
      timeStringNow: generated['timeStringNow'],
    }).toEqual({
      timestampNow: true,
      dateStringNow: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      timeStringNow: expect.stringMatching(/^\d{2}:\d{2}:\d{2}\.\d{3}$/),
    });
  });

  it('generate identifiers, passing the contract params', () => {
    const generate = (id: string, params?: Record<string, unknown>) =>
      generators()
        .find((generator) => generator.id === id)
        ?.generate(params);
    expect({
      uuidv4: generate('uuidv4'),
      nanoid: generate('nanoid', { size: 10 }),
    }).toEqual({
      uuidv4: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      nanoid: expect.stringMatching(/^[\w-]{10}$/),
    });
  });
});
