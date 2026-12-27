import {
  type CodecInstanceContext,
  type ColumnHelperFor,
  type ColumnHelperForStrict,
  column,
  type DataTypeParams,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import {
  type AnyExpression,
  type AnyParamRef,
  CastExpr,
  type ProjectionExpr,
  type SqlCodecCallContext,
  SyncCodecImpl,
} from '@internal/sql-relational-core/ast';
import { BigNumber } from '@internal/type-implementations/big-number';
import { describeValue } from '@internal/type-implementations/temporal-text';
import { MysqlCodecDescriptor } from './codec-descriptor';
import { MYSQL_DECIMAL_BIGNUMBER_CODEC_ID } from './codec-ids';
import {
  decimalTextInColumn,
  mysqlDecimal,
  mysqlDecimalColumnAsCreated,
  mysqlDecimalParams,
} from './data-types';
import {
  decimalParameterDigits,
  decimalParameterType,
  errorDecimalUnsendable,
} from './decimal-codec';
import { errorBigNumberWrongType, errorColumnUnwritable } from './errors';

type DecimalParams = typeof mysqlDecimalParams.infer;

function bigNumberText(value: BigNumber): string {
  if (value instanceof BigNumber) return value.toFixed();
  throw errorBigNumberWrongType(MYSQL_DECIMAL_BIGNUMBER_CODEC_ID, describeValue(value));
}

function sendableText(value: BigNumber, params: DataTypeParams, ctx: SqlCodecCallContext): string {
  const text = bigNumberText(value);
  if (!value.isFinite()) {
    throw errorColumnUnwritable({
      codecId: MYSQL_DECIMAL_BIGNUMBER_CODEC_ID,
      received: text,
      column: ctx.column,
      holds: 'a finite decimal number: a MySQL decimal holds no NaN and no infinity',
      nextActions: [{ kind: 'user-choice', label: 'Pass a finite BigNumber.' }],
    });
  }
  const sendable = decimalParameterDigits(params);
  const integerDigits = value.isZero() ? 0 : Math.max(0, (value.e ?? 0) + 1);
  const fractionDigits = value.decimalPlaces() ?? 0;
  if (integerDigits > sendable.integer || fractionDigits > sendable.fraction) {
    throw errorDecimalUnsendable(MYSQL_DECIMAL_BIGNUMBER_CODEC_ID, text, params, ctx);
  }
  return text;
}

export class MysqlDecimalBigNumberCodec extends SyncCodecImpl<
  typeof MYSQL_DECIMAL_BIGNUMBER_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  string,
  BigNumber
> {
  toWireSync(value: BigNumber, ctx: SqlCodecCallContext): string {
    return sendableText(value, this.dataTypeParams, ctx);
  }
  fromWireSync(wire: string, _ctx: SqlCodecCallContext): BigNumber {
    return new BigNumber(wire);
  }
  fromDataTypeValue(value: DataTypeValue<string>): BigNumber {
    return new BigNumber(
      decimalTextInColumn(value.value, mysqlDecimalColumnAsCreated(this.dataTypeParams)),
    );
  }
  toDataTypeValue(input: BigNumber): DataTypeValue {
    return this.dataTypeValueOf(bigNumberText(input));
  }
}

export class MysqlDecimalBigNumberDescriptor extends MysqlCodecDescriptor<DecimalParams> {
  override readonly dataType = mysqlDecimal.id;
  override readonly codecId = MYSQL_DECIMAL_BIGNUMBER_CODEC_ID;
  override readonly traits = ['equality', 'order', 'numeric'] as const;
  override readonly paramsSchema = mysqlDecimalParams;
  protected override wrappedParameter(
    parameter: AnyParamRef,
    params: DecimalParams | undefined,
  ): AnyExpression {
    return CastExpr.as(parameter, decimalParameterType(params ?? {}));
  }
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return CastExpr.as(expression, 'CHAR');
  }
  override factory(
    params: DecimalParams,
  ): (ctx: CodecInstanceContext) => MysqlDecimalBigNumberCodec {
    return () => new MysqlDecimalBigNumberCodec(this, mysqlDecimal, params ?? {});
  }
}

export const mysqlDecimalBigNumberDescriptor = new MysqlDecimalBigNumberDescriptor();

export const mysqlDecimalBigNumberColumn = (params: DecimalParams = {}) =>
  column(
    mysqlDecimalBigNumberDescriptor.factory(params),
    mysqlDecimalBigNumberDescriptor.codecId,
    params,
  );

mysqlDecimalBigNumberColumn satisfies ColumnHelperFor<MysqlDecimalBigNumberDescriptor>;
mysqlDecimalBigNumberColumn satisfies ColumnHelperForStrict<MysqlDecimalBigNumberDescriptor>;
