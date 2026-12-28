import { CliStructuredError } from '@internal/errors/control';
import type { StructuredError, StructuredErrorOptions } from '@internal/utils/structured-error';
import { docsUrlFor, structuredError } from '@internal/utils/structured-error';

export type PostgresTargetErrorCode =
  | 'CONTRACT.ARGUMENT_INVALID'
  | 'CONTRACT.CODEC_DESCRIPTOR_MISSING'
  | 'CONTRACT.PRINT_UNSUPPORTED'
  | 'CONTRACT.DEFAULT_INVALID'
  | 'CONTRACT.ENTITY_KIND_INVALID'
  | 'CONTRACT.IDENTIFIER_INVALID'
  | 'CONTRACT.INDEX_INVALID'
  | 'CONTRACT.INFER_UNSUPPORTED'
  | 'CONTRACT.MODEL_UNKNOWN'
  | 'CONTRACT.NAME_DUPLICATE'
  | 'CONTRACT.PACK_CONTRIBUTION_INVALID'
  | 'CONTRACT.POLICY_INVALID'
  | 'CONTRACT.ROLE_INVALID'
  | 'MIGRATION.ALTER_COLUMN_TYPE_USING_WITHOUT_TYPE_CHANGE'
  | 'MIGRATION.COLUMN_TYPE_UNREADABLE'
  | 'MIGRATION.CONTRACT_SPACE_VIOLATION'
  | 'MIGRATION.EXTENSION_LOCATION_UNKNOWN'
  | 'MIGRATION.POSTGRES_CONTROL_STACK_MISSING'
  | 'MIGRATION.SQL_EXPRESSION_INVALID'
  | 'MIGRATION.TARGET_MISMATCH'
  | 'RUNTIME.ARGUMENT_INVALID'
  | 'RUNTIME.DATE_STYLE_NOT_ISO'
  | 'RUNTIME.DECODE_FAILED'
  | 'RUNTIME.ENCODE_FAILED'
  | 'RUNTIME.LC_MONETARY_NOT_C'
  | 'RUNTIME.TEMPORAL_UNAVAILABLE'
  | 'RUNTIME.TYPE_PARAMS_INVALID';

export function postgresError(
  code: PostgresTargetErrorCode,
  message: string,
  options?: StructuredErrorOptions,
): StructuredError {
  return structuredError(code, message, options);
}

/**
 * A `PostgresMigration` operation that needs the materialized control adapter
 * — named by `operation` (e.g. `createTable`, `dropColumn`, `dataTransform`) —
 * was invoked, but the migration was constructed without a `ControlStack`.
 * Concrete authoring usage always goes through the migration CLI entrypoint,
 * which assembles a stack from the loaded `prisma.config.ts`; reaching this
 * error means a test fixture or ad-hoc consumer instantiated `PostgresMigration`
 * with the no-arg form (legal for `operations` / `describe` introspection only).
 *
 * The `operation` argument is required so every throw site names the operation
 * that actually failed; a new operation cannot inherit a misattributed message.
 *
 * Distinct from `MIGRATION.UNFILLED_PLACEHOLDER` (placeholder not filled)
 * and `MIGRATION.DATA_TRANSFORM_CONTRACT_MISMATCH` (data-transform query
 * plan against wrong contract) because the missing input is the stack
 * itself, not the per-operation contract.
 *
 * Lives in `@internal/target-postgres/errors` rather than the shared
 * framework migration errors module because the failure is target-specific:
 * the contract it talks about (`PostgresMigration`, the Postgres control
 * adapter, the Postgres-target stack) only exists in this package.
 */
export function errorPostgresMigrationStackMissing(operation: string): CliStructuredError {
  return new CliStructuredError(
    'MIGRATION.POSTGRES_CONTROL_STACK_MISSING',
    `PostgresMigration.${operation} requires a control adapter`,
    {
      why: `PostgresMigration.${operation} was invoked on an instance constructed without a ControlStack, so the stored controlAdapter is undefined and the operation cannot lower its plan.`,
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Construct the migration via the migration CLI entrypoint (which assembles a ControlStack from the loaded prisma.config.ts), or pass a ControlStack containing a Postgres adapter to the migration constructor in test fixtures.',
        },
      ],
      meta: { operation },
    },
  );
}

const TEMPORAL_UNAVAILABLE_ADVICE =
  'Run on a runtime with Temporal available, install a Temporal polyfill before creating the client, or write the column as a convenience type at its default, which needs no Temporal: `DateTime` reads a JavaScript `Date`, and `Date`, `Time` and `Duration` read ISO 8601 strings.';

export function errorTemporalUnavailable(codecId: string, operation: string): StructuredError {
  return postgresError(
    'RUNTIME.TEMPORAL_UNAVAILABLE',
    `Codec '${codecId}' cannot ${operation} a value because this runtime has no global Temporal implementation.`,
    {
      why: 'Temporal-backed codecs read and write their values through the global Temporal API, which this runtime does not provide.',
      nextActions: [{ kind: 'user-choice', label: TEMPORAL_UNAVAILABLE_ADVICE }],
      meta: { codecId, operation },
    },
  );
}

export function errorTemporalUnavailableForDefault(generatorId: string): StructuredError {
  return postgresError(
    'RUNTIME.TEMPORAL_UNAVAILABLE',
    `Mutation default generator '${generatorId}' cannot produce a value because this runtime has no global Temporal implementation.`,
    {
      why: 'The generator answers a Temporal-backed column, so the value it produces is a Temporal value, which this runtime cannot construct.',
      nextActions: [{ kind: 'user-choice', label: TEMPORAL_UNAVAILABLE_ADVICE }],
      meta: { generatorId },
    },
  );
}

export function errorTemporalUnrepresentable(options: {
  readonly codecId: string;
  readonly operation: 'decode' | 'encode';
  readonly stringType: string;
  readonly value: string;
  readonly detail: string;
  readonly cause?: unknown;
}): StructuredError {
  const { codecId, operation, stringType, value, detail } = options;
  const direction = operation === 'decode' ? 'PostgreSQL returned' : 'the application supplied';
  return postgresError(
    operation === 'decode' ? 'RUNTIME.DECODE_FAILED' : 'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' cannot represent the value ${direction}: ${JSON.stringify(value)} — ${detail}. Use ${stringType} to carry this column as ISO 8601 text.`,
    {
      why: `${detail}. Temporal is the authoritative parser and range check for this codec, so a value it cannot express has no representation on this column.`,
      nextActions: [
        {
          kind: 'user-choice',
          label: `Author the column as ${stringType} to read and write it as ISO 8601 text, which holds every value the database accepts.`,
        },
      ],
      meta: { codecId, operation, value, stringType },
      ...(options.cause === undefined ? {} : { cause: options.cause }),
    },
  );
}

export function errorTemporalWrongType(
  codecId: string,
  temporalTag: string,
  stringType: string,
  received: string,
): StructuredError {
  return postgresError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' encodes a ${temporalTag}, but received ${received}.`,
    {
      why: "The codec serializes through the Temporal value's own toString(). A different type reaches PostgreSQL in a spelling it does not accept, and the resulting error names the column rather than the codec.",
      nextActions: [
        {
          kind: 'user-choice',
          label: `Pass a ${temporalTag}, or author the column with its ${stringType} type to write ISO 8601 text.`,
        },
      ],
      meta: { codecId, temporalTag, stringType, received },
    },
  );
}

export function errorBigNumberWrongType(codecId: string, received: string): StructuredError {
  return postgresError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' writes a BigNumber, but received ${received}.`,
    {
      why: 'The codec writes the decimal text a BigNumber prints, which keeps every digit. A number holds only about 16 significant digits, so the field does not accept one, and it does not accept decimal text, which Decimal(as: string) reads and writes.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass a BigNumber imported from @prisma/orm-postgres/runtime, such as new BigNumber("12.50"), or author the field as Decimal(as: string) to write decimal text.',
        },
      ],
      meta: { codecId, received },
    },
  );
}

/** A date or time codec read text PostgreSQL printed under a DateStyle other than ISO, which no codec reads. */
export function errorDateStyleNotIso(codecId: string, received: string): StructuredError {
  return postgresError(
    'RUNTIME.DATE_STYLE_NOT_ISO',
    `Codec '${codecId}' read ${JSON.stringify(received)}, which PostgreSQL prints only when the connection's DateStyle is not ISO: the driver could not ensure the DateStyle=ISO the PostgreSQL target requires. Prisma reads dates and times only in DateStyle ISO.`,
    {
      why: 'PostgreSQL prints a date or timestamp in the DateStyle of the connection. The PostgreSQL driver ensures DateStyle=ISO on every connection it uses: it starts each connection it opens with it, and sets it on a connection the application supplies before first use. A statement that sets DateStyle on a connection undoes that, and so does a connection pooler between Prisma and PostgreSQL that drops the startup option or runs each statement on another server connection. A write that returns its row, such as create(), gets the row from the same statement, and Prisma decodes it only after PostgreSQL has run the statement: a single statement outside a transaction is already committed when this error is raised, and a transaction that ends with this error is rolled back.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            "Do not change DateStyle on a connection Prisma uses. Behind a connection pooler, set DateStyle on the role or database (ALTER ROLE <role> SET DateStyle = 'ISO'), so every server connection holds it.",
        },
      ],
      meta: { codecId, received: received.slice(0, 100) },
    },
  );
}

/** A money codec read text that a locale other than C printed. PostgreSQL takes `lc_monetary` from the server's configuration, the database, the role, a startup option or a SET statement; Prisma does not set it. `twoFractionDigits` says whether that locale prints money with two fraction digits, which means it also stores money in cents. */
export function errorLcMonetaryNotC(
  codecId: string,
  received: string,
  { twoFractionDigits }: { readonly twoFractionDigits: boolean },
): StructuredError {
  const setToC =
    "lc_monetary to C for the role or the database: ALTER ROLE <role> SET lc_monetary = 'C', or ALTER DATABASE <database> SET lc_monetary = 'C'. This applies to server connections opened afterwards; a connection pooler's existing server connections keep the old value until they are replaced. On a direct connection, not through a pooler, you can instead add options=-c%20lc_monetary%3DC to the connection URL.";
  return postgresError(
    'RUNTIME.LC_MONETARY_NOT_C',
    `Codec '${codecId}' read ${JSON.stringify(received)}, which is money as a locale other than C prints it. Prisma reads money only in the form the C locale prints, as in $1,234.56 and -$1,234.56.`,
    {
      why: "PostgreSQL prints a money value in the lc_monetary locale of the connection, with that locale's currency symbol, separators and sign. PostgreSQL takes lc_monetary from the server's configuration, the database, the role, a startup option or a SET statement; Prisma does not set it, and here it prints another locale's form. A write that returns its row, such as create(), gets the row from the same statement, and Prisma decodes it only after PostgreSQL has run the statement: a single statement outside a transaction is already committed when this error is raised, and a transaction that ends with this error is rolled back.",
      nextActions: twoFractionDigits
        ? [{ kind: 'user-choice', label: `Set ${setToC}` }]
        : [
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
          ],
      docsUrl: docsUrlFor('RUNTIME.LC_MONETARY_NOT_C'),
      meta: { codecId, received: received.slice(0, 100) },
    },
  );
}

/** A string timestamp codec received something other than text, such as a `Date` from a contract emitted before its generator wrote text. */
export function errorTimestampTextWrongType(codecId: string, received: string): StructuredError {
  return postgresError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' writes ISO 8601 text, but received ${received}.`,
    {
      why: "The codec sends its value to PostgreSQL unchanged. A Date would be sent in the process's local time zone, and a timestamp column without a time zone would store the wrong wall-clock time.",
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Pass the timestamp as ISO 8601 text, such as "2024-01-02T03:04:05.678". If the value came from a generated default, emit the contract again: a contract emitted by an earlier version pairs this column with timestampNow, which generates a Date.',
        },
      ],
      meta: { codecId, received },
    },
  );
}

export function errorTemporalNonIsoCalendar(codecId: string, calendarId: string): StructuredError {
  return postgresError(
    'RUNTIME.ENCODE_FAILED',
    `Codec '${codecId}' accepts only the iso8601 calendar, but the value carries '${calendarId}'.`,
    {
      why: 'PostgreSQL stores no calendar alongside a date, so a non-ISO calendar would be discarded on write and the value would read back as a different date than the one authored.',
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'Convert the value with .withCalendar("iso8601") before writing if the ISO projection is what you mean to store.',
        },
      ],
      meta: { codecId, calendarId },
    },
  );
}
