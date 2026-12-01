import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  createOperationRegistry,
  type OperationCodec,
  type OperationDescriptor,
  type OperationEntry,
} from '../src/index';

const noopImpl = () => undefined;
const otherImpl = () => undefined;

const descriptor = (overrides?: Partial<OperationEntry>): OperationDescriptor => ({
  self: { codecId: 'pg/vector@1' },
  impl: noopImpl,
  ...overrides,
});

const codecs: readonly OperationCodec[] = [
  { codecId: 'pg/text@1', traits: ['equality', 'textual'] },
  { codecId: 'pg/float8@1', traits: ['equality', 'numeric'] },
  { codecId: 'pg/vector@1', traits: [] },
  { codecId: 'acme/ltext@1', traits: ['equality', 'textual'] },
];

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('OperationRegistry', () => {
  it('settles an empty registry', () => {
    const settled = createOperationRegistry().settle(codecs);
    expect({ byCodecId: [...settled.byCodecId], byName: [...settled.byName] }).toEqual({
      byCodecId: [],
      byName: [],
    });
  });

  it('keys an operation by its name and the codec it applies to', () => {
    const registry = createOperationRegistry();
    registry.register('cosineDistance', descriptor(), 'pgvector');

    const settled = registry.settle(codecs);
    expect(settled.byCodecId.get('pg/vector@1')?.get('cosineDistance')).toEqual(descriptor());
    expect(settled.byName.get('cosineDistance')).toEqual([descriptor()]);
  });

  it('resolves an operation attached by traits to every codec that carries them', () => {
    const registry = createOperationRegistry();
    const ilike = descriptor({ self: { traits: ['textual'] } });
    registry.register('ilike', ilike, 'postgres');

    const settled = registry.settle(codecs);
    expect(
      [...settled.byCodecId].map(([codecId, operations]) => [codecId, [...operations.keys()]]),
    ).toEqual([
      ['pg/text@1', ['ilike']],
      ['acme/ltext@1', ['ilike']],
    ]);
  });

  it('keeps an exact codec claim for a codec outside the settled set', () => {
    const registry = createOperationRegistry();
    registry.register('area', descriptor({ self: { codecId: 'pg/geometry@1' } }), 'postgis');

    expect([...registry.settle(codecs).byCodecId.keys()]).toEqual(['pg/geometry@1']);
  });

  it('keeps one name on two codecs from two packages', () => {
    const registry = createOperationRegistry();
    const forFloat = descriptor({ self: { codecId: 'pg/float8@1' }, impl: noopImpl });
    const forVector = descriptor({ self: { codecId: 'pg/vector@1' }, impl: otherImpl });
    registry.register('distance', forFloat, 'postgres');
    registry.register('distance', forVector, 'pgvector');

    const settled = registry.settle(codecs);
    expect({
      float: settled.byCodecId.get('pg/float8@1')?.get('distance'),
      vector: settled.byCodecId.get('pg/vector@1')?.get('distance'),
      byName: settled.byName.get('distance'),
    }).toEqual({ float: forFloat, vector: forVector, byName: [forFloat, forVector] });
  });

  it('keeps two trait claims whose traits no settled codec carries together', () => {
    const registry = createOperationRegistry();
    registry.register('similar', descriptor({ self: { traits: ['textual'] } }), 'postgres');
    registry.register('similar', descriptor({ self: { traits: ['numeric'] } }), 'acme');

    const settled = registry.settle(codecs);
    expect(settled.byName.get('similar')).toHaveLength(2);
  });

  describe('refuses', () => {
    function refusal(register: (registry: ReturnType<typeof createOperationRegistry>) => void) {
      const registry = createOperationRegistry();
      register(registry);
      const thrown = thrownBy(() => registry.settle(codecs));
      expect(isStructuredError(thrown)).toBe(true);
      return thrown;
    }

    it('two packages with one name for one codec', () => {
      expect(
        refusal((registry) => {
          registry.register('distance', descriptor(), 'pgvector');
          registry.register('distance', descriptor(), 'acme');
        }),
      ).toMatchObject({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'Packages "pgvector" and "acme" both provide the query operation "distance" for codec "pg/vector@1". A codec can have only one operation with a name. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.',
        meta: { operation: 'distance', codecId: 'pg/vector@1', packages: ['pgvector', 'acme'] },
      });
    });

    it('a trait claim from one package and an exact claim from another on a codec with the trait', () => {
      expect(
        refusal((registry) => {
          registry.register('ilike', descriptor({ self: { traits: ['textual'] } }), 'postgres');
          registry.register('ilike', descriptor({ self: { codecId: 'acme/ltext@1' } }), 'acme');
        }),
      ).toMatchObject({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: { operation: 'ilike', codecId: 'acme/ltext@1', packages: ['postgres', 'acme'] },
      });
    });

    it('two trait claims from two packages on a codec that carries both', () => {
      expect(
        refusal((registry) => {
          registry.register('ilike', descriptor({ self: { traits: ['textual'] } }), 'postgres');
          registry.register('ilike', descriptor({ self: { traits: ['equality'] } }), 'acme');
        }),
      ).toMatchObject({
        meta: { operation: 'ilike', codecId: 'pg/text@1', packages: ['postgres', 'acme'] },
      });
    });

    it('two operations for list fields with one name', () => {
      expect(
        refusal((registry) => {
          registry.register('contains', descriptor({ self: { many: true } }), 'postgres');
          registry.register('contains', descriptor({ self: { many: true } }), 'acme');
        }),
      ).toMatchObject({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'Packages "postgres" and "acme" both provide the query operation "contains" for list fields. List fields can have only one operation with a name. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.',
        meta: { operation: 'contains', packages: ['postgres', 'acme'] },
      });
    });

    it('an operation without self beside another with its name', () => {
      expect(
        refusal((registry) => {
          registry.register('toTsquery', descriptor({ self: { traits: ['textual'] } }), 'acme');
          registry.register('toTsquery', { impl: noopImpl }, 'postgres');
        }),
      ).toMatchObject({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'Packages "acme" and "postgres" both provide the query operation "toTsquery". The one from "postgres" applies to no field, so it is called only as fns.toTsquery and must have a name of its own. Compose only one of these packages, or rename the operation in one of them; an extension avoids this by giving its operations a prefix of its own.',
        meta: { operation: 'toTsquery', packages: ['acme', 'postgres'] },
      });
    });
  });

  it('refuses one package registering one name twice', () => {
    const registry = createOperationRegistry();
    registry.register('cosineDistance', descriptor(), 'pgvector');

    const thrown = thrownBy(() =>
      registry.register('cosineDistance', descriptor({ self: { codecId: 'x@1' } }), 'pgvector'),
    );
    expect(isStructuredError(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
      message: 'Package "pgvector" provides the query operation "cosineDistance" twice.',
      meta: { operation: 'cosineDistance', packages: ['pgvector'] },
    });
  });

  it('throws when self names no target', () => {
    const registry = createOperationRegistry();

    expect(() =>
      registry.register(
        'bad',
        {
          // @ts-expect-error — SelfSpec requires codecId, traits, or many
          self: {},
          impl: noopImpl,
        },
        'acme',
      ),
    ).toThrow('Operation "bad" self has none of codecId, traits, or many');
  });

  it('throws when self has an empty traits array', () => {
    const registry = createOperationRegistry();

    expect(() =>
      registry.register('bad', { self: { traits: [] }, impl: noopImpl }, 'acme'),
    ).toThrow('Operation "bad" self has none of codecId, traits, or many');
  });

  it('throws when self has both codecId and traits', () => {
    const registry = createOperationRegistry();

    expect(() =>
      registry.register(
        'bad',
        {
          // @ts-expect-error — SelfSpec disallows both codecId and traits
          self: { codecId: 'pg/text@1', traits: ['textual'] },
          impl: noopImpl,
        },
        'acme',
      ),
    ).toThrow('Operation "bad" self has both codecId and traits');
  });

  it('keeps an operation for list fields and one without self out of every codec', () => {
    const registry = createOperationRegistry();
    registry.register('fine', descriptor({ self: { many: true } }), 'postgres');
    registry.register('builtin', { impl: noopImpl }, 'postgres');

    const settled = registry.settle(codecs);
    expect({ codecs: [...settled.byCodecId], names: [...settled.byName.keys()] }).toEqual({
      codecs: [],
      names: ['fine', 'builtin'],
    });
  });

  it('accepts a family self spec that refines the list variant', () => {
    interface ListEntry extends OperationEntry {
      readonly self?: { readonly many: true; readonly elementTraits?: readonly string[] };
    }

    const registry = createOperationRegistry<ListEntry>();

    expect(() =>
      registry.register(
        'fine',
        { self: { many: true, elementTraits: ['textual'] }, impl: noopImpl },
        'postgres',
      ),
    ).not.toThrow();
  });

  it('works with custom entry types', () => {
    interface CustomEntry extends OperationEntry {
      readonly extra: string;
    }

    const registry = createOperationRegistry<CustomEntry>();
    registry.register(
      'custom',
      { self: { codecId: 'core/int4' }, impl: noopImpl, extra: 'metadata' },
      'core',
    );

    expect(registry.settle([]).byName.get('custom')?.[0]?.extra).toBe('metadata');
  });
});
