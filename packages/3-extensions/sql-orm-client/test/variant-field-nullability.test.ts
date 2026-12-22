import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import type { Contract } from './fixtures/polymorphism/generated/contract';
import contractJson from './fixtures/polymorphism/generated/contract.json' with { type: 'json' };
import { buildTestContextFromContract } from './helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = buildTestContextFromContract(contract);

describe('a field of a variant in a callback', () => {
  it('has the nullability the variant declares, not that of its column', () => {
    const tables = (model: string) => createCollectionTables(contract, 'public', model);
    const bug = createModelAccessor(context, 'public', 'Task', tables('Task'), 'bug');
    const feature = createModelAccessor(context, 'public', 'Task', tables('Task'), 'feature');
    const regular = createModelAccessor(context, 'public', 'User', tables('User'), 'regular');
    expect({
      severity: bug.severity.returnType.nullable,
      severityLike: bug.severity.like('%h%').returnType.nullable,
      baseRequired: bug.title.returnType.nullable,
      baseOptional: bug.projectId.returnType.nullable,
      ownTable: feature.priority.returnType.nullable,
      optional: regular.plan.returnType.nullable,
    }).toEqual({
      severity: false,
      severityLike: false,
      baseRequired: false,
      baseOptional: true,
      ownTable: false,
      optional: true,
    });
  });
});
