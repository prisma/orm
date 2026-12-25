import type {
  IdConstraint,
  ModelAttributesSpec,
  RelationBuilder,
  RelationState,
  ScalarFieldBuilder,
  SqlStageSpec,
} from './contract-dsl';

/** An authored model with its names resolved. */
export type RuntimeModelSpec = {
  readonly modelName: string;
  /** The table the model is stored in, or the view it is read from. */
  readonly sourceName: string;
  readonly sourceKind: 'table' | 'view';
  readonly namespace: string | undefined;
  readonly fieldBuilders: Record<string, ScalarFieldBuilder>;
  readonly fieldToColumn: Record<string, string>;
  readonly relations: Record<string, RelationBuilder<RelationState>>;
  readonly attributesSpec: ModelAttributesSpec | undefined;
  readonly sqlSpec: SqlStageSpec | undefined;
  readonly idConstraint: IdConstraint | undefined;
};
