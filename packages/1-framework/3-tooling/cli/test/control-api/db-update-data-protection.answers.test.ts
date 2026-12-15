import type { NamedRef } from '@internal/migration-tools/refs';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanQuestion } from '../../src/control-api/statements/plan-questions';
import {
  ACCESS_FORBIDDEN,
  DATA_LOSS_FORBIDDEN,
  DESTINATION_HASH,
  DISABLE_RLS,
  removeTempDirs,
  update,
} from './db-update-data-protection-fixtures';

afterEach(removeTempDirs);

describe('executeDbUpdate, a plan made again after a question is answered', () => {
  it('refuses an access change that only the plan made after an interactive rename holds', async () => {
    const { result, executed } = await update({
      policies: ACCESS_FORBIDDEN,
      renameChangesAccess: true,
      answerLossWithRename: 'Profile:User',
    });

    expect({
      meta: result.ok ? undefined : result.failure.toEnvelope().meta,
      executed,
    }).toEqual({
      meta: {
        spaceId: 'app',
        command: 'db update',
        settings: [{ setting: 'accessWidening', level: 'access-widening-forbidden' }],
        operations: [
          {
            setting: 'accessWidening',
            spaceId: 'app',
            operationId: DISABLE_RLS.id,
            subject: 'User',
            label: DISABLE_RLS.label,
          },
        ],
      },
      executed: 0,
    });
  });
});

describe('executeDbUpdate, --rename under data-loss-permitted', () => {
  it('applies the rename rather than deleting the subject', async () => {
    const { result, executed } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      statements: [{ verb: 'rename', text: 'Profile:User' }],
    });

    expect({
      statements: result.ok ? result.value.appliedStatements?.map(({ verb }) => verb) : result,
      executed,
    }).toEqual({ statements: ['rename'], executed: 1 });
  });
});

describe('executeDbUpdate --dry-run under permitted', () => {
  it('names the permitted settings, about whose operations an apply asks nothing', async () => {
    const { result } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      mode: 'plan',
      changesAccess: true,
    });

    expect(result.ok ? result.value.permitted : result.failure).toEqual(['dataLoss']);
  });
});

describe('executeDbUpdate, one setting permitted beside the other', () => {
  const askedVerbs = (asked: readonly (readonly PlanQuestion[])[]) =>
    asked.map((questions) =>
      questions.map(({ verbs }) => (verbs.includes('allow') ? 'allow' : 'delete')),
    );

  it('still asks about the access change when only data loss is permitted', async () => {
    const { result, executed, asked } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      changesAccess: true,
    });

    expect({ ok: result.ok, executed, asked: askedVerbs(asked) }).toEqual({
      ok: true,
      executed: 1,
      asked: [['allow']],
    });
  });

  it('still asks about the loss when only access changes are permitted', async () => {
    const { result, executed, asked } = await update({
      policies: { dataProtection: { accessWidening: 'access-widening-permitted' } },
      changesAccess: true,
    });

    expect({ ok: result.ok, executed, asked: askedVerbs(asked) }).toEqual({
      ok: true,
      executed: 1,
      asked: [['delete']],
    });
  });
});

describe('executeDbUpdate --permit-policy-change, the permitted level', () => {
  const production = (dataLoss: 'data-loss-permitted' | 'data-loss-with-consent'): NamedRef => ({
    name: 'production',
    hash: DESTINATION_HASH,
    invariants: [],
    policies: { dataProtection: { dataLoss } },
  });

  it("asks nothing when the ref's level is permitted, whatever the signature records", async () => {
    const { result, executed, asked } = await update({
      policies: DATA_LOSS_FORBIDDEN,
      ref: production('data-loss-permitted'),
      permitPolicyChange: true,
    });

    expect({ ok: result.ok, executed, asked }).toEqual({ ok: true, executed: 1, asked: [[]] });
  });

  it("asks when the ref's level is with-consent, though the signature records permitted", async () => {
    const { asked } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      ref: production('data-loss-with-consent'),
      permitPolicyChange: true,
    });

    expect(asked.map((questions) => questions.length)).toEqual([1]);
  });
});

describe('executeDbUpdate apply under permitted', () => {
  it('names the permitted settings, which answered without asking', async () => {
    const { result } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
    });

    expect(
      result.ok
        ? {
            permitted: result.value.permitted,
            statements: result.value.appliedStatements.map(({ verb }) => verb),
          }
        : result.failure,
    ).toEqual({ permitted: ['dataLoss'], statements: ['delete'] });
  });
});
