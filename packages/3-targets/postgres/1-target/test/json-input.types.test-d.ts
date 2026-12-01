import { expectTypeOf, test } from 'vitest';
import type { PgJsonbCodec, PgJsonCodec } from '../src/core/codecs';
import type { CodecTypes, JsonInput, JsonNull, JsonValue } from '../src/exports/codec-types';

type OptionalJsonObject = {
  readonly label?: string | undefined;
  readonly nested?:
    | {
        readonly count?: number | undefined;
        readonly rows: readonly { readonly enabled?: boolean | undefined; readonly empty: null }[];
      }
    | undefined;
};

test('JSON inputs accept recursively optional object members from validated application data', () => {
  expectTypeOf<OptionalJsonObject>().toExtend<JsonInput>();
  expectTypeOf<{ omitted: undefined; nested: { omitted: undefined } }>().toExtend<JsonInput>();
  expectTypeOf<readonly [OptionalJsonObject, null]>().toExtend<JsonInput>();
  expectTypeOf<Parameters<PgJsonCodec['toWire']>[0]>().toEqualTypeOf<JsonInput>();
  expectTypeOf<Parameters<PgJsonbCodec['toWire']>[0]>().toEqualTypeOf<JsonInput>();
  expectTypeOf<CodecTypes['pg/json@1']['input']>().toEqualTypeOf<JsonInput>();
  expectTypeOf<CodecTypes['pg/jsonb@1']['input']>().toEqualTypeOf<JsonInput>();
});

test('input omission does not widen JSON outputs or admit unsupported values', () => {
  expectTypeOf<Awaited<ReturnType<PgJsonCodec['fromWire']>>>().toEqualTypeOf<JsonValue>();
  expectTypeOf<Awaited<ReturnType<PgJsonbCodec['fromWire']>>>().toEqualTypeOf<JsonValue>();
  expectTypeOf<CodecTypes['pg/json@1']['output']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<CodecTypes['pg/jsonb@1']['output']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<OptionalJsonObject>().not.toExtend<JsonValue>();
  expectTypeOf<undefined>().not.toExtend<JsonInput>();
  expectTypeOf<null>().not.toExtend<JsonInput>();
  expectTypeOf<typeof JsonNull>().toExtend<JsonInput>();
  expectTypeOf<readonly [undefined]>().not.toExtend<JsonInput>();
  expectTypeOf<{ nested: readonly [undefined] }>().not.toExtend<JsonInput>();
  expectTypeOf<bigint>().not.toExtend<JsonInput>();
  expectTypeOf<{ nested: { value: bigint } }>().not.toExtend<JsonInput>();
  expectTypeOf<() => string>().not.toExtend<JsonInput>();
  expectTypeOf<{ nested: { value: () => string } }>().not.toExtend<JsonInput>();
});
