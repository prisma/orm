import { ContractValidationError } from '@internal/contract/contract-validation-error';
import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { type IndexColumn, parseNaming } from '@internal/sql-schema-ir/naming';
import { createContract } from '@repo/test-utils';
import { fromAnotherArktypeCopy } from '@repo/test-utils/another-arktype-copy';
import { type Type, type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { col, index, table } from '../src/factories';
import { validateIndexTypes } from '../src/index-type-validation';
import { createIndexTypeRegistry } from '../src/index-types';
import { Index, type SqlStorage } from '../src/types';

interface OptionsCase {
  readonly name: string;
  readonly validator: Type<unknown>;
  readonly valid: Record<string, unknown>;
  readonly invalid: Record<string, unknown>;
}

const keyColumnOptions = type({ '+': 'reject', key_column: 'string' });

const plain: OptionsCase = {
  name: 'a plain object schema',
  validator: keyColumnOptions,
  valid: { key_column: 'id' },
  invalid: { wrong_key: 'id' },
};

/** Validators whose refusal comes after a morph, which only calling the validator runs. */
const afterMorph: readonly OptionsCase[] = [
  {
    name: 'a schema that parses and then constrains with .to',
    validator: type({ '+': 'reject', fill: type('string.numeric.parse').to('number.integer') }),
    valid: { fill: '70' },
    invalid: { fill: '1.5' },
  },
  {
    name: 'a schema that parses and then constrains with .pipe',
    validator: type({
      '+': 'reject',
      fill: type('string.numeric.parse').pipe(type('number <= 100')),
    }),
    valid: { fill: '70' },
    invalid: { fill: '150' },
  },
  {
    name: 'a morph that refuses with ctx.error',
    validator: type({
      '+': 'reject',
      key_column: type('string').pipe((name, ctx) =>
        name.includes(' ') ? ctx.error('a column name without spaces') : name,
      ),
    }),
    valid: { key_column: 'id' },
    invalid: { key_column: 'a b' },
  },
];

function contractWithIndex(options: Record<string, unknown>) {
  return createContract<SqlStorage>({
    storage: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: {
          id: UNBOUND_NAMESPACE_ID,
          kind: 'test-sql-namespace',
          entries: {
            table: {
              doc: table(
                { id: col('pg/int4', 'pg/int4@1'), body: col('pg/text', 'pg/text@1') },
                {
                  pk: { columns: ['id'] },
                  indexes: [index('doc_body_idx', ['body'], { type: 'fixture_am', options })],
                },
              ),
            },
          },
        },
      },
    },
  });
}

function registryWith(options: Type<unknown>, columnTraits?: readonly string[]) {
  const registry = createIndexTypeRegistry();
  registry.register({ type: 'fixture_am', options, ...(columnTraits ? { columnTraits } : {}) });
  return registry;
}

const copies = [
  ['this copy of arktype', (validator: Type<unknown>) => validator],
  ['another copy of arktype', fromAnotherArktypeCopy],
] as const;

describe('validateIndexTypes', () => {
  describe.each(copies)('with options validated by %s', (_copy, fromCopy) => {
    describe.each([plain, ...afterMorph])('$name', ({ validator, valid, invalid }) => {
      it('accepts valid options', () => {
        expect(() =>
          validateIndexTypes(contractWithIndex(valid), registryWith(fromCopy(validator)), () => []),
        ).not.toThrow();
      });

      it('refuses invalid options with the message calling the validator gives', () => {
        expect(() =>
          validateIndexTypes(
            contractWithIndex(invalid),
            registryWith(fromCopy(validator)),
            () => [],
          ),
        ).toThrow(
          new ContractValidationError(
            `Namespace "${UNBOUND_NAMESPACE_ID}" table "doc" index "doc_body_idx" has invalid options for type "fixture_am": ${summaryOf(validator, invalid)}`,
            'storage',
          ),
        );
      });
    });
  });

  it('refuses an index whose type is not registered', () => {
    expect(() =>
      validateIndexTypes(contractWithIndex({}), createIndexTypeRegistry(), () => []),
    ).toThrow(
      new ContractValidationError(
        `Namespace "${UNBOUND_NAMESPACE_ID}" table "doc" index "doc_body_idx" uses unregistered index type "fixture_am"`,
        'storage',
      ),
    );
  });

  describe('with an index type that requires column traits', () => {
    const registry = registryWith(keyColumnOptions, ['textual']);
    const valid = contractWithIndex({ key_column: 'id' });

    it('accepts a column whose codec carries them', () => {
      expect(() => validateIndexTypes(valid, registry, () => ['textual'])).not.toThrow();
    });

    it('refuses a column whose codec lacks one, naming the column and the trait', () => {
      expect(() => validateIndexTypes(valid, registry, () => [])).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.INDEX_INVALID',
          message:
            'Index "doc_body_idx" of type "fixture_am" covers the column "body", stored as `pg/text@1`, which lacks the trait "textual" the type requires.',
          meta: {
            indexType: 'fixture_am',
            index: 'doc_body_idx',
            column: 'body',
            codecId: 'pg/text@1',
            missingTraits: ['textual'],
          },
        }),
      );
    });
  });

  describe('with ordered index columns', () => {
    function contractWithOrderedIndex(columns: readonly IndexColumn[], indexType?: string) {
      return createContract<SqlStorage>({
        storage: {
          namespaces: {
            [UNBOUND_NAMESPACE_ID]: {
              id: UNBOUND_NAMESPACE_ID,
              kind: 'test-sql-namespace',
              entries: {
                table: {
                  doc: table(
                    { id: col('pg/int4', 'pg/int4@1'), body: col('pg/text', 'pg/text@1') },
                    {
                      pk: { columns: ['id'] },
                      indexes: [
                        new Index({
                          naming: parseNaming('doc_body_idx', undefined),
                          columns,
                          where: undefined,
                          unique: false,
                          type: indexType,
                          options: undefined,
                        }),
                      ],
                    },
                  ),
                },
              },
            },
          },
        },
      });
    }

    const registry = createIndexTypeRegistry();
    registry.register({ type: 'sorted_am', options: type('object'), ordered: true });
    registry.register({ type: 'unsorted_am', options: type('object') });
    registry.register({ type: 'rendered', options: type('object'), accessMethod: 'unsorted_am' });

    it('accepts ordering on an index of an ordered type', () => {
      expect(() =>
        validateIndexTypes(
          contractWithOrderedIndex(
            ['id', { name: 'body', direction: 'desc', nulls: 'last' }],
            'sorted_am',
          ),
          registry,
          () => [],
        ),
      ).not.toThrow();
    });

    it('accepts ordering on an index without a type', () => {
      expect(() =>
        validateIndexTypes(
          contractWithOrderedIndex([{ name: 'body', direction: 'desc' }]),
          registry,
          () => [],
        ),
      ).not.toThrow();
    });

    it('accepts an operator class on an index of an unordered type', () => {
      expect(() =>
        validateIndexTypes(
          contractWithOrderedIndex([{ name: 'body', opclass: 'x_ops' }], 'unsorted_am'),
          registry,
          () => [],
        ),
      ).not.toThrow();
    });

    it('accepts plain columns on an index of an unordered type', () => {
      expect(() =>
        validateIndexTypes(
          contractWithOrderedIndex(['id', 'body'], 'unsorted_am'),
          registry,
          () => [],
        ),
      ).not.toThrow();
    });

    it.each([
      ['a direction', { name: 'body', direction: 'desc' }],
      ['a nulls placement', { name: 'body', nulls: 'first' }],
    ] as const)(
      'refuses a column with %s on an index of an unordered type, naming the index, the type and the column',
      (_label, column) => {
        expect(() =>
          validateIndexTypes(
            contractWithOrderedIndex(['id', column], 'unsorted_am'),
            registry,
            () => [],
          ),
        ).toThrow(
          expect.objectContaining({
            code: 'CONTRACT.INDEX_INVALID',
            message:
              'Index "doc_body_idx" of type "unsorted_am" orders the column "body", but an index of this type has no column order.',
            why: 'An index of type "unsorted_am" is created with the access method "unsorted_am", which has no column order, so the database would refuse the index.',
            fix: 'Remove the ordering from the column "body", use an ordered index type such as "btree", or leave out `type`.',
            meta: { indexType: 'unsorted_am', index: 'doc_body_idx', column: 'body' },
          }),
        );
      },
    );

    it('names the access method of a type the target converts', () => {
      expect(() =>
        validateIndexTypes(
          contractWithOrderedIndex([{ name: 'body', direction: 'asc' }], 'rendered'),
          registry,
          () => [],
        ),
      ).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.INDEX_INVALID',
          why: 'An index of type "rendered" is created with the access method "unsorted_am", which has no column order, so the database would refuse the index.',
        }),
      );
    });
  });

  it.each(afterMorph)(
    'allows accepts the invalid options that calling refuses, for $name',
    ({ validator, invalid }) => {
      expect(validator.allows(invalid)).toBe(true);
    },
  );

  it('stands in for another copy whose errors are not this copy’s class, whether called or asked through Standard Schema', () => {
    const otherCopy = fromAnotherArktypeCopy(keyColumnOptions);
    expect({
      called: otherCopy({}) instanceof type.errors,
      standard: otherCopy['~standard'].validate({}) instanceof type.errors,
    }).toEqual({ called: false, standard: false });
  });
});

function summaryOf(validator: Type<unknown>, data: unknown): string {
  const result = validator(data);
  if (!(result instanceof type.errors)) throw new Error('expected the options to be invalid');
  return result.summary;
}
