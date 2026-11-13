import { describe, expect, it } from 'vitest';
import { buildNextSteps } from '../../../src/commands/init/output';
import { buildInitNextActions } from '../../../src/orm/init-blocks';

const NO_DATABASE_STEP = 'No database yet? Run `acmedb create` and set DATABASE_URL to its output.';

const scaffolded = {
  target: 'prisma-orm-acmedb',
  packagesInstalled: 'installed',
  contractEmitted: true,
  emitCommand: 'prisma contract emit',
  schemaPath: 'src/prisma/contract.prisma',
  prisma7: null,
} as const;

describe('init next steps for a project with no database yet', () => {
  it("prints the target package's sentence right after the DATABASE_URL step", () => {
    const steps = buildNextSteps({ ...scaffolded, noDatabaseStep: NO_DATABASE_STEP });

    expect(steps[0]).toBe('1. Set DATABASE_URL in your environment (export it or add it to .env).');
    expect(steps[1]).toBe(`2. ${NO_DATABASE_STEP}`);
    expect(steps).toHaveLength(5);
  });

  it('keeps the sentence when the install was skipped and the contract is not emitted', () => {
    const steps = buildNextSteps({
      ...scaffolded,
      noDatabaseStep: NO_DATABASE_STEP,
      packagesInstalled: 'skipped',
      contractEmitted: false,
    });

    expect(steps[1]).toMatch(/^2\. Set DATABASE_URL/);
    expect(steps[2]).toBe(`3. ${NO_DATABASE_STEP}`);
  });

  it('adds no step for a target package that gives no sentence', () => {
    const steps = buildNextSteps(scaffolded);

    expect(steps).toHaveLength(4);
    expect(steps[1]).toMatch(/^2\. Edit your schema/);
  });

  it('leaves the sentence out of the Prisma 7 transition steps', () => {
    const steps = buildNextSteps({
      ...scaffolded,
      noDatabaseStep: NO_DATABASE_STEP,
      prisma7: { packagesMoved: [], clientMoved: false },
    });

    expect(steps.join('\n')).not.toContain(NO_DATABASE_STEP);
  });
});

describe('init typed next actions for a project with no database yet', () => {
  const inputs = { contractEmitted: true, schemaPath: 'src/prisma/contract.prisma' } as const;

  it("offers the target package's sentence as a choice right after the DATABASE_URL action", () => {
    const actions = buildInitNextActions({
      ...inputs,
      prisma7: null,
      noDatabaseStep: NO_DATABASE_STEP,
    });

    expect(actions[0]).toMatchObject({ label: expect.stringContaining('Set DATABASE_URL') });
    expect(actions[1]).toEqual({ kind: 'user-choice', label: NO_DATABASE_STEP });
  });

  it('never turns the sentence into a command for an agent to run', () => {
    const actions = buildInitNextActions({
      ...inputs,
      prisma7: null,
      noDatabaseStep: NO_DATABASE_STEP,
    });

    expect(actions.filter((action) => action.kind === 'run-command')).toEqual([
      expect.objectContaining({ command: 'prisma init' }),
    ]);
  });

  it('adds no action without a sentence, and none on the Prisma 7 path', () => {
    const without = buildInitNextActions({ ...inputs, prisma7: null });
    const prisma7 = buildInitNextActions({
      ...inputs,
      prisma7: { clientMoved: false },
      noDatabaseStep: NO_DATABASE_STEP,
    });

    expect(JSON.stringify([...without, ...prisma7])).not.toContain(NO_DATABASE_STEP);
  });
});
