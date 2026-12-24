import type { JsonValue, ParameterizedOutputTypesFunction } from '@internal/contract/types';
import type { BsonInputValue, BsonValue } from '@internal/mongo-value';
import type { BigNumber } from '@internal/type-implementations/big-number';
import type { Temporal } from 'temporal-spec';

export type Vector<N extends number = number> = readonly number[] & {
  readonly __vectorLength?: N;
};

export type CodecTypes = {
  readonly 'mongo/objectId@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality';
  };
  readonly 'mongo/string@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order' | 'textual';
  };
  readonly 'mongo/double@1': {
    readonly input: number;
    readonly output: number;
    readonly traits: 'equality' | 'order' | 'numeric';
  };
  readonly 'mongo/int32@1': {
    readonly input: number;
    readonly output: number;
    readonly traits: 'equality' | 'order' | 'numeric';
  };
  readonly 'mongo/bool@1': {
    readonly input: boolean;
    readonly output: boolean;
    readonly traits: 'equality' | 'boolean';
  };
  readonly 'mongo/date@1': {
    readonly input: Date;
    readonly output: Date;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/vector@1': {
    readonly input: readonly number[];
    readonly output: readonly number[];
    readonly traits: 'equality';
  };
  readonly 'mongo/int64@1': {
    readonly input: bigint;
    readonly output: bigint;
    readonly traits: 'equality' | 'order' | 'numeric';
  };
  readonly 'mongo/int64Number@1': {
    readonly input: number;
    readonly output: number;
    readonly traits: 'equality' | 'order' | 'numeric';
  };
  readonly 'mongo/decimal128@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order' | 'numeric';
    readonly keepsWrittenForm: true;
  };
  readonly 'mongo/decimal128-bignumber@1': {
    readonly input: BigNumber;
    readonly output: BigNumber;
    readonly traits: 'equality' | 'order' | 'numeric';
  };
  readonly 'mongo/binary@1': {
    readonly input: Uint8Array;
    readonly output: Uint8Array;
    readonly traits: 'equality';
  };
  readonly 'mongo/uuid@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/json@1': {
    readonly input: JsonValue;
    readonly output: JsonValue;
    readonly traits: never;
  };
  readonly 'mongo/bson@1': {
    readonly input: BsonInputValue;
    readonly output: BsonValue;
    readonly traits: never;
  };
  readonly 'mongo/date-instant@1': {
    readonly input: Temporal.Instant;
    readonly output: Temporal.Instant;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/date-instant-string@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/date-string@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/date-temporal@1': {
    readonly input: Temporal.PlainDate;
    readonly output: Temporal.PlainDate;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/time-string@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/time-temporal@1': {
    readonly input: Temporal.PlainTime;
    readonly output: Temporal.PlainTime;
    readonly traits: 'equality' | 'order';
  };
  readonly 'mongo/duration-string@1': {
    readonly input: string;
    readonly output: string;
    readonly traits: 'equality';
  };
};

type OutputTypeMap<TypeParams> = {
  readonly 'mongo/vector@1': TypeParams extends { readonly length: infer N extends number }
    ? Vector<N>
    : never;
};

/**
 * The output type of a vector field with a `length` type parameter, `Vector<N>`: the only declaration of it, which a contract written with `defineContract` and the `contract.d.ts` that `prisma contract emit` writes both apply.
 */
export interface ParameterizedOutputTypesForTypeParams extends ParameterizedOutputTypesFunction {
  readonly outputTypes: OutputTypeMap<this['typeParams']>;
}
