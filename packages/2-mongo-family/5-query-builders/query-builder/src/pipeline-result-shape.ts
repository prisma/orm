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

type DocumentResultShape = Extract<MongoResultShape, { kind: 'document' }>;
type VariantShapes = NonNullable<DocumentResultShape['variants']>;

function fieldShapeAtPath(
  fields: Readonly<Record<string, MongoFieldShape>>,
  path: string,
): MongoFieldShape {
  if (path.includes('.')) {
    return unknownShape;
  }
  return fields[path] ?? unknownShape;
}

function shapeForExpr(
  fields: Readonly<Record<string, MongoFieldShape>>,
  expr: MongoAggExpr,
): MongoFieldShape {
  if (expr instanceof MongoAggFieldRef) {
    return fieldShapeAtPath(fields, expr.path);
  }
  return unknownShape;
}

function fieldsAfterProject(
  currentFields: Readonly<Record<string, MongoFieldShape>>,
  stage: MongoProjectStage,
): Record<string, MongoFieldShape> {
  const fields: Record<string, MongoFieldShape> = {};
  for (const [key, value] of Object.entries(stage.projection)) {
    if (value === 0) {
      continue;
    }
    if (value === 1) {
      fields[key] = currentFields[key] ?? unknownShape;
      continue;
    }
    fields[key] = shapeForExpr(currentFields, value);
  }
  if (!Object.hasOwn(stage.projection, '_id') && currentFields['_id']) {
    fields['_id'] = currentFields['_id'];
  }
  return fields;
}

function fieldsAfterAddFields(
  currentFields: Readonly<Record<string, MongoFieldShape>>,
  stage: MongoAddFieldsStage,
): Record<string, MongoFieldShape> {
  const fields: Record<string, MongoFieldShape> = { ...currentFields };
  for (const [key, expr] of Object.entries(stage.fields)) {
    const dot = key.indexOf('.');
    if (dot !== -1) {
      fields[key.slice(0, dot)] = unknownShape;
      continue;
    }
    fields[key] = shapeForExpr(currentFields, expr);
  }
  return fields;
}

function projectReplacesDiscriminator(
  stage: MongoProjectStage,
  discriminatorField: string,
): boolean {
  if (!Object.hasOwn(stage.projection, discriminatorField)) return false;
  const value = stage.projection[discriminatorField];
  if (value === 0 || value === 1) return false;
  return !(value instanceof MongoAggFieldRef && value.path === discriminatorField);
}

function addFieldsReplacesDiscriminator(
  stage: MongoAddFieldsStage,
  discriminatorField: string,
): boolean {
  if (!Object.hasOwn(stage.fields, discriminatorField)) return false;
  const expr = stage.fields[discriminatorField];
  return !(expr instanceof MongoAggFieldRef && expr.path === discriminatorField);
}

function transformResultShape(
  currentShape: DocumentResultShape,
  transform: (fields: Readonly<Record<string, MongoFieldShape>>) => Record<string, MongoFieldShape>,
  keepVariants: boolean,
): MongoResultShape {
  const variants: VariantShapes | undefined =
    currentShape.variants === undefined || !keepVariants
      ? undefined
      : {
          discriminatorField: currentShape.variants.discriminatorField,
          byValue: Object.fromEntries(
            Object.entries(currentShape.variants.byValue).map(([value, fields]) => [
              value,
              transform(fields),
            ]),
          ),
        };
  return freezeMongoResultShape({
    kind: 'document' as const,
    fields: transform(currentShape.fields),
    ...(variants === undefined ? {} : { variants }),
  });
}

function resultShapeAfterProject(
  currentShape: MongoResultShape,
  stage: MongoProjectStage,
): MongoResultShape {
  if (currentShape.kind !== 'document') {
    return { kind: 'unknown' as const };
  }
  const keepVariants =
    currentShape.variants === undefined ||
    !projectReplacesDiscriminator(stage, currentShape.variants.discriminatorField);
  return transformResultShape(
    currentShape,
    (fields) => fieldsAfterProject(fields, stage),
    keepVariants,
  );
}

function resultShapeAfterAddFields(
  currentShape: MongoResultShape,
  stage: MongoAddFieldsStage,
): MongoResultShape {
  if (currentShape.kind !== 'document') {
    return { kind: 'unknown' as const };
  }
  const keepVariants =
    currentShape.variants === undefined ||
    !addFieldsReplacesDiscriminator(stage, currentShape.variants.discriminatorField);
  return transformResultShape(
    currentShape,
    (fields) => fieldsAfterAddFields(fields, stage),
    keepVariants,
  );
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
