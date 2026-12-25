import type { DataType } from '@internal/framework-components/codec';
import type { ExtensionPackRef } from '@internal/framework-components/components';
import type {
  ControlFamilyDescriptor,
  ControlFamilyInstance,
  ControlStack,
} from '@internal/framework-components/control';
import type { EmissionSpi } from '@internal/framework-components/emission';
import { sqlCodecColumnLength } from '@internal/sql-contract/data-type';
import { sqlExpressionRegistration } from '@internal/sql-contract/family-wiring';
import { sqlEmission } from '@internal/sql-contract-emitter';
import {
  describeUnsupportedSqlAttribute,
  sqlAttributeSpecs,
  sqlAttributeSpecsBeside,
} from '@internal/sql-contract-psl/attribute-specs';
import { describeUnresolvedSqlType } from '@internal/sql-contract-psl/diagnostics';
import { sqlFamilyEntityTypes, sqlFamilyPslBlockDescriptors } from './authoring-entity-types';
import { sqlFamilyAuthoringTypes } from './authoring-types';
import { createSqlFamilyInstance, type SqlControlFamilyInstance } from './control-instance';
import { sqlFamilyGeneratorDescriptors, sqlFamilyGeneratorFunctions } from './generator-functions';

const sqlFamilyDescribeUnsupportedAttribute: unknown = describeUnsupportedSqlAttribute;
const sqlFamilyDescribeUnresolvedType: unknown = describeUnresolvedSqlType;

export class SqlFamilyDescriptor
  implements ControlFamilyDescriptor<'sql', SqlControlFamilyInstance>
{
  readonly kind = 'family' as const;
  readonly id = 'sql';
  readonly familyId = 'sql' as const;
  readonly version = '0.0.1';
  readonly emission: EmissionSpi = sqlEmission;
  readonly dataTypes: readonly DataType[] = sqlExpressionRegistration.dataTypes;
  readonly authoring = {
    type: sqlFamilyAuthoringTypes,
    entityTypes: sqlFamilyEntityTypes,
    pslBlockDescriptors: sqlFamilyPslBlockDescriptors,
    attributeSpecs: sqlAttributeSpecs,
    dataTypes: sqlExpressionRegistration.authoring.dataTypes,
  } as const;
  readonly generatorFunctions = sqlFamilyGeneratorFunctions;
  readonly controlMutationDefaults = {
    defaultFunctionRegistry: new Map(),
    generatorDescriptors: sqlFamilyGeneratorDescriptors,
  };
  readonly fieldLength: NonNullable<ControlFamilyDescriptor<'sql'>['fieldLength']> = (
    { codecId, typeParams },
    dataTypes,
  ) => sqlCodecColumnLength(dataTypes, codecId, typeParams);
  readonly pslDiagnostics = {
    describeUnsupportedAttribute: sqlFamilyDescribeUnsupportedAttribute,
    describeUnresolvedType: sqlFamilyDescribeUnresolvedType,
  } as const;

  create<TTargetId extends string>(
    stack: ControlStack<'sql', TTargetId>,
  ): SqlControlFamilyInstance {
    return createSqlFamilyInstance(stack);
  }
}

/**
 * The SQL family for a config with these extensions. An extension's own attribute takes the place of one that a later release of Prisma added under its name, such as `@@view`. Without such an extension it is `family` itself.
 *
 * `defineConfig` of a database package calls it. A config composed without it needs it for the editor.
 */
export function sqlFamilyFor<Instance extends ControlFamilyInstance<'sql', unknown>>(
  family: ControlFamilyDescriptor<'sql', Instance>,
  extensions: readonly Pick<ExtensionPackRef<string, string>, 'id' | 'authoring'>[],
): ControlFamilyDescriptor<'sql', Instance> {
  const own = family.authoring?.attributeSpecs;
  const attributeSpecs = own && sqlAttributeSpecsBeside(own, extensions);
  if (attributeSpecs === undefined || attributeSpecs === own) return family;
  return {
    ...family,
    authoring: { ...family.authoring, attributeSpecs },
    create: (stack) => family.create(stack),
  };
}
