import { contractFromJson } from '@internal/postgres/static';
import { describe, expect, it } from 'vitest';
import supabase from '../src/runtime/supabase';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };
import type { Contract as VariantContract } from './fixtures/variant-relation/contract';
import variantContractJson from './fixtures/variant-relation/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
const variantContract = contractFromJson<VariantContract>(variantContractJson);
const jwtSecret = 'fixture-jwt-signing-input-not-a-real-credential';

describe('the emitted relation from Profile to Supabase auth.AuthUser', () => {
  it('cannot be included', async () => {
    const db = await supabase({ contract, jwtSecret });
    const profiles = db.asServiceRole().orm.public.Profile as unknown as {
      include(relation: string): unknown;
    };

    expect(() => profiles.include('user')).toThrow(
      expect.objectContaining({
        code: 'ORM.RELATION_OTHER_SPACE',
        meta: { model: 'Profile', relation: 'user', space: 'supabase' },
      }),
    );
    await db.close();
  });
});

describe("the emitted relation from the Bug variant of Task to Supabase's auth.AuthUser", () => {
  const ownerOtherSpace = {
    code: 'ORM.RELATION_OTHER_SPACE',
    meta: { model: 'Bug', relation: 'owner', space: 'supabase' },
  };

  async function bugs() {
    const db = await supabase({ contract: variantContract, jwtSecret });
    const tasks = db.asServiceRole().orm.public.Task as unknown as {
      variant(value: string): {
        include(relation: string): unknown;
        where(filter: (bug: Record<string, { some(): unknown }>) => unknown): unknown;
      };
    };
    return { db, bugs: tasks.variant('bug') };
  }

  it('cannot be included', async () => {
    const { db, bugs: collection } = await bugs();

    expect(() => collection.include('owner')).toThrow(expect.objectContaining(ownerOtherSpace));
    await db.close();
  });

  it('cannot be filtered through', async () => {
    const { db, bugs: collection } = await bugs();

    expect(() => collection.where((bug) => bug['owner']?.some())).toThrow(
      expect.objectContaining(ownerOtherSpace),
    );
    await db.close();
  });
});
