import type { JsonValue } from '@internal/contract/types';
import {
  type CodecCallContext,
  CodecImpl,
  type CodecInstanceContext,
  type CodecTrait,
  type ColumnHelperFor,
  type ColumnHelperForStrict,
  column,
  type DataType,
  type DataTypeValue,
  renderTsLiteral,
} from '@internal/framework-components/codec';
import type { ExtractCodecTypes, ProjectionExpr } from '@internal/sql-relational-core/ast';
import {
  definePostgresCodecs,
  PostgresCodecDescriptor,
} from '@internal/target-postgres/codec-descriptor';
import { LQUERY_CODEC_ID, LTREE_CODEC_ID, LTXTQUERY_CODEC_ID } from './constants';
import { ltreeLquery, ltreeLtree, ltreeLtxtquery } from './data-types';

/** A value PostgreSQL sends and reads as its text, unchanged. */
export class LtreeTextCodec<
  Id extends string,
  Traits extends readonly CodecTrait[],
> extends CodecImpl<Id, Traits, string, string> {
  async toWire(value: string, _ctx: CodecCallContext): Promise<string> {
    return value;
  }
  async fromWire(wire: string, _ctx: CodecCallContext): Promise<string> {
    return wire;
  }
  fromDataTypeValue(value: DataTypeValue<string>): string {
    return value.value;
  }
  toDataTypeValue(input: string): DataTypeValue {
    return this.dataTypeValueOf(input);
  }
}

abstract class LtreeTextDescriptor extends PostgresCodecDescriptor<void> {
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return expression;
  }
  override readonly jsonType = 'string' as const;
  override readonly paramsSchema = undefined;
  override renderValueLiteral(value: JsonValue): string | undefined {
    return renderTsLiteral(value);
  }
}

/** A path compares equal to the same labels and orders label by label, as PostgreSQL's B-tree operators on ltree do. */
export class LtreeDescriptor extends LtreeTextDescriptor {
  override readonly dataType = ltreeLtree.id;
  override readonly codecId = LTREE_CODEC_ID;
  override readonly traits = ['equality', 'order'] as const;
  override factory(): (
    ctx: CodecInstanceContext,
  ) => LtreeTextCodec<typeof LTREE_CODEC_ID, readonly ['equality', 'order']> {
    return () => new LtreeTextCodec(this, ltreeLtree);
  }
}

/** Patterns have no traits: an application passes them to `matchesLquery` and `matchesLtxtquery`, and does not compare them. */
abstract class LtreeQueryDescriptor<Id extends string> extends LtreeTextDescriptor {
  abstract override readonly codecId: Id;
  protected abstract readonly queryDataType: DataType;
  override readonly traits = [] as const;
  override factory(): (ctx: CodecInstanceContext) => LtreeTextCodec<Id, readonly []> {
    return () => new LtreeTextCodec(this, this.queryDataType);
  }
}

export class LqueryDescriptor extends LtreeQueryDescriptor<typeof LQUERY_CODEC_ID> {
  override readonly dataType = ltreeLquery.id;
  override readonly codecId = LQUERY_CODEC_ID;
  protected override readonly queryDataType = ltreeLquery;
}

export class LtxtqueryDescriptor extends LtreeQueryDescriptor<typeof LTXTQUERY_CODEC_ID> {
  override readonly dataType = ltreeLtxtquery.id;
  override readonly codecId = LTXTQUERY_CODEC_ID;
  protected override readonly queryDataType = ltreeLtxtquery;
}

export const ltreeDescriptor = new LtreeDescriptor();
export const lqueryDescriptor = new LqueryDescriptor();
export const ltxtqueryDescriptor = new LtxtqueryDescriptor();

export const ltreeColumn = () =>
  column(ltreeDescriptor.factory(), ltreeDescriptor.codecId, undefined);

ltreeColumn satisfies ColumnHelperFor<LtreeDescriptor>;
ltreeColumn satisfies ColumnHelperForStrict<LtreeDescriptor>;

const codecDescriptorMap = {
  ltree: ltreeDescriptor,
  lquery: lqueryDescriptor,
  ltxtquery: ltxtqueryDescriptor,
} as const;

export type CodecTypes = ExtractCodecTypes<typeof codecDescriptorMap>;

export const codecDescriptors = definePostgresCodecs(Object.values(codecDescriptorMap));
