import type { CodecCallContext } from '@internal/framework-components/codec';
import type { MongoCodecRegistry } from '@internal/mongo-codec';
import { structuralLowerFilter, structuralLowerStage } from '@internal/mongo-lowering';
import {
  type MongoAggExpr,
  MongoExprFilter,
  type MongoFilterExpr,
  type MongoPipelineStage,
} from '@internal/mongo-query-ast/execution';
import type { Document } from '@internal/mongo-value';
import { resolveDraftDoc } from './resolve-value';

export function lowerAggExpr(expr: MongoAggExpr): unknown {
  return structuralLowerFilter(MongoExprFilter.of(expr))['$expr'];
}

export async function lowerFilter(
  filter: MongoFilterExpr,
  codecs: MongoCodecRegistry,
  ctx: CodecCallContext,
): Promise<Document> {
  return resolveDraftDoc(structuralLowerFilter(filter), codecs, ctx);
}

export async function lowerStage(
  stage: MongoPipelineStage,
  codecs: MongoCodecRegistry,
  ctx: CodecCallContext,
): Promise<Record<string, unknown>> {
  return resolveDraftDoc(structuralLowerStage(stage), codecs, ctx);
}

export async function lowerPipeline(
  stages: ReadonlyArray<MongoPipelineStage>,
  codecs: MongoCodecRegistry,
  ctx: CodecCallContext,
): Promise<Array<Record<string, unknown>>> {
  return Promise.all(stages.map((stage) => lowerStage(stage, codecs, ctx)));
}
