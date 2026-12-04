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
import type { BigDecimal } from '@internal/type-implementations/big-decimal';
import {
  bigDecimalFromText,
  bigDecimalToText,
  shownDecimalText,
} from '@internal/type-implementations/big-decimal';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import { MysqlCodecDescriptor } from './codec-descriptor';
import { MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID } from './codec-ids';
import {
  decimalTextInColumn,
  MYSQL_WIDEST_DECIMAL,
  mysqlDecimal,
  mysqlDecimalColumnAsCreated,
  mysqlDecimalParams,
} from './data-types';
import {
  type DecimalRefusalWording,
  decimalParameterType,
  decimalTextFromWire,
  errorDecimalUnsendable,
  parameterText,
} from './decimal-codec';
import { errorBigDecimalOfAnotherCopy, errorBigDecimalWrongType } from './errors';

type DecimalParams = typeof mysqlDecimalParams.infer;

const NOT_FINITE: DecimalRefusalWording = {
  received: (value) => shownDecimalText(String(value)),
  holds: 'a finite decimal number: a MySQL decimal holds no NaN and no infinity',
  fix: 'Pass a finite BigDecimal.',
};

const MYSQL_DECIMAL_LONGEST_TEXT = {
  kind: 'digits',
  integerDigits: MYSQL_WIDEST_DECIMAL.precision,
  fractionDigits: MYSQL_WIDEST_DECIMAL.scale,
} as const;

function bigDecimalText(
  value: BigDecimal,
  params: DataTypeParams,
  ctx: SqlCodecCallContext,
): string {
  const written = bigDecimalToText(value, MYSQL_DECIMAL_LONGEST_TEXT);
  switch (written.kind) {
    case 'text':
      return written.text;
    case 'beyond-bound':
      throw errorDecimalUnsendable(MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID, written.shown, params, ctx);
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

function bigDecimalOfDecimalText(text: string): BigDecimal {
  const value = bigDecimalFromText(text);
  if (value === undefined) {
    throw new InvariantError(`decimal text ${JSON.stringify(text)} read as no BigDecimal.`);
  }
  return value;
}

export class MysqlDecimalBigDecimalCodec extends CodecImpl<
  typeof MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
  readonly ['equality', 'order', 'numeric'],
  string,
  BigDecimal
> {
  async toWire(value: BigDecimal, ctx: SqlCodecCallContext): Promise<string> {
    return parameterText(
      MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID,
      bigDecimalText(value, this.dataTypeParams, ctx),
      this.dataTypeParams,
      ctx,
      NOT_FINITE,
    );
  }
  async fromWire(wire: string, ctx: SqlCodecCallContext): Promise<BigDecimal> {
    return bigDecimalOfDecimalText(
      decimalTextFromWire(MYSQL_DECIMAL_BIGDECIMAL_CODEC_ID, wire, ctx),
    );
  }
  fromDataTypeValue(value: DataTypeValue<string>): BigDecimal {
    return bigDecimalOfDecimalText(
      decimalTextInColumn(value.value, mysqlDecimalColumnAsCreated(this.dataTypeParams)),
    );
  }
  toDataTypeValue(input: BigDecimal): DataTypeValue {
    return this.dataTypeValueOf(bigDecimalText(input, this.dataTypeParams, {}));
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
