import { describe, expect, it } from 'vitest';
import { pgMoneyDescriptor } from '../src/core/codecs';

// Texts PostgreSQL 17 printed for 1234.56, -1234.56 and 0.07 under each lc_monetary, on glibc.
const codec = pgMoneyDescriptor.factory()({ name: 'money-locale-text' });
const callCtx = {};

const setToC =
  "lc_monetary to C for the role or the database: ALTER ROLE <role> SET lc_monetary = 'C', or ALTER DATABASE <database> SET lc_monetary = 'C'. This applies to server connections opened afterwards; a connection pooler's existing server connections keep the old value until they are replaced. On a direct connection, not through a pooler, you can instead add options=-c%20lc_monetary%3DC to the connection URL.";

const docsUrl =
  'https://www.prisma.io/docs/orm/reference/error-reference#RUNTIME.LC_MONETARY_NOT_C';

const correctStoredAmountsFirst = [
  {
    kind: 'user-choice',
    label:
      'Stop every program that uses the money columns, and copy the columns inside the database. This locale stores money in whole units or in thousandths (1234.56 is stored as 1235 under ja_JP), so once lc_monetary is C, the amounts written under this locale read back wrong, with no error.',
  },
  {
    kind: 'user-choice',
    label:
      'Then correct the stored amounts in SQL, once and not twice, before you change lc_monetary: multiply them by 100 if the locale has no fraction digits, or divide them by 10 if it has three. Correct only amounts that read right today on a connection with this locale: one that reads 100 times too large, or 10 times too small, is right after the change. The error reference has the statements. Entering an amount again under this locale stores it wrong again.',
  },
  {
    kind: 'user-choice',
    label: `Only after the stored amounts are corrected, for every role that uses these columns, set ${setToC} An amount that needed the correction and did not get it reads back wrong, with no error.`,
  },
  {
    kind: 'user-choice',
    label:
      'Then check the column defaults, and start the programs again once every connection has the new value.',
  },
];

describe('pg/money text printed under a locale', () => {
  it.each([
    ['C', '$1,234.56', '1234.56'],
    ['C', '-$1,234.56', '-1234.56'],
    ['C', '$0.07', '0.07'],
    ['en_US.UTF-8', '$1,234.56', '1234.56'],
    ['en_US.UTF-8', '-$1,234.56', '-1234.56'],
    ['en_US.UTF-8', '$0.07', '0.07'],
  ])('reads the form %s prints, %s, as %s', async (_locale, wire, value) => {
    expect(await codec.fromWire(wire, callCtx)).toBe(value);
  });

  it.each([
    ['en_GB.UTF-8', '£1,234.56'],
    ['en_GB.UTF-8', '-£1,234.56'],
    ['de_DE.UTF-8', '1.234,56 €'],
    ['de_DE.UTF-8', '0,07 €'],
    ['es_CL.UTF-8', '$ 1.234,56'],
    ['zh_TW.UTF-8', 'NT$1,234.56'],
    ['es_MX.UTF-8', '$ 1 234.56'],
    ['fr_CA.UTF-8', '(1 234,56 $)'],
    ['fr_FR.UTF-8', '-1 234,56 €'],
    ['nl_NL.UTF-8', '€ -1.234,56'],
    ['en_SG.UTF-8', '($1,234.56)'],
    ['zh_CN.UTF-8', '￥1,234.56'],
    ['en_IE.UTF-8', '€1,234.56'],
  ])(
    'refuses the form %s prints, %s, and says only to change the setting, because that locale writes cents',
    async (_locale, wire) => {
      await expect(codec.fromWire(wire, callCtx)).rejects.toMatchObject({
        code: 'RUNTIME.LC_MONETARY_NOT_C',
        meta: { codecId: 'pg/money@1', received: wire },
        nextActions: [{ kind: 'user-choice', label: `Set ${setToC}` }],
        docsUrl,
      });
    },
  );

  it.each([
    ['ja_JP.UTF-8', '￥1,235'],
    ['ja_JP.UTF-8', '￥-1,235'],
    ['ja_JP.UTF-8', '￥0'],
    ['ko_KR.UTF-8', '₩1,235'],
    ['ar_KW.UTF-8', 'د.ك. 1,234.560'],
    ['ar_KW.UTF-8', 'د.ك. 1,234.560-'],
    ['ar_KW.UTF-8', 'د.ك. 0.070'],
    ['is_IS.UTF-8', '1.235 kr'],
    ['is_IS.UTF-8', '0 kr'],
    ['vi_VN.UTF-8', '1.235₫'],
    ['vi_VN.UTF-8', '-₫1.235'],
  ])(
    'refuses the form %s prints, %s, and says to stop writes and correct the stored amounts before the setting changes',
    async (_locale, wire) => {
      await expect(codec.fromWire(wire, callCtx)).rejects.toMatchObject({
        code: 'RUNTIME.LC_MONETARY_NOT_C',
        meta: { codecId: 'pg/money@1', received: wire },
        nextActions: correctStoredAmountsFirst,
        docsUrl,
      });
    },
  );

  it('says what it read, where lc_monetary comes from, and that the write may already be committed', async () => {
    await expect(codec.fromWire('1.234,56 €', callCtx)).rejects.toMatchObject({
      message:
        'Codec \'pg/money@1\' read "1.234,56 €", which is money as a locale other than C prints it. Prisma reads money only in the form the C locale prints, as in $1,234.56 and -$1,234.56.',
      why: "PostgreSQL prints a money value in the lc_monetary locale of the connection, with that locale's currency symbol, separators and sign. PostgreSQL takes lc_monetary from the server's configuration, the database, the role, a startup option or a SET statement; Prisma does not set it, and here it prints another locale's form. A write that returns its row, such as create(), gets the row from the same statement, and Prisma decodes it only after PostgreSQL has run the statement: a single statement outside a transaction is already committed when this error is raised, and a transaction that ends with this error is rolled back.",
    });
  });
});
