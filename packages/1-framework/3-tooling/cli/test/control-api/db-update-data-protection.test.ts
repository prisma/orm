import { afterEach, describe, expect, it } from 'vitest';
import { adviceText } from '../helpers/advice';
import {
  ACCESS_FORBIDDEN,
  DATA_LOSS_FORBIDDEN,
  DESTINATION_HASH,
  DISABLE_RLS,
  DROP_PROFILE,
  KEEP_DATA,
  removeTempDirs,
  update,
} from './db-update-data-protection-fixtures';

afterEach(removeTempDirs);

describe('executeDbUpdate, data-loss-forbidden', () => {
  it('refuses a plan that loses data, without asking, and runs nothing', async () => {
    const { result, executed, asked } = await update({ policies: DATA_LOSS_FORBIDDEN });

    expect({
      envelope: result.ok ? undefined : result.failure.toEnvelope(),
      executed,
      asked,
    }).toEqual({
      envelope: {
        ok: false,
        code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
        severity: 'error',
        summary: "This database's data protection policy forbids data loss",
        why: 'The database records dataLoss: data-loss-forbidden. Drop table Profile (Profile), in contract space "app".',
        nextActions: [{ kind: 'user-choice', label: KEEP_DATA }],
        meta: {
          spaceId: 'app',
          command: 'db update',
          settings: [{ setting: 'dataLoss', level: 'data-loss-forbidden' }],
          operations: [
            {
              setting: 'dataLoss',
              spaceId: 'app',
              operationId: DROP_PROFILE.id,
              subject: 'Profile',
              label: DROP_PROFILE.label,
              loss: 'drop',
            },
          ],
        },
      },
      executed: 0,
      asked: [],
    });
  });

  it.each([
    { name: 'acceptDataLoss', acceptDataLoss: true, statements: [] },
    { name: '--delete', statements: [{ verb: 'delete', text: 'Profile' }] as const },
  ])('refuses the loss even with $name', async ({ acceptDataLoss, statements }) => {
    const { result, executed } = await update({
      policies: DATA_LOSS_FORBIDDEN,
      statements,
      ...(acceptDataLoss === undefined ? {} : { acceptDataLoss }),
    });

    expect({ code: result.ok ? undefined : result.failure.code, executed }).toEqual({
      code: 'MIGRATION.DATA_PROTECTION_FORBIDS',
      executed: 0,
    });
  });

  it('refuses a dry run exactly as a real run', async () => {
    const { result } = await update({ policies: DATA_LOSS_FORBIDDEN, mode: 'plan' });

    expect(result.ok ? undefined : result.failure.code).toBe('MIGRATION.DATA_PROTECTION_FORBIDS');
  });

  it('prints a dry-run re-run after a refused dry run, though the invocation does not say it was one', async () => {
    const { result } = await update({ policies: DATA_LOSS_FORBIDDEN, mode: 'plan' });

    expect(result.ok ? undefined : adviceText(result.failure)).toContain(
      'run `{bin} db update --dry-run`',
    );
  });

  it('runs a plan whose loss a --rename answers', async () => {
    const { result, executed } = await update({
      policies: DATA_LOSS_FORBIDDEN,
      statements: [{ verb: 'rename', text: 'Profile:User' }],
    });

    expect({ ok: result.ok, executed }).toEqual({ ok: true, executed: 1 });
  });

  it("refuses under the ref's forbidden setting when the run consents to it", async () => {
    const { result, executed } = await update({
      ref: {
        name: 'production',
        hash: DESTINATION_HASH,
        invariants: [],
        policies: DATA_LOSS_FORBIDDEN,
      },
      permitPolicyChange: true,
    });

    expect({
      summary: result.ok ? undefined : result.failure.toEnvelope().summary,
      executed,
    }).toEqual({
      summary: 'production declares a data protection policy that forbids data loss',
      executed: 0,
    });
  });
});

describe('executeDbUpdate, access-widening-forbidden', () => {
  it('refuses a plan that changes access even with acceptAccessChanges', async () => {
    const { result, executed, asked } = await update({
      policies: ACCESS_FORBIDDEN,
      changesAccess: true,
      acceptDataLoss: true,
      acceptAccessChanges: true,
    });

    expect({
      meta: result.ok ? undefined : result.failure.toEnvelope().meta,
      executed,
      asked,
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
            subject: 'Profile',
            label: DISABLE_RLS.label,
          },
        ],
      },
      executed: 0,
      asked: [],
    });
  });
});

describe('executeDbUpdate, permitted', () => {
  it('applies every loss and access change without asking anyone', async () => {
    const { result, executed, asked } = await update({
      policies: {
        dataProtection: {
          dataLoss: 'data-loss-permitted',
          accessWidening: 'access-widening-permitted',
        },
      },
      changesAccess: true,
    });

    expect({ ok: result.ok, executed, asked }).toEqual({ ok: true, executed: 1, asked: [[]] });
  });

  it('accepts a --delete given anyway', async () => {
    const { result, executed } = await update({
      policies: { dataProtection: { dataLoss: 'data-loss-permitted' } },
      statements: [{ verb: 'delete', text: 'Profile' }],
    });

    expect({ ok: result.ok, executed }).toEqual({ ok: true, executed: 1 });
  });
});

describe('executeDbUpdate, with-consent', () => {
  it('asks about the loss and the access change', async () => {
    const { result, asked } = await update({ changesAccess: true });

    expect({
      ok: result.ok,
      asked: asked.map((questions) => questions.map(({ verbs }) => verbs.includes('allow'))),
    }).toEqual({ ok: true, asked: [[false, true]] });
  });
});
