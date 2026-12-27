import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mapIntegrityViolations } from '../../src/control-api/operations/contract-space-aggregate-loader';
import { integrityViolationToCheckFailure } from '../../src/utils/integrity-violation-to-check-failure';

const HEAD = 'e'.repeat(64);

describe('mapIntegrityViolations', () => {
  it('emits union kinds in meta.violations for contractUnreadable', () => {
    const error = mapIntegrityViolations(
      [
        {
          kind: 'contractUnreadable',
          spaceId: 'ext',
          detail: 'invalid json',
          hash: HEAD,
        },
      ],
      'migrations',
    );
    expect(error?.meta?.['violations']).toEqual([
      { kind: 'contractUnreadable', spaceId: 'ext', detail: 'invalid json', hash: HEAD },
    ]);
  });

  it('advises writing an extension head snapshot again from the installed extension, after deleting it', () => {
    const error = mapIntegrityViolations(
      [{ kind: 'contractUnreadable', spaceId: 'ext', detail: 'zzz must be removed', hash: HEAD }],
      join(process.cwd(), 'migrations'),
    );
    expect(error?.fix).toBe(
      `If the file was edited by hand, restore it from version control. Or delete migrations/snapshots/${HEAD} and run \`{bin} contract emit\`, which emits contract.json from the contract source and writes the snapshot again from the installed extension.`,
    );
  });

  it('points migration check at the extension head snapshot it could not read, with the advice that writes it again', () => {
    const failure = integrityViolationToCheckFailure(
      { kind: 'contractUnreadable', spaceId: 'ext', detail: 'zzz must be removed', hash: HEAD },
      '/work/migrations',
      '/work',
    );
    expect(failure).toEqual({
      space: 'ext',
      code: 'MIGRATION.CHECK_CONTRACT_UNREADABLE',
      where: `migrations/snapshots/${HEAD}/contract.json`,
      why: 'The head contract snapshot of space "ext" is unreadable: zzz must be removed',
      nextActions: [
        {
          kind: 'user-choice',
          label: 'If the file was edited by hand, restore it from version control',
        },
        {
          kind: 'run-command',
          label: `Or delete migrations/snapshots/${HEAD} and run this command, which emits contract.json from the contract source and writes the snapshot again from the installed extension`,
          command: '{bin} contract emit',
        },
      ],
    });
  });

  it('emits union kinds in meta.violations for structural hashMismatch', () => {
    const error = mapIntegrityViolations(
      [
        {
          kind: 'hashMismatch',
          spaceId: 'app',
          dirName: '20260101T0000_init',
          stored: 'old',
          computed: 'new',
        },
      ],
      'migrations',
    );
    expect(error?.meta?.['violations']).toEqual([
      {
        kind: 'hashMismatch',
        spaceId: 'app',
        dirName: '20260101T0000_init',
        stored: 'old',
        computed: 'new',
      },
    ]);
  });

  it('reports an unreadable ref as an invalid ref file, naming the file and the bad field', () => {
    const error = mapIntegrityViolations(
      [
        {
          kind: 'refUnreadable',
          spaceId: 'app',
          refName: 'production',
          path: 'migrations/app/refs/production.json',
          detail: 'policies.change[0] must be "migrate" or "reconcile" (was "migrat")',
          policyIssues: [
            { path: 'change[0]', problem: 'must be "migrate" or "reconcile" (was "migrat")' },
          ],
        },
      ],
      'migrations',
    );
    expect({
      code: error?.code,
      why: error?.why,
      nextActions: error?.nextActions,
      meta: error?.meta,
    }).toEqual({
      code: 'MIGRATION.INVALID_REF_FILE',
      nextActions: [
        { kind: 'user-choice', label: 'Set policies.change[0] to "migrate" or "reconcile".' },
      ],
      why: 'Ref file at "migrations/app/refs/production.json" is invalid: policies.change[0] must be "migrate" or "reconcile" (was "migrat")',
      meta: {
        path: 'migrations/app/refs/production.json',
        reason: 'policies.change[0] must be "migrate" or "reconcile" (was "migrat")',
      },
    });
  });

  it('interpolates the configured migrations dir into layout violation text', () => {
    const error = mapIntegrityViolations(
      [{ kind: 'orphanSpaceDir', spaceId: 'seeds' }],
      'migrations-postgres',
      new Set(),
    );
    expect(error?.why).toContain('migrations-postgres/');
    expect(error?.fix).toBe(
      "`migrations-postgres/seeds/` is not one of Prisma's folders: Prisma treats every folder under `migrations-postgres/` as belonging to an extension. Move it out of `migrations-postgres/`.",
    );
    expect(error?.why).not.toContain('`migrations/`');
  });

  describe('a folder of a space no extension declares', () => {
    let migrationsDir: string;

    beforeEach(async () => {
      migrationsDir = await mkdtemp(join(tmpdir(), 'map-integrity-pinned-'));
      await mkdir(join(migrationsDir, 'pgvector', 'refs'), { recursive: true });
      await writeFile(join(migrationsDir, 'pgvector', 'refs', 'head.json'), '{}');
      await mkdir(join(migrationsDir, 'seeds'), { recursive: true });
    });

    afterEach(async () => {
      await rm(migrationsDir, { recursive: true, force: true });
    });

    it('says contract emit removes one that holds a head ref, and to move any other by hand', () => {
      const error = mapIntegrityViolations(
        [
          { kind: 'orphanSpaceDir', spaceId: 'pgvector' },
          { kind: 'orphanSpaceDir', spaceId: 'seeds' },
        ],
        migrationsDir,
        new Set(),
      );
      expect(error?.fix).toBe(
        `\`${migrationsDir}/pgvector/\` belongs to an extension that is no longer in \`extensions\` ("pgvector"). Run \`{bin} contract emit\` in your project and commit the deletion, or add the extension back. \`${migrationsDir}/seeds/\` is not one of Prisma's folders: Prisma treats every folder under \`${migrationsDir}/\` as belonging to an extension. Move it out of \`${migrationsDir}/\`.`,
      );
    });

    it('says an extension still in `extensions` no longer keeps its own migrations, without saying to add it back', () => {
      const error = mapIntegrityViolations(
        [{ kind: 'orphanSpaceDir', spaceId: 'pgvector' }],
        migrationsDir,
        new Set(['pgvector']),
      );
      const check = integrityViolationToCheckFailure(
        { kind: 'orphanSpaceDir', spaceId: 'pgvector' },
        migrationsDir,
        migrationsDir,
        new Set(['pgvector']),
      );
      expect({ fix: error?.fix, why: check.why, actions: check.nextActions.length }).toEqual({
        fix: `\`${migrationsDir}/pgvector/\` was written by \`{bin} contract emit\` for extension "pgvector", whose package no longer keeps its own migrations. Run \`{bin} contract emit\` in your project to delete it, and commit the deletion.`,
        why: 'pgvector holds files `{bin} contract emit` wrote for extension "pgvector", whose package no longer keeps its own migrations.',
        actions: 1,
      });
    });

    it('gives migration check the same two remedies', () => {
      const actions = (spaceId: string) =>
        integrityViolationToCheckFailure(
          { kind: 'orphanSpaceDir', spaceId },
          migrationsDir,
          migrationsDir,
          new Set(),
        ).nextActions;
      expect({ pinned: actions('pgvector'), other: actions('seeds') }).toMatchObject({
        pinned: [
          {
            label: 'Run `{bin} contract emit` to delete it, then commit the deletion',
            command: '{bin} contract emit',
          },
          {},
        ],
        other: [{ label: 'Move the folder out of the migrations folder, or remove it' }],
      });
    });
  });

  it('names the commands that write a declared pack space when its directory is missing', () => {
    const error = mapIntegrityViolations(
      [{ kind: 'declaredButUnmigrated', spaceId: 'pgvector' }],
      'migrations',
    );
    expect(error?.fix).toBe(
      'Run `{bin} contract emit` to write the pinned files of each declared extension pack under `migrations/<space>/`.',
    );
  });

  it('names both remedies when one space is orphaned and another is missing', () => {
    const error = mapIntegrityViolations(
      [
        { kind: 'orphanSpaceDir', spaceId: 'old' },
        { kind: 'declaredButUnmigrated', spaceId: 'pgvector' },
      ],
      'migrations',
      new Set(),
    );
    expect(error?.fix).toBe(
      "Run `{bin} contract emit` to write the pinned files of each declared extension pack under `migrations/<space>/`. `migrations/old/` is not one of Prisma's folders: Prisma treats every folder under `migrations/` as belonging to an extension. Move it out of `migrations/`.",
    );
  });

  it('interpolates the configured migrations dir into structural violation fix text', () => {
    const error = mapIntegrityViolations(
      [
        {
          kind: 'hashMismatch',
          spaceId: 'app',
          dirName: '20260101T0000_init',
          stored: 'old',
          computed: 'new',
        },
      ],
      'migrations-postgres',
    );
    expect(error?.fix).toContain('migrations-postgres');
    expect(error?.fix).not.toContain('`migrations/`');
  });
});
