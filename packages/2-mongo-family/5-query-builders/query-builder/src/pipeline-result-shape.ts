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
 * The shape of a field before `$addFields` writes to `path` inside it, for a document that the stage can create on the way: in a document that may be missing, the other fields may be missing too. A list keeps its shape, also when it may be missing: the read then refuses the one document that MongoDB creates in its place, because the row type says that it is a list. ADR 356.
 */
function shapeBeforePartialWrite(shape: MongoFieldShape, path: readonly string[]): MongoFieldShape {
  const [key, ...rest] = path;
  if (key === undefined) return shape;
  if (shape.kind === 'array') {
    return { ...shape, element: shapeBeforePartialWrite(shape.element, path) };
  }
  if (shape.kind !== 'document') return shape;
  const fields = Object.entries(shape.fields).map(([name, stored]) => {
    const field = shape.nullable ? allowingMissing(stored) : stored;
    return [name, name === key ? shapeBeforePartialWrite(field, rest) : field] as const;
  });
  return { ...shape, fields: Object.fromEntries(fields) };
}

/** The shape of a field after `$addFields` wrote `written` to `path` inside it. MongoDB changes only that part of a document, or of each document in a list, so what is stored beside the path keeps its shape. */
function shapeAfterPartialWrite(
  shape: MongoFieldShape,
  path: readonly string[],
  written: MongoFieldShape,
): MongoFieldShape {
  const [key, ...rest] = path;
  if (key === undefined) return written;
  if (shape.kind === 'array') {
    return { ...shape, element: shapeAfterPartialWrite(shape.element, path, written) };
  }
  if (shape.kind !== 'document') return shape;
  const field = Object.hasOwn(shape.fields, key) ? shape.fields[key] : undefined;
  return {
    ...shape,
    fields: {
      ...shape.fields,
      [key]: shapeAfterPartialWrite(field ?? unknownShape, rest, written),
    },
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
  const writes = Object.entries(stage.fields).map(([key, expr]) => {
    const [name = key, ...path] = key.split('.');
    return { name, path, written: shapeForExpr(currentShape, expr) };
  });
  // First for all writes, so that no write changes the shape of a value that the same stage wrote.
  for (const { name, path } of writes) {
    fields[name] = shapeBeforePartialWrite(fields[name] ?? unknownShape, path);
  }
  for (const { name, path, written } of writes) {
    fields[name] = shapeAfterPartialWrite(fields[name] ?? unknownShape, path, written);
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
