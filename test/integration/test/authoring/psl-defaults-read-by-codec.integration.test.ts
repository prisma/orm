import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { float4Column, int4Column } from '@internal/adapter-postgres/column-types';
import type { Contract } from '@internal/contract/types';
import {
  postgres18,
  postgresDriver,
  postgresRequiredCapabilities,
} from '@internal/postgres/config';
import { defineContract, field, model } from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import { PG_INT_CODEC_ID, PG_TEXT_CODEC_ID } from '@internal/target-postgres/codec-ids';
import postgresPackRef from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { composePostgresStack, sourceContext } from '../psl-print/print-and-read-back';
import { authorSqlContractFromPsl, findStorageColumn } from '../scalar-lists/psl-list-authoring';

const stack = composePostgresStack();

/** A schema loaded the way `defineConfig` loads it, enum inference included. */
async function load(schema: string) {
  const path = join(mkdtempSync(join(tmpdir(), 'psl-codec-reads-')), 'schema.prisma');
  writeFileSync(path, `// use prisma-8\n\n${schema}`, 'utf-8');
  return prismaContract(path, {
    requiredCapabilities: postgresRequiredCapabilities([...postgres18, ...postgresDriver]),
    target: postgresPackRef,
    createNamespace: postgresCreateNamespace,
    enumInferenceCodecs: { text: PG_TEXT_CODEC_ID, int: PG_INT_CODEC_ID },
  }).source.load(sourceContext(stack, [path]));
}

async function diagnosticsOf(schema: string) {
  const result = await load(schema);
  return result.ok
    ? []
    : result.failure.diagnostics.map(({ code, message }) => ({ code, message }));
}

/** The values an enum typed by `codecId` stores for `members`, or the diagnostics that refuse it. */
async function storedEnumValues(codecId: string, members: readonly string[]) {
  const result = await load(`
enum Priority {
  @@type("${codecId}")
${members.map((line) => `  ${line}`).join('\n')}
}

model Task {
  id       Int      @id
  priority Priority
}
`);
  if (!result.ok) {
    return {
      diagnostics: result.failure.diagnostics.map(({ code, message }) => ({ code, message })),
    };
  }
  const { storage } = result.value as Contract<SqlStorage>;
  return {
    values: Object.values(storage.namespaces).flatMap(
      (namespace) => namespace.entries.valueSet?.['Priority']?.values ?? [],
    ),
  };
}

describe('PSL defaults read by the Postgres codecs', () => {
  it('a Uuid default in any form PostgreSQL reads is stored in the form PostgreSQL writes', async () => {
    const forms = [
      'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11',
      '{a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11}',
      'a0eebc999c0b4ef8bb6d6bb9bd380a11',
      'a0ee-bc99-9c0b-4ef8-bb6d-6bb9-bd38-0a11',
    ];
    const authored = await authorSqlContractFromPsl(`
model Token {
  id Int @id
${forms.map((form, index) => `  u${index} Uuid @default("${form}")`).join('\n')}
}
`);

    expect({
      diagnostics: authored.diagnostics,
      defaults: forms.map(
        (_, index) => findStorageColumn(authored.contract!, `u${index}`)?.['default'],
      ),
    }).toEqual({
      diagnostics: [],
      defaults: forms.map(() => ({
        kind: 'literal',
        value: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      })),
    });
  });

  it('a Uuid default PostgreSQL does not read is refused', async () => {
    const authored = await authorSqlContractFromPsl(`
model Token {
  id Int  @id
  u  Uuid @default("nope")
}
`);

    expect(authored.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: 'PSL_INVALID_LITERAL',
        message:
          'Field "Token.u": "nope" is not a UUID: PostgreSQL reads 32 hexadecimal digits, with a hyphen after any group of four and optionally in braces.',
      },
    ]);
  });

  it('an Inet default in any form PostgreSQL reads is stored in the form PostgreSQL writes', async () => {
    const forms = [
      ['10.0.0.1/32', '10.0.0.1'],
      ['::FFFF:10.0.0.1', '::ffff:10.0.0.1'],
      ['2001:0DB8:0:0:0:0:0:1/64', '2001:db8::1/64'],
      ['10.0.0.0/8', '10.0.0.0/8'],
    ] as const;
    const authored = await authorSqlContractFromPsl(`
model Host {
  id Int @id
${forms.map(([form], index) => `  a${index} Inet @default("${form}")`).join('\n')}
}
`);

    expect({
      diagnostics: authored.diagnostics,
      defaults: forms.map(
        (_, index) => findStorageColumn(authored.contract!, `a${index}`)?.['default'],
      ),
    }).toEqual({
      diagnostics: [],
      defaults: forms.map(([, printed]) => ({ kind: 'literal', value: printed })),
    });
  });

  it('an Inet default PostgreSQL does not read is refused', async () => {
    const authored = await authorSqlContractFromPsl(`
model Host {
  id Int  @id
  a  Inet @default("not an address")
}
`);

    expect(authored.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: 'PSL_INVALID_LITERAL',
        message:
          'Field "Host.a": "not an address" is not an IP address: PostgreSQL reads an IPv4 address in decimal octets or an IPv6 address in hexadecimal groups, either optionally followed by / and a prefix length.',
      },
    ]);
  });

  it('a Varchar default longer than its length is refused', async () => {
    const authored = await authorSqlContractFromPsl(`
model Token {
  id Int            @id
  s  Varchar(3) @default("toolong")
}
`);

    expect(authored.diagnostics.map(({ code, message }) => ({ code, message }))).toEqual([
      {
        code: 'PSL_INVALID_DEFAULT_LITERAL',
        message: 'Field "Token.s": pg/varchar JSON value must be a string of at most 3 characters',
      },
    ]);
  });

  it('a NumericString default the type would round is refused', async () => {
    expect(
      await diagnosticsOf(`
model Price {
  id Int            @id
  n  NumericString(5, 2) @default(1.555)
}
`),
    ).toEqual([
      {
        code: 'PSL_INVALID_DEFAULT_LITERAL',
        message:
          'Field "Price.n": pg/numeric JSON value must be a decimal string that numeric(5, 2) stores without rounding',
      },
    ]);
  });

  it('an inferred integer enum member outside the int4 range is refused', async () => {
    expect(
      await diagnosticsOf(`
enum Priority {
  Low  = 3000000000
  High = 1
}

model Task {
  id Int @id
}
`),
    ).toEqual([
      {
        code: 'PSL_VALUE_TYPE_INCOMPATIBLE',
        message:
          'enum "Priority" member "Low": Expected a number that pg/int4 can hold; got pg/int8',
      },
    ]);
  });

  describe('an enum member its @@type codec does not take', () => {
    const enumOf = (members: string) => `
enum Priority {
${members}
}

model Task {
  id Int @id
}
`;

    it.each([
      [
        'a text member under an integer codec',
        '  @@type("pg/int4@1")\n  Low = "low"',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected a number',
      ],
      [
        'a bare member under an integer codec',
        '  @@type("pg/int4@1")\n  Low',
        'PSL_ENUM_BARE_MEMBER_NON_STRING_CODEC',
        'enum "Priority" member "Low" has no value and codec "pg/int4@1" does not accept a bare name as input',
      ],
      [
        'a number member under a text codec',
        '  @@type("pg/text@1")\n  Low = 1',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected a quoted string',
      ],
      [
        'a quoted numeric member, which is text',
        '  @@type("pg/numeric@1")\n  Low = "1.50"',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected a number; write 1.50',
      ],
      [
        'a quoted int8 member, which is text',
        '  @@type("pg/int8@1")\n  Low = "9007199254740993"',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected a number; write 9007199254740993',
      ],
      [
        'a quoted date member, which is text',
        '  @@type("pg/date-temporal@1")\n  Low = "2024-01-02"',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected date`...`; write date`2024-01-02`',
      ],
      [
        'a tagged date member that is not a date',
        '  @@type("pg/date-temporal@1")\n  Low = date`not a date`',
        'PSL_INVALID_LITERAL',
        'enum "Priority" member "Low": pg/date cannot read "not a date". Write a date, as in "2024-01-01".',
      ],
      [
        'a tagged json member holding a NUL character, which is refused before any codec reads it',
        '  @@type("pg/text@1")\n  Low = json`a\0b`',
        'PSL_TAGGED_LITERAL_NUL',
        'Tagged literals must not contain NUL characters.',
      ],
      [
        'an inet member that is not an address',
        '  @@type("pg/inet@1")\n  Low = "not an address"',
        'PSL_INVALID_LITERAL',
        'enum "Priority" member "Low": "not an address" is not an IP address: PostgreSQL reads an IPv4 address in decimal octets or an IPv6 address in hexadecimal groups, either optionally followed by / and a prefix length.',
      ],
      [
        'a fraction under an integer codec',
        '  @@type("pg/int4@1")\n  Low = 1.5',
        'PSL_VALUE_TYPE_INCOMPATIBLE',
        'enum "Priority" member "Low": Expected a number that pg/int4 can hold; got pg/numeric',
      ],
      [
        'a bytea codec, which an enum cannot use',
        '  @@type("pg/bytea@1")\n  Low = "AQI="',
        'PSL_EXTENSION_INVALID_VALUE',
        'enum "Priority" cannot use the codec "pg/bytea@1". The contract stores a bytea value as base64 text, which PostgreSQL reads as the bytes of that text, so no CHECK can compare a value with the members. No enum can use a bytea codec; use a text enum instead.',
      ],
      [
        'a tsquery codec, which an enum cannot use',
        '  @@type("pg/tsquery@1")\n  Low = "a & b"',
        'PSL_EXTENSION_INVALID_VALUE',
        `enum "Priority" cannot use the codec "pg/tsquery@1". PostgreSQL normalises the query text, so a member as written is not the value a query reads back: it prints a & b as 'a' & 'b'. No enum can use a tsquery codec; use a text enum instead.`,
      ],
      [
        'a json codec, which an enum cannot use',
        '  @@type("pg/json@1")\n  Low = "low"',
        'PSL_EXTENSION_INVALID_VALUE',
        'enum "Priority" cannot use the codec "pg/json@1". The json type has no equality operator, so no CHECK can compare a value with the members. No enum can use a json codec; use a text enum instead.',
      ],
      [
        'a jsonb codec, which an enum cannot use',
        '  @@type("pg/jsonb@1")\n  Low = "low"',
        'PSL_EXTENSION_INVALID_VALUE',
        'enum "Priority" cannot use the codec "pg/jsonb@1". A CHECK lists a string member as SQL text, which PostgreSQL reads as the JSON text of a document rather than as a string, and a number member as a number, which PostgreSQL cannot compare with jsonb, so no CHECK can compare a value with the members. No enum can use a jsonb codec; use a text enum instead.',
      ],
    ])('refuses %s', async (_name, members, code, message) => {
      expect(await diagnosticsOf(enumOf(members))).toEqual([{ code, message }]);
    });
  });

  describe('an enum member of a string date or time codec', () => {
    it.each([
      ['pg/timestamp-string@1', 'timestamp`2024-01-02 03:04:05`', '2024-01-02T03:04:05'],
      ['pg/timestamptz-string@1', 'timestamptz`2024-01-02 04:04:05+01`', '2024-01-02T03:04:05Z'],
      ['pg/timetz@1', 'timetz`12:34:56+02`', '12:34:56+02:00'],
    ])(
      'is accepted by %s and %s is stored in its ISO 8601 form %s',
      async (codecId, member, stored) => {
        expect(await storedEnumValues(codecId, [`A = ${member}`])).toEqual({ values: [stored] });
      },
    );
  });

  describe('an enum member written as a number literal, read from its source text', () => {
    it('stores a pg/int8@1 member past 2^53 with every digit, so the integer below it is not a duplicate', async () => {
      expect(
        await storedEnumValues('pg/int8@1', ['A = 9007199254740993', 'B = 9007199254740992']),
      ).toEqual({ values: ['9007199254740993', '9007199254740992'] });
    });

    it('stores every digit of a pg/numeric@1 member', async () => {
      expect(await storedEnumValues('pg/numeric@1', ['A = 0.12345678901234567890'])).toEqual({
        values: ['0.12345678901234567890'],
      });
    });
  });

  it('refuses two pg/numeric@1 members that are one number in different scales', async () => {
    expect(await storedEnumValues('pg/numeric@1', ['Half = 0.5', 'AlsoHalf = 0.50'])).toEqual({
      diagnostics: [
        {
          code: 'PSL_ENUM_DUPLICATE_MEMBER_VALUE',
          message:
            'enum "Priority": members "Half" and "AlsoHalf" store "0.5" and "0.50", which the database holds equal',
        },
      ],
    });
  });

  it('refuses two pg/interval@1 members that are one length, a day and 24 hours', async () => {
    expect(
      await storedEnumValues('pg/interval@1', ['Day = interval`P1D`', 'Hours = interval`PT24H`']),
    ).toEqual({
      diagnostics: [
        {
          code: 'PSL_ENUM_DUPLICATE_MEMBER_VALUE',
          message:
            'enum "Priority": members "Day" and "Hours" store "P1D" and "PT24H", which the database holds equal',
        },
      ],
    });
  });

  describe('an enum member read as a default is, stored as PostgreSQL writes it', () => {
    it.each([
      ['pg/int8@1', '9007199254740993', '9007199254740993'],
      ['pg/int8@1', '007', '7'],
      ['pg/int8number@1', '42', '42'],
      ['pg/unboundedint@1', '9223372036854775808', '9223372036854775808'],
      ['pg/numeric@1', '1.50', '1.50'],
      ['pg/numeric@1', '01.5', '1.5'],
      ['pg/numeric@1', '-0', '0'],
      ['pg/inet@1', '"10.0.0.1/32"', '10.0.0.1'],
      ['pg/date-temporal@1', 'date`2024-01-02`', '2024-01-02'],
      ['pg/float8@1', 'NaN', 'NaN'],
    ])('stores a %s member written as %s as %j', async (codecId, written, stored) => {
      expect(await storedEnumValues(codecId, [`Low = ${written}`])).toEqual({ values: [stored] });
    });
  });

  describe('a default PostgreSQL would refuse at the first insert', () => {
    it('refuses an integer outside int4 for an sql/int@1 enum member, whose column is int4', async () => {
      expect(
        await diagnosticsOf(`
enum Priority {
  @@type("sql/int@1")
  Low = 3000000000
}

model Task {
  id Int @id
}
`),
      ).toEqual([
        {
          code: 'PSL_VALUE_TYPE_INCOMPATIBLE',
          message:
            'enum "Priority" member "Low": Expected a number that pg/int4 can hold; got pg/int8',
        },
      ]);
    });

    it('refuses a Char default longer than one character, which is what a Char with no length holds', async () => {
      expect(
        await diagnosticsOf(`
model Tag {
  id Int  @id
  c  Char @default("abc")
}
`),
      ).toEqual([
        {
          code: 'PSL_INVALID_DEFAULT_LITERAL',
          message:
            'Field "Tag.c": pg/char JSON value must be a string of at most 1 character before any trailing spaces',
        },
      ]);
    });

    it.each([
      [
        'a float4 default outside the float4 range',
        () => field.column(float4Column).default(1e300),
        'pg/float4@1',
        'Field "Reading.value" has a default that its codec refuses: pg/float4 JSON value must be a number float4 holds, at most 3.4028234663852886e+38 in magnitude and not so small that it becomes 0, or the text NaN, Infinity or -Infinity',
      ],
      [
        'a bit default of two bits on a bit column with no length, which holds one',
        () => field.column({ codecId: 'pg/bit@1' } as const).default('01'),
        'pg/bit@1',
        'Field "Reading.value" has a default that its codec refuses: pg/bit JSON value must be a string of exactly 1 bit',
      ],
    ])('refuses %s when the TypeScript contract is built', (_name, value, codecId, message) => {
      const build = () =>
        defineContract({
          requiredCapabilities: [...postgres18, ...postgresDriver],
          models: {
            Reading: model('Reading', {
              fields: { id: field.column(int4Column).id(), value: value() },
            }).sql({ table: 'readings' }),
          },
        });
      expect(build).toThrow(
        expect.objectContaining({
          code: 'CONTRACT.DEFAULT_INVALID',
          message,
          meta: expect.objectContaining({
            modelName: 'Reading',
            fieldName: 'value',
            codecId,
            reason: 'codec-refused-default',
          }),
        }),
      );
    });
  });
});
