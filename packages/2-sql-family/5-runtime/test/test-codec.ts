/**
 * Test-only helper that constructs a SQL-family `Codec` instance from author-side conversion functions. Replaces the legacy public `mkCodec()` factory (deleted under TML-2357); tests that need a stub codec for behavioural assertions instantiate one through this helper rather than going through `descriptor.factory(...)`.
 */
import type { JsonValue } from '@internal/contract/types';
import {
  type CodecTrait,
  type DataType,
  type DataTypeValue,
  dataType,
} from '@internal/framework-components/codec';
import {
  type Codec,
  type SqlCodecCallContext,
  SyncCodecImpl,
} from '@internal/sql-relational-core/ast';

type DataTypeValueConfig<TInput> = [TInput] extends [JsonValue]
  ? {
      toDataTypeValue?: (value: TInput) => JsonValue;
      fromDataTypeValue?: (value: DataTypeValue) => TInput;
    }
  : {
      toDataTypeValue: (value: TInput) => JsonValue;
      fromDataTypeValue: (value: DataTypeValue) => TInput;
    };

/** A data type that stores any JSON, for a test codec whose values the test does not constrain. */
export const anyJsonType: DataType = dataType('test/any-json', { read: (json) => json });

/** The data type and value conversions of a codec whose application values are the JSON a contract stores. */
export const anyJsonConversions = {
  dataType: anyJsonType,
  toDataTypeValue: (value: unknown): DataTypeValue => anyJsonType.valueFrom(value as JsonValue, {}),
  fromDataTypeValue: (value: DataTypeValue): unknown => value.value,
} as const;

export function defineTestCodec<
  Id extends string,
  const TTraits extends readonly CodecTrait[] = readonly [],
  TWire = unknown,
  TInput = unknown,
>(
  config: {
    typeId: Id;
    dataType?: DataType;
    toWire: (value: TInput, ctx: SqlCodecCallContext) => TWire | Promise<TWire>;
    fromWire: (wire: TWire, ctx: SqlCodecCallContext) => TInput | Promise<TInput>;
    traits?: TTraits;
  } & DataTypeValueConfig<TInput>,
): Codec<Id, TTraits, TWire, TInput> {
  const type = config.dataType ?? anyJsonType;
  const userToWire = config.toWire;
  const userFromWire = config.fromWire;
  const widenedConfig = config as {
    toDataTypeValue?: (value: TInput) => JsonValue;
    fromDataTypeValue?: (value: DataTypeValue) => TInput;
  };
  const toJson = widenedConfig.toDataTypeValue ?? ((value: TInput) => value as JsonValue);
  const fromValue =
    widenedConfig.fromDataTypeValue ?? ((value: DataTypeValue) => value.value as TInput);
  return {
    id: config.typeId,
    dataType: type,
    toWire: (value, ctx) => {
      try {
        return Promise.resolve(userToWire(value, ctx));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    fromWire: (wire, ctx) => {
      try {
        return Promise.resolve(userFromWire(wire, ctx));
      } catch (error) {
        return Promise.reject(error);
      }
    },
    toDataTypeValue: (value) => type.valueFrom(toJson(value), {}),
    fromDataTypeValue: fromValue,
  };
}

class DirectTestCodec extends SyncCodecImpl {
  constructor(
    codecId: string,
    private readonly read: (wire: unknown, ctx: SqlCodecCallContext) => unknown,
    private readonly write: (value: unknown, ctx: SqlCodecCallContext) => unknown,
  ) {
    super(
      { codecId, traits: [], paramsSchema: undefined, isParameterized: false, factory: unbuilt },
      anyJsonType,
    );
  }
  fromWireSync(wire: unknown, ctx: SqlCodecCallContext): unknown {
    return this.read(wire, ctx);
  }
  toWireSync(value: unknown, ctx: SqlCodecCallContext): unknown {
    return this.write(value, ctx);
  }
  toDataTypeValue(value: unknown): DataTypeValue {
    return anyJsonConversions.toDataTypeValue(value);
  }
  fromDataTypeValue(value: DataTypeValue): unknown {
    return value.value;
  }
}

function unbuilt(): never {
  throw new Error('a direct test codec is built without its descriptor');
}

/** A codec that never waits. */
export function directTestCodec(
  codecId: string,
  methods: {
    fromWire?: (wire: unknown, ctx: SqlCodecCallContext) => unknown;
    toWire?: (value: unknown, ctx: SqlCodecCallContext) => unknown;
  } = {},
): Codec {
  const same = (value: unknown) => value;
  return new DirectTestCodec(codecId, methods.fromWire ?? same, methods.toWire ?? same);
}
