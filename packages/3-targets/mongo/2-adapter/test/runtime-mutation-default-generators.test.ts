import { describe, expect, it } from 'vitest';
import mongoRuntimeAdapterDescriptor from '../src/exports/runtime';

const generators = () => mongoRuntimeAdapterDescriptor.mutationDefaultGenerators?.() ?? [];

describe('the generators the Mongo runtime adapter registers', () => {
  it('are the now generators, one value per operation, and the identifier generators, one value per field', () => {
    expect(generators().map(({ id, stability }) => [id, stability])).toEqual([
      ['timestampNow', 'query'],
      ['instantNow', 'query'],
      ['plainDateNow', 'query'],
      ['plainTimeNow', 'query'],
      ['instantStringNow', 'query'],
      ['dateStringNow', 'query'],
      ['timeStringNow', 'query'],
      ['ulid', 'field'],
      ['nanoid', 'field'],
      ['uuidv7', 'field'],
      ['uuidv4', 'field'],
      ['cuid2', 'field'],
      ['ksuid', 'field'],
    ]);
  });

  it('generate identifiers, with the params the contract holds', () => {
    const generate = (id: string, params?: Record<string, unknown>) =>
      generators()
        .find((generator) => generator.id === id)
        ?.generate(params);
    expect({
      uuidv4: generate('uuidv4'),
      uuidv7: generate('uuidv7'),
      cuid2: generate('cuid2'),
      ulid: generate('ulid'),
      ksuid: generate('ksuid'),
      nanoid: generate('nanoid'),
      nanoid8: generate('nanoid', { size: 8 }),
    }).toEqual({
      uuidv4: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      uuidv7: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      ),
      cuid2: expect.stringMatching(/^[a-z][0-9a-z]{23}$/),
      ulid: expect.stringMatching(/^[0-9A-Z]{26}$/),
      ksuid: expect.stringMatching(/^[0-9A-Za-z]{27}$/),
      nanoid: expect.stringMatching(/^[\w-]{21}$/),
      nanoid8: expect.stringMatching(/^[\w-]{8}$/),
    });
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
});
