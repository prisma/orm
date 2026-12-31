import type {
  MongoAggExpr,
  MongoFieldShape,
  MongoPipelineStage,
  MongoResultShape,
} from '@internal/mongo-query-ast/execution';
import {
  freezeMongoResultShape,
  MongoAddFieldsStage,
  MongoAggFieldRef,
  MongoProjectStage,
} from '@internal/mongo-query-ast/execution';

const identityStageKinds = new Set(['match', 'sort', 'limit', 'skip', 'sample', 'vectorSearch']);

const unknownShape: MongoFieldShape = { kind: 'unknown' as const };

function fieldShapeAtPath(shape: MongoResultShape, path: string): MongoFieldShape {
  if (shape.kind !== 'document' || path.includes('.')) {
    return unknownShape;
  }
  return shape.fields[path] ?? unknownShape;
}

/** `shape` for a position that the stage can have created: a value that is missing there is no fault of the stored document. */
function allowingMissing(shape: MongoFieldShape): MongoFieldShape {
  return shape.kind === 'unknown' || (shape.kind === 'array' && shape.whenMissing !== undefined)
    ? shape
    : { ...shape, nullable: true };
}

/**
 * The shape of a field after `$addFields` wrote `written` to `path` inside it. MongoDB changes only that part of a document, or of each document in a list, and creates one document where nothing is stored. So what is stored beside the path keeps its shape. In a document that may be missing, the other fields may be missing too. A list that may be missing has no shape any more, because none describes a list or the one document in its place. ADR 356.
 */
function shapeAfterPartialWrite(
  shape: MongoFieldShape,
  path: readonly string[],
  written: MongoFieldShape,
): MongoFieldShape {
  const [key, ...rest] = path;
  if (key === undefined) return written;
  if (shape.kind === 'array') {
    return shape.nullable || shape.whenMissing !== undefined
      ? unknownShape
      : { ...shape, element: shapeAfterPartialWrite(shape.element, path, written) };
  }
  if (shape.kind !== 'document') return shape;
  const fields = shape.nullable
    ? Object.fromEntries(
        Object.entries(shape.fields).map(([name, field]) => [name, allowingMissing(field)]),
      )
    : shape.fields;
  const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
  return {
    ...shape,
    fields: { ...fields, [key]: shapeAfterPartialWrite(field ?? unknownShape, rest, written) },
  };
}

function shapeForExpr(currentShape: MongoResultShape, expr: MongoAggExpr): MongoFieldShape {
  if (expr instanceof MongoAggFieldRef) {
    return fieldShapeAtPath(currentShape, expr.path);
  }
  return unknownShape;
}

function resultShapeAfterProject(
  currentShape: MongoResultShape,
  stage: MongoProjectStage,
): MongoResultShape {
  if (currentShape.kind !== 'document') {
    return { kind: 'unknown' as const };
  }
  const fields: Record<string, MongoFieldShape> = {};
  for (const [key, value] of Object.entries(stage.projection)) {
    if (value === 0) {
      continue;
    }
    const dot = key.indexOf('.');
    if (dot !== -1) {
      // The row type has only the dotted key, and not the document that MongoDB returns it in.
      fields[key.slice(0, dot)] = unknownShape;
      continue;
    }
    fields[key] =
      value === 1 ? (currentShape.fields[key] ?? unknownShape) : shapeForExpr(currentShape, value);
  }
  if (!Object.hasOwn(stage.projection, '_id') && currentShape.fields['_id']) {
    fields['_id'] = currentShape.fields['_id'];
  }
  return freezeMongoResultShape({ kind: 'document' as const, fields });
}

function resultShapeAfterAddFields(
  currentShape: MongoResultShape,
  stage: MongoAddFieldsStage,
): MongoResultShape {
  if (currentShape.kind !== 'document') {
    return { kind: 'unknown' as const };
  }
  const fields: Record<string, MongoFieldShape> = { ...currentShape.fields };
  for (const [key, expr] of Object.entries(stage.fields)) {
    const [name = key, ...path] = key.split('.');
    fields[name] = shapeAfterPartialWrite(
      fields[name] ?? unknownShape,
      path,
      shapeForExpr(currentShape, expr),
    );
  }
  return freezeMongoResultShape({ kind: 'document' as const, fields });
}

export function computePipelineResultShape(
  stages: ReadonlyArray<MongoPipelineStage>,
  startShape: MongoResultShape,
): MongoResultShape {
  let shape = startShape;
  for (const stage of stages) {
    if (shape.kind === 'unknown') {
      return { kind: 'unknown' as const };
    }
    if (identityStageKinds.has(stage.kind)) {
      continue;
    }
    if (stage instanceof MongoProjectStage) {
      shape = resultShapeAfterProject(shape, stage);
      continue;
    }
    if (stage instanceof MongoAddFieldsStage) {
      shape = resultShapeAfterAddFields(shape, stage);
      continue;
    }
    return { kind: 'unknown' as const };
  }
  return shape;
}
