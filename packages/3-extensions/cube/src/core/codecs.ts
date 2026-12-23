import {
  type CodecCallContext,
  CodecImpl,
  type CodecInstanceContext,
  type ColumnHelperFor,
  type ColumnHelperForStrict,
  column,
  type DataTypeValue,
} from '@internal/framework-components/codec';
import {
  CastExpr,
  type ExtractCodecTypes,
  type ProjectionExpr,
} from '@internal/sql-relational-core/ast';
import {
  definePostgresCodecs,
  PostgresCodecDescriptor,
} from '@internal/target-postgres/codec-descriptor';
import { CUBE_CODEC_ID } from './constants';
import { type Cube, formatCube } from './cube-text';
import { cubeCube, readCube } from './data-types';

type CubeTraits = readonly ['equality', 'order'];

export class CubeCodec extends CodecImpl<typeof CUBE_CODEC_ID, CubeTraits, string, Cube> {
  async toWire(value: Cube, _ctx: CodecCallContext): Promise<string> {
    return formatCube(value);
  }
  async fromWire(wire: string, _ctx: CodecCallContext): Promise<Cube> {
    return readCube(wire);
  }
  fromDataTypeValue(value: DataTypeValue<string>): Cube {
    return readCube(value.value);
  }
  toDataTypeValue(input: Cube): DataTypeValue {
    return this.dataTypeValueOf(formatCube(input));
  }
}

/** Cubes compare equal by their lower and upper coordinates and order by them, as PostgreSQL's B-tree operators on cube do. */
export class CubeDescriptor extends PostgresCodecDescriptor<void> {
  protected override jsonProjection(expression: ProjectionExpr): ProjectionExpr {
    return CastExpr.as(expression, 'text');
  }
  override readonly dataType = cubeCube.id;
  override readonly jsonType = 'string' as const;
  override readonly codecId = CUBE_CODEC_ID;
  override readonly traits = ['equality', 'order'] as const;
  override readonly paramsSchema = undefined;
  override readonly enumRefusal =
    'A cube reads back as a new array or object, so it never equals an enum member. Use a text enum.';
  override factory(): (ctx: CodecInstanceContext) => CubeCodec {
    return () => new CubeCodec(this, cubeCube);
  }
}

export const cubeDescriptor = new CubeDescriptor();

export const cubeColumn = () => column(cubeDescriptor.factory(), cubeDescriptor.codecId, undefined);

cubeColumn satisfies ColumnHelperFor<CubeDescriptor>;
cubeColumn satisfies ColumnHelperForStrict<CubeDescriptor>;

const codecDescriptorMap = {
  cube: cubeDescriptor,
} as const;

export type CodecTypes = ExtractCodecTypes<typeof codecDescriptorMap>;

export const codecDescriptors = definePostgresCodecs(Object.values(codecDescriptorMap));
