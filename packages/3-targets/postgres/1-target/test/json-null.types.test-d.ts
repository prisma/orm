import type { JsonValue } from '@internal/contract/types';
import { expectTypeOf, test } from 'vitest';
import type { CodecTypes, JsonNull } from '../src/exports/codec-types';

test('JSON inputs distinguish SQL null while decoded JSON remains JsonValue', () => {
  expectTypeOf<typeof JsonNull>().toExtend<CodecTypes['pg/json@1']['input']>();
  expectTypeOf<typeof JsonNull>().toExtend<CodecTypes['pg/jsonb@1']['input']>();
  expectTypeOf<null>().not.toExtend<CodecTypes['pg/json@1']['input']>();
  expectTypeOf<null>().not.toExtend<CodecTypes['pg/jsonb@1']['input']>();
  expectTypeOf<CodecTypes['pg/json@1']['output']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<CodecTypes['pg/jsonb@1']['output']>().toEqualTypeOf<JsonValue>();
  expectTypeOf<typeof JsonNull>().not.toExtend<CodecTypes['pg/json@1']['output']>();
  expectTypeOf<typeof JsonNull>().not.toExtend<CodecTypes['pg/jsonb@1']['output']>();
  expectTypeOf<{ readonly nested: null; readonly items: readonly [null] }>().toExtend<
    CodecTypes['pg/jsonb@1']['input']
  >();
});
