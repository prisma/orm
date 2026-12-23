import {
  type CodecCallContext,
  CodecImpl,
  type CodecInstanceContext,
  type ColumnHelperFor,
  type ColumnHelperForStrict,
  column,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import { runtimeError } from '@internal/framework-components/runtime';
import {
  CastExpr,
  type ExtractCodecTypes,
  type ProjectionExpr,
} from '@internal/sql-relational-core/ast';
import {
  definePostgresCodecs,
  PostgresCodecDescriptor,
} from '@internal/target-postgres/codec-descriptor';
import { HSTORE_CODEC_ID } from './constants';
import { hstoreHstore } from './data-types';
import { formatHstore, parseHstore } from './hstore-text';
import { type Hstore, isHstore } from './hstore-value';

export class HstoreCodec extends CodecImpl<
  typeof HSTORE_CODEC_ID,
  readonly ['equality'],
  string,
  Hstore
> {
  async toWire(value: Hstore, _ctx: CodecCallContext): Promise<string> {
    if (!isHstore(value)) {
      throw runtimeError(
        'RUNTIME.ENCODE_FAILED',
        'An hstore value is a plain object whose values are strings or null.',
        { codecId: HSTORE_CODEC_ID },
      );
    }
    return formatHstore(value);
  }
  async fromWire(wire: string, _ctx: CodecCallContext): Promise<Hstore> {
    const value = typeof wire === 'string' ? parseHstore(wire) : undefined;
    if (value === undefined) {
      throw runtimeError(
        'RUNTIME.DECODE_FAILED',
        'An hstore is read from the text PostgreSQL prints for it, and this row returned something else.',
        { codecId: HSTORE_CODEC_ID, wirePreview: String(wire).slice(0, 100) },
      );
    }
    return value;
  }
  fromDataTypeValue(value: DataTypeValue<Hstore>): Hstore {
    return Object.fromEntries(Object.entries(value.value));
  }
  toDataTypeValue(input: Hstore): DataTypeValue {
    return this.dataTypeValueOf(input);
  }
}

export class HstoreDescriptor extends PostgresCodecDescriptor<void> {
  /** `hstore` has a cast to `json`, which would put an object in a JSON result where a row has text. */
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return CastExpr.as(expression, 'text');
  }
  override readonly dataType = hstoreHstore.id;
  override readonly codecId = HSTORE_CODEC_ID;
  override readonly jsonType = 'object' as const;
  /** PostgreSQL has no `<` for hstore; its B-tree order exists for indexing and means nothing to a user. */
  override readonly traits = ['equality'] as const;
  override readonly paramsSchema = undefined;
  override readonly enumRefusal =
    'An hstore is read as a new object each time, so no value read back is identical to an enum member. No enum can use it; use a text enum instead.';
  override factory(): (ctx: CodecInstanceContext) => HstoreCodec {
    const shared = new HstoreCodec(this, hstoreHstore);
    return () => shared;
  }
}

export const hstoreDescriptor = new HstoreDescriptor();

export const hstoreColumn = () =>
  column(hstoreDescriptor.factory(), hstoreDescriptor.codecId, undefined);

hstoreColumn satisfies ColumnHelperFor<HstoreDescriptor>;
hstoreColumn satisfies ColumnHelperForStrict<HstoreDescriptor>;

const codecDescriptorMap = { hstore: hstoreDescriptor } as const;

export type CodecTypes = ExtractCodecTypes<typeof codecDescriptorMap>;

export const codecDescriptors = definePostgresCodecs(Object.values(codecDescriptorMap));
