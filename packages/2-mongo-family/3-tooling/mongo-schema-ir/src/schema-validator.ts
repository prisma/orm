import { freezeNode } from '@internal/framework-components/ir';
import { MongoSchemaIRNode } from './schema-node';
import type { MongoSchemaVisitor } from './visitor';

export interface MongoSchemaValidatorOptions {
  /** The validator's `$jsonSchema`. Empty for a validator that has none, since an empty schema accepts every document too. */
  readonly jsonSchema: Record<string, unknown>;
  /** Every condition of the validator beside `$jsonSchema`, such as an `$expr`. A contract holds none, so only a validator read from a database has them. */
  readonly otherConditions?: Readonly<Record<string, unknown>> | undefined;
  readonly validationLevel: 'strict' | 'moderate';
  readonly validationAction: 'error' | 'warn';
}

export class MongoSchemaValidator extends MongoSchemaIRNode {
  readonly nodeKind = 'validator' as const;
  /** Fixed sentinel: at most one validator exists per collection. */
  readonly id = 'validator';
  readonly jsonSchema: Record<string, unknown>;
  declare readonly otherConditions?: Readonly<Record<string, unknown>>;
  readonly validationLevel: 'strict' | 'moderate';
  readonly validationAction: 'error' | 'warn';

  constructor(options: MongoSchemaValidatorOptions) {
    super();
    this.jsonSchema = options.jsonSchema;
    if (options.otherConditions !== undefined && Object.keys(options.otherConditions).length > 0) {
      this.otherConditions = options.otherConditions;
    }
    this.validationLevel = options.validationLevel;
    this.validationAction = options.validationAction;
    freezeNode(this);
  }

  accept<R>(visitor: MongoSchemaVisitor<R>): R {
    return visitor.validator(this);
  }
}

/** The whole validator, as MongoDB takes it. */
export function validatorDocumentOf(
  validator: Pick<MongoSchemaValidator, 'jsonSchema' | 'otherConditions'>,
): Record<string, unknown> {
  const { jsonSchema, otherConditions } = validator;
  const onlyConditions = otherConditions !== undefined && Object.keys(jsonSchema).length === 0;
  return { ...(onlyConditions ? {} : { $jsonSchema: jsonSchema }), ...otherConditions };
}
