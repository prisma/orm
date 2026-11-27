import { expectTypeOf, test } from 'vitest';
import type {
  ApplyOperationMethod,
  OperationMethod,
  QueryOperationReturn,
  QueryOperationTypeEntry,
} from '../src/types';

type Result<CodecId extends string, Nullable extends boolean> = {
  readonly returnType: { readonly codecId: CodecId; readonly nullable: Nullable };
};

type EchoMethod<CodecId extends string, Nullable extends boolean> = (
  other: Result<CodecId, false>,
) => Result<CodecId, Nullable>;

interface EchoOperation extends OperationMethod {
  readonly method: EchoMethod<this['codecId'], this['nullable']>;
}

test('ApplyOperationMethod reads the method at the given codec id and nullability', () => {
  expectTypeOf<ApplyOperationMethod<EchoOperation, 'pg/int4@1', true>>().toEqualTypeOf<
    EchoMethod<'pg/int4@1', true>
  >();
  expectTypeOf<ApplyOperationMethod<EchoOperation, 'pg/int8@1', false>>().toEqualTypeOf<
    EchoMethod<'pg/int8@1', false>
  >();
});

test('an entry carrying a field method is a query operation type entry', () => {
  type Entry = {
    readonly impl: (self: Result<'pg/int4@1', false>) => QueryOperationReturn;
    readonly fieldMethod?: EchoOperation;
  };
  expectTypeOf<Entry>().toExtend<QueryOperationTypeEntry>();
});

test('a field method must be an operation method', () => {
  type Entry = {
    readonly impl: () => QueryOperationReturn;
    readonly fieldMethod: { readonly method: () => QueryOperationReturn };
  };
  expectTypeOf<Entry>().not.toExtend<QueryOperationTypeEntry>();
});
