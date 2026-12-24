import { type CrossReference, crossRef } from '@internal/contract/types';
import type { MongoContract } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import { mongoOrm } from '../src/mongo-orm';
import { refuseVariantRoots } from '../src/refuse-variant-roots';

const stored = { fields: {}, relations: {}, storage: { collection: 'tasks', fields: {} } };

function contractWith(
  roots: Record<string, CrossReference>,
  variants: Record<string, CrossReference> = { bug: crossRef('Bug') },
): MongoContract {
  const models = {
    Task: { ...stored, variants },
    Bug: { ...stored, base: crossRef('Task') },
    Stray: { ...stored, base: crossRef('Missing') },
  };
  return { roots, domain: { namespaces: { unbound: { models } } } } as unknown as MongoContract;
}

describe('refuseVariantRoots', () => {
  it('accepts roots that name root models, whatever the roots are called', () => {
    expect(() => refuseVariantRoots(contractWith({ tasks: crossRef('Task') }))).not.toThrow();
  });

  it('leaves a root that names no model to the contract validation', () => {
    expect(() =>
      refuseVariantRoots(contractWith({ toString: crossRef('toString') })),
    ).not.toThrow();
  });

  it('refuses each root that names a variant, with the call to use instead', () => {
    const contract = contractWith({
      tasks: crossRef('Task'),
      bugs: crossRef('Bug'),
      strays: crossRef('Stray'),
    });

    expect(() => refuseVariantRoots(contract)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          'The contract\'s roots name variants, and a variant has no entry of its own in db.orm: "bugs" names "Bug", use db.orm.Task.variant(\'bug\'); "strays" names "Stray", use db.orm.Missing.variant(…). Remove roots from the contract\'s source, and emit it again.',
        meta: { roots: ['bugs', 'strays'] },
      }),
    );
  });

  it('does not guess the value of a variant its base does not list', () => {
    expect(() => refuseVariantRoots(contractWith({ bugs: crossRef('Bug') }, {}))).toThrow(
      'use db.orm.Task.variant(…)',
    );
  });

  it('runs when mongoOrm() builds the client', () => {
    const context = {
      contract: contractWith({ bugs: crossRef('Bug') }),
      codecs: { get: () => undefined, has: () => false },
      applyMutationDefaults: () => [],
    };

    expect(() => mongoOrm({ context, runtime: {} as never })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        meta: { roots: ['bugs'] },
      }),
    );
  });
});
