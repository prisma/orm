import { expectTypeOf, test } from 'vitest';
import { defineContract, postgres18, postgresDriver } from '../../src/exports/contract-builder';

test('each scalar convenience call has the type of the explicit type helper it chooses', () => {
  defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }, ({ type }) => {
    expectTypeOf(type.Int()).toEqualTypeOf(type.Int4());
    expectTypeOf(type.Int({ storage: 'int2' })).toEqualTypeOf(type.Int2());
    expectTypeOf(type.BigInt()).toEqualTypeOf(type.Int8BigInt());
    expectTypeOf(type.BigInt({ as: 'number' })).toEqualTypeOf(type.Int8Number());
    expectTypeOf(type.BigInt({ storage: 'numeric' })).toEqualTypeOf(type.NumericBigInt());
    expectTypeOf(type.Float()).toEqualTypeOf(type.Float8());
    expectTypeOf(type.Float({ storage: 'float4' })).toEqualTypeOf(type.Float4());
    expectTypeOf(type.Decimal()).toEqualTypeOf(type.NumericBigNumber());
    expectTypeOf(type.Decimal({ precision: 10, scale: 2 })).toEqualTypeOf(
      type.NumericBigNumber(10, 2),
    );
    expectTypeOf(type.Decimal({ as: 'string' })).toEqualTypeOf(type.NumericString());
    expectTypeOf(type.Decimal({ as: 'string', precision: 10, scale: 2 })).toEqualTypeOf(
      type.NumericString(10, 2),
    );
    expectTypeOf(type.String()).toEqualTypeOf(type.Text());
    expectTypeOf(type.String({ storage: 'varchar', length: 12 })).toEqualTypeOf(type.Varchar(12));
    expectTypeOf(type.String({ storage: 'char', length: 3 })).toEqualTypeOf(type.Char(3));
    expectTypeOf(type.Boolean()).toEqualTypeOf(type.Bool());
    expectTypeOf(type.Bytes()).toEqualTypeOf(type.Bytea());
    expectTypeOf(type.Json()).toEqualTypeOf(type.PlainJson());
    expectTypeOf(type.Json({ storage: 'json' })).toEqualTypeOf(type.PlainJson());
    expectTypeOf(type.Json({ storage: 'jsonb' })).toEqualTypeOf(type.Jsonb());
    expectTypeOf(type.Json().codecId).toEqualTypeOf<'pg/json@1'>();
    expectTypeOf(type.Json({ storage: 'jsonb' }).codecId).toEqualTypeOf<'pg/jsonb@1'>();
    return { models: {} };
  });
});

test('a scalar convenience call with no row does not compile', () => {
  defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }, ({ type }) => {
    // @ts-expect-error no row stores a number as numeric
    type.BigInt({ as: 'number', storage: 'numeric' });
    // @ts-expect-error Text takes no length
    type.String({ length: 12 });
    // @ts-expect-error Json stores only json or jsonb
    type.Json({ storage: 'text' });
    // @ts-expect-error Json has no as option
    type.Json({ as: 'string' });
    return { models: {} };
  });
});

test('a type name renamed during the release candidates does not compile', () => {
  defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] }, ({ type }) => {
    // @ts-expect-error SmallInt is Int2
    type.SmallInt();
    // @ts-expect-error BigIntNumber is Int8Number
    type.BigIntNumber();
    // @ts-expect-error Numeric is NumericString
    type.Numeric(10, 2);
    // @ts-expect-error UnboundedInt is NumericBigInt
    type.UnboundedInt();
    // @ts-expect-error Real is Float4
    type.Real();
    // @ts-expect-error VarChar is Varchar
    type.VarChar(12);
    // @ts-expect-error VarBit is Varbit
    type.VarBit(8);
    // @ts-expect-error sql.String is sql.Varchar
    type.sql.String(12);
    return { models: {} };
  });
});
