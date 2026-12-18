import { contractFromJson } from '@internal/postgres/static';
import { describe, expect, it } from 'vitest';
import supabase from '../src/runtime/supabase';
import type { Contract } from './fixtures/example-app/contract';
import contractJson from './fixtures/example-app/contract.json' with { type: 'json' };

const contract = contractFromJson<Contract>(contractJson);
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
