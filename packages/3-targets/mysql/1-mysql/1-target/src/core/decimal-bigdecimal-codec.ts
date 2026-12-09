import {
  CodecImpl,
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
} from '@internal/sql-relational-core/ast';
import { BigDecimal, bigDecimalToText } from '@internal/type-implementations/big-decimal';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { MysqlCodecDescriptor } from './codec-descriptor';
import { MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID } from './codec-ids';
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
import {
  errorBigDecimalOfAnotherCopy,
  errorBigDecimalWrongType,
  errorColumnUnwritable,
} from './errors';

type DecimalParams = typeof mysqlDecimalParams.infer;

function bigDecimalText(value: BigDecimal): string {
  const written = bigDecimalToText(value);
  switch (written.kind) {
    case 'text':
      return written.text;
    case 'another-copy':
      throw errorBigDecimalOfAnotherCopy(MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID);
    case 'wrong-type':
      throw errorBigDecimalWrongType(MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID, written.received);
    default: {
      const later: FutureCase = written.kind;
      throw new InvariantError(`bigDecimalToText returned a result of kind "${later}".`);
    }
  }
}

function sendableText(value: BigDecimal, params: DataTypeParams, ctx: SqlCodecCallContext): string {
  const text = bigDecimalText(value);
  if (!value.isFinite()) {
    throw errorColumnUnwritable({
      codecId: MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
      received: text,
      column: ctx.column,
      holds: 'a finite decimal number: a MySQL decimal holds no NaN and no infinity',
      fix: 'Pass a finite BigDecimal.',
    });
  }
  const [whole = '', fraction = ''] = (text.startsWith('-') ? text.slice(1) : text).split('.');
  const sendable = decimalParameterDigits(params);
  if (
    (whole === '0' ? 0 : whole.length) > sendable.integer ||
    fraction.length > sendable.fraction
  ) {
    throw errorDecimalUnsendable(MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID, text, params, ctx);
  }
  return text;
}

export class MysqlDecimalBigDecimalCodec extends CodecImpl<
  typeof MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  string,
  BigDecimal
> {
  async toWire(value: BigDecimal, ctx: SqlCodecCallContext): Promise<string> {
    return sendableText(value, this.dataTypeParams, ctx);
  }
  async fromWire(wire: string, _ctx: SqlCodecCallContext): Promise<BigDecimal> {
    return new BigDecimal(wire);
  }
  fromDataTypeValue(value: DataTypeValue<string>): BigDecimal {
    return new BigDecimal(
      decimalTextInColumn(value.value, mysqlDecimalColumnAsCreated(this.dataTypeParams)),
    );
  }
  toDataTypeValue(input: BigDecimal): DataTypeValue {
    return this.dataTypeValueOf(bigDecimalText(input));
  }
}

export class MysqlDecimalBigDecimalDescriptor extends MysqlCodecDescriptor<DecimalParams> {
  override readonly dataType = mysqlDecimal.id;
  override readonly codecId = MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID;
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
  ): (ctx: CodecInstanceContext) => MysqlDecimalBigDecimalCodec {
    return () => new MysqlDecimalBigDecimalCodec(this, mysqlDecimal, params ?? {});
  }
}

export const mysqlDecimalBigDecimalDescriptor = new MysqlDecimalBigDecimalDescriptor();

export const mysqlDecimalBigDecimalColumn = (params: DecimalParams = {}) =>
  column(
    mysqlDecimalBigDecimalDescriptor.factory(params),
    mysqlDecimalBigDecimalDescriptor.codecId,
    params,
  );

mysqlDecimalBigDecimalColumn satisfies ColumnHelperFor<MysqlDecimalBigDecimalDescriptor>;
mysqlDecimalBigDecimalColumn satisfies ColumnHelperForStrict<MysqlDecimalBigDecimalDescriptor>;
