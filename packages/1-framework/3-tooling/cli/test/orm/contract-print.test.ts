import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { InvariantError } from '@internal/utils/invariant-error';
import { ok } from '@internal/utils/result';
import { structuredError } from '@internal/utils/structured-error';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { erroredEnvelope } from '../helpers/envelope';
import { resultMatchingOutputSchema } from '../helpers/output-schema';
import {
  harness,
  harnessWithConfigIn,
  mocks,
  ormConfig,
  PSL,
  projectDir,
  useContractPrintDoubles,
  VALIDATED_CONTRACT,
} from './contract-print-support';

useContractPrintDoubles();

describe('contract print', () => {
  it('shows the contract in the terminal and writes no file when no --output is given', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(['contract', 'print'], {
      cwd: dir,
      isTty: { stdout: true, stderr: true },
    });

    expect(run.exitCode).toBe(0);
    expect(run.presented?.presentation.human).toEqual([
      { kind: 'summary', status: 'ok', text: [{ text: 'Contract printed as Prisma 8 PSL' }] },
      { kind: 'drawing', lines: ['model User {', '  id Int @id', '}'] },
    ]);
    expect(stripAnsi(run.stderr)).toContain('model User {');
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label:
          'Write the PSL to a file with --output <path>, then point contract in prisma.config.ts at that file',
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
    expect(await readdir(dir)).toEqual([]);
  });

  it('pipes the PSL alone to standard output with --format human', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--format', 'human'], {
      cwd: dir,
      isTty: { stdout: false, stderr: true },
    });

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe(PSL);
    expect(await readdir(dir)).toEqual([]);
  });

  it('pipes a backslash and a tab in the PSL unescaped, since the PSL is a document', async () => {
    const dir = await projectDir();
    const psl = 'model User {\n\tid Int @id\n\tpath String @default("C:\\\\dir")\n}\n';
    mocks.printPsl.mockReturnValue(psl);

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--format', 'human'], {
      cwd: dir,
      isTty: { stdout: false, stderr: true },
    });

    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe(psl);
  });

  it('declares in the command list that it prints a document', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--help', '--json'], {
      cwd: dir,
    });

    expect(run.envelope).toMatchObject({
      ok: true,
      result: {
        commands: [
          expect.objectContaining({ commandPath: 'contract print', printsDocument: true }),
        ],
      },
    });
  });

  it('carries the printed text in the JSON result when no --output is given', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(0);
    expect(resultMatchingOutputSchema('contract print', run.envelope)).toEqual({
      target: { familyId: 'sql', id: 'postgres' },
      psl: { text: PSL },
      sourcePaths: ['prisma/schema.prisma'],
      sourceSettings: {},
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it('settles as a completed envelope carrying the written path and the schema it read', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(resultMatchingOutputSchema('contract print', run.envelope)).toEqual({
      target: { familyId: 'sql', id: 'postgres' },
      psl: { path: 'generated/contract.prisma' },
      sourcePaths: ['prisma/schema.prisma'],
      sourceSettings: {},
    });
  });

  it('describes the written file as printed from the source it read', async () => {
    const dir = await projectDir();

    await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(mocks.printPsl).toHaveBeenCalledWith(
      { kind: 'psl-document' },
      expect.objectContaining({
        description: 'Printed from prisma/schema.prisma by `prisma contract print`.',
      }),
    );
    expect(await readFile(join(dir, 'generated', 'contract.prisma'), 'utf-8')).toBe(PSL);
  });

  it("prints the contract's required capabilities, and says to keep them in one place", async () => {
    const dir = await projectDir();
    mocks.deserializeContract.mockReturnValue({
      ...VALIDATED_CONTRACT,
      requiredCapabilities: ['conn.interactiveTransactions', 'db.returning'],
    });

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma'],
      { cwd: dir, isTty: { stdout: true, stderr: true } },
    );

    expect(mocks.printPsl).toHaveBeenCalledWith(
      { kind: 'psl-document' },
      expect.objectContaining({
        requiredCapabilities: ['conn.interactiveTransactions', 'db.returning'],
      }),
    );
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label: 'Point contract in prisma.config.ts at generated/contract.prisma',
      },
      {
        kind: 'user-choice',
        label:
          "The printed file lists the contract's required capabilities in a capabilities block. If the contract entry in prisma.config.ts lists requiredCapabilities, delete that line, so the list is in one place",
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
  });

  it('loads the source, creates the family instance and renders the text with one control stack', async () => {
    const dir = await projectDir();

    await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    const [stack] = mocks.createFamilyInstance.mock.calls[0] ?? [];
    const [sourceContext] = mocks.load.mock.calls[0] ?? [];
    const [, printOptions] = mocks.printPsl.mock.calls[0] ?? [];
    expect(sourceContext.codecLookup).toBe(stack.codecLookup);
    expect(sourceContext.authoringContributions).toBe(stack.authoringContributions);
    expect(printOptions.pslBlockDescriptors).toBe(stack.authoringContributions.pslBlockDescriptors);
    expect(mocks.buildPslContract).toHaveBeenCalledWith(VALIDATED_CONTRACT);
  });

  it('publishes through a staged rename, leaving no temporary file behind', async () => {
    const dir = await projectDir();

    await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(await readdir(join(dir, 'generated'))).toEqual(['contract.prisma']);
  });

  it('writes nothing when the run is cancelled while the source loads', async () => {
    const dir = await projectDir();
    const controller = new AbortController();
    mocks.load.mockImplementation(async () => {
      controller.abort();
      return ok({ roots: {}, domain: {} });
    });

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma', '--json'],
      {
        cwd: dir,
        abort: controller.signal,
      },
    );

    expect(run.exitCode).not.toBe(0);
    expect(await readdir(dir)).not.toContain('generated');
  });

  it('resolves a relative --output against the invocation directory', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'schema/live.prisma', '--json'],
      { cwd: dir },
    );

    expect(await readFile(join(dir, 'schema', 'live.prisma'), 'utf-8')).toBe(PSL);
    expect(run.presented?.data).toMatchObject({ psl: { path: 'schema/live.prisma' } });
  });

  it('overwrites an existing contract with a warning and no prompt', async () => {
    const dir = await projectDir();
    const run1 = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'contract.prisma', '--json'],
      { cwd: dir },
    );
    await writeFile(join(dir, 'contract.prisma'), 'model Stale {}\n', 'utf-8');

    const run2 = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(run1.envelope?.diagnostics).toEqual([]);
    expect(run2.exitCode).toBe(0);
    expect(run2.envelope?.diagnostics).toMatchObject([
      { code: 'CLI.OUTPUT_FILE_OVERWRITTEN', severity: 'warn', where: { path: 'contract.prisma' } },
    ]);
    expect(await readFile(join(dir, 'contract.prisma'), 'utf-8')).toBe(PSL);
  });

  it('ships the written path and the next step as blocks', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma'],
      { cwd: dir, isTty: { stdout: true, stderr: true } },
    );

    expect(run.presented?.presentation.human).toEqual([
      {
        kind: 'summary',
        status: 'ok',
        text: [
          { text: 'Contract written to ' },
          { text: 'generated/contract.prisma', tone: 'identifier' },
        ],
      },
    ]);
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label: 'Point contract in prisma.config.ts at generated/contract.prisma',
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
    expect(run.presented?.presentation.stdout).toEqual([]);
    expect(stripAnsi(run.stderr)).toContain('Contract written to generated/contract.prisma');
    expect(run.stdout).toBe('');
  });

  it('warns that the config must set the default control policy, because a PSL file cannot carry it', async () => {
    const dir = await projectDir();
    mocks.buildPslContract.mockReturnValue({
      document: { kind: 'psl-document' },
      sourceSettings: { defaultControlPolicy: 'external' },
    });

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'generated/contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(run.envelope?.diagnostics).toEqual([
      {
        code: 'CONTRACT.DEFAULT_CONTROL_POLICY_NOT_IN_PSL',
        severity: 'warn',
        summary: "A PSL file cannot carry the contract's default control policy 'external'",
        why: "The contract's default control policy is 'external', and a PSL file cannot carry it. Set defaultControlPolicy: 'external' on the PSL source in prisma.config.ts. Without it, the emitted contract has no default control policy, and everything that sets no control policy of its own is treated as managed.",
        nextActions: [],
        meta: { defaultControlPolicy: 'external' },
      },
    ]);
    expect(run.presented?.data).toMatchObject({
      sourceSettings: { defaultControlPolicy: 'external' },
    });
    expect(run.presented?.data).not.toHaveProperty('defaultControlPolicy');
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label:
          "Point contract in prisma.config.ts at generated/contract.prisma, through a PSL source that sets defaultControlPolicy: 'external'",
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
  });

  it('reports each warning the contract source reports, with its location', async () => {
    const dir = await projectDir();
    mocks.load.mockImplementation(
      async (context: { reportWarning?: (diagnostic: unknown) => void }) => {
        context.reportWarning?.({
          code: 'PSL_DEPRECATED_SCALAR_NAME',
          message: 'Scalar type "Int" is deprecated; use "Int32".',
          sourceId: 'prisma/schema.prisma',
          span: {
            start: { offset: 30, line: 3, column: 9 },
            end: { offset: 33, line: 3, column: 12 },
          },
          severity: 'warning',
        });
        return ok({ roots: {}, domain: {} });
      },
    );

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(0);
    const envelope = run.envelope;
    expect(envelope).toMatchObject({
      ok: true,
      diagnostics: [
        expect.objectContaining({
          code: 'CONTRACT.SOURCE_DIAGNOSTIC',
          severity: 'warn',
          summary:
            'prisma/schema.prisma:3:9 PSL_DEPRECATED_SCALAR_NAME: Scalar type "Int" is deprecated; use "Int32".',
          where: { path: 'prisma/schema.prisma', line: 3 },
          meta: expect.objectContaining({ code: 'PSL_DEPRECATED_SCALAR_NAME' }),
        }),
      ],
    });
  });

  it('prints no warning when the contract has no default control policy', async () => {
    const dir = await projectDir();

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.events).not.toContainEqual(expect.objectContaining({ severity: 'warn' }));
  });

  it('says where contract emit writes after the switch when the printed file names other emitted files', async () => {
    const dir = await projectDir();
    const config = ormConfig(dir, {
      contract: {
        source: { format: 'psl', inputs: ['./prisma/schema.prisma'], load: mocks.load },
        output: join(dir, 'prisma', 'schema.json'),
      },
    });

    const run = await harness(config).run(
      ['contract', 'print', '--output', 'prisma/contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(0);
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label: 'Point contract in prisma.config.ts at prisma/contract.prisma',
      },
      {
        kind: 'user-choice',
        label:
          "With contract: './prisma/contract.prisma' and no output in prisma.config.ts, contract emit writes prisma/contract.json and prisma/contract.d.ts, not prisma/schema.json and prisma/schema.d.ts",
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
  });

  it('names the next-step paths relative to the directory of the config, not the invocation directory', async () => {
    const dir = await projectDir();
    await mkdir(join(dir, 'src'), { recursive: true });
    const config = ormConfig(dir, {
      contract: {
        source: { format: 'psl', inputs: ['./prisma/schema.prisma'], load: mocks.load },
        output: join(dir, 'prisma', 'schema.json'),
      },
    });

    const run = await harnessWithConfigIn(dir, config).run(
      ['contract', 'print', '--output', 'prisma/contract.prisma', '--json'],
      { cwd: join(dir, 'src') },
    );

    expect(run.exitCode).toBe(0);
    expect(await readFile(join(dir, 'src', 'prisma', 'contract.prisma'), 'utf-8')).toBe(PSL);
    expect(run.presented?.data).toMatchObject({ psl: { path: 'prisma/contract.prisma' } });
    expect(run.presented?.presentation.next).toEqual([
      {
        kind: 'user-choice',
        label: 'Point contract in prisma.config.ts at src/prisma/contract.prisma',
      },
      {
        kind: 'user-choice',
        label:
          "With contract: './src/prisma/contract.prisma' and no output in prisma.config.ts, contract emit writes src/prisma/contract.json and src/prisma/contract.d.ts, not prisma/schema.json and prisma/schema.d.ts",
      },
      {
        kind: 'run-command',
        label: 'Emit the printed contract',
        command: 'prisma-test contract emit',
      },
    ]);
  });

  it('reports what the source reported when it cannot load the schema', async () => {
    const dir = await projectDir();
    mocks.load.mockResolvedValue({
      ok: false,
      failure: {
        summary: 'Prisma 8 does not support views',
        diagnostics: [{ code: 'PSL.FIXTURE_VIEW_UNSUPPORTED', message: 'a view is not a model' }],
      },
    });

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(2);
    expect(erroredEnvelope(run).error).toMatchObject({ code: 'CONTRACT.SOURCE_LOAD_FAILED' });
    expect(await readdir(dir)).not.toContain('generated');
  });

  it('names the source file of a load failure relative to the working directory', async () => {
    const dir = await projectDir();
    mocks.load.mockResolvedValue({
      ok: false,
      failure: {
        summary: 'Source interpretation failed',
        diagnostics: [
          {
            code: 'PSL_UNSUPPORTED_FIELD_TYPE',
            message: 'Field "P6.big" has type "BigInt"',
            sourceId: join(dir, 'prisma', 'schema.prisma'),
            span: {
              start: { offset: 4, line: 5, column: 3 },
              end: { offset: 7, line: 5, column: 6 },
            },
          },
        ],
      },
    });

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(erroredEnvelope(run).diagnostics).toEqual([
      expect.objectContaining({
        summary:
          'prisma/schema.prisma:5:3 PSL_UNSUPPORTED_FIELD_TYPE: Field "P6.big" has type "BigInt"',
        where: { path: 'prisma/schema.prisma', line: 5 },
      }),
    ]);
  });

  it('errors when the family cannot print the contract as PSL', async () => {
    const dir = await projectDir();
    mocks.createFamilyInstance.mockReturnValue({ deserializeContract: mocks.deserializeContract });

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(2);
    expect(erroredEnvelope(run).error).toMatchObject({ code: 'CONTRACT.PRINT_UNSUPPORTED' });
    expect(await readdir(dir)).not.toContain('generated');
  });

  it('writes no file at the output path when the target refuses part of the contract', async () => {
    const dir = await projectDir();
    mocks.buildPslContract.mockImplementation(() => {
      throw structuredError(
        'CONTRACT.PRINT_UNSUPPORTED',
        'contract print: field "public".Shop.location has a union type, which cannot be written in Prisma 8 PSL.',
        {
          why: 'A PSL field names one scalar, enum, or value-object type; a union of types has no PSL form.',
          fix: 'Give the field a single type.',
          meta: { coordinate: '"public".Shop.location', kind: 'union' },
        },
      );
    });

    const run = await harness(ormConfig(dir)).run(
      ['contract', 'print', '--output', 'contract.prisma', '--json'],
      { cwd: dir },
    );

    expect(run.exitCode).toBe(2);
    expect(erroredEnvelope(run).error).toMatchObject({
      code: 'CONTRACT.PRINT_UNSUPPORTED',
      summary: expect.stringContaining('"public".Shop.location'),
    });
    expect(await readdir(dir)).not.toContain('contract.prisma');
  });

  it('reports the code, summary and next actions of a refusal the target raised', async () => {
    const dir = await projectDir();
    mocks.buildPslContract.mockImplementation(() => {
      throw structuredError(
        'CONTRACT.PRINT_UNSUPPORTED',
        'contract print: field "public".Shop.location has a union type, which cannot be written in Prisma 8 PSL.',
        {
          why: 'A PSL field names one scalar, enum, or value-object type; a union of types has no PSL form.',
          fix: 'Give the field a single type.',
          meta: { coordinate: '"public".Shop.location', kind: 'union' },
        },
      );
    });

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(2);
    expect(erroredEnvelope(run).error).toMatchObject({
      code: 'CONTRACT.PRINT_UNSUPPORTED',
      summary: expect.stringContaining('"public".Shop.location'),
      why: 'A PSL field names one scalar, enum, or value-object type; a union of types has no PSL form.',
      nextActions: [{ kind: 'user-choice', label: 'Give the field a single type.' }],
      meta: { coordinate: '"public".Shop.location', kind: 'union' },
    });
    expect(await readdir(dir)).not.toContain('generated');
  });

  it('lets an internal error from the target reach the engine as a bug at exit 1', async () => {
    const dir = await projectDir();
    mocks.buildPslContract.mockImplementation(() => {
      throw new InvariantError('a codec broke an invariant');
    });

    const run = await harness(ormConfig(dir)).run(['contract', 'print', '--json'], { cwd: dir });

    expect(run.exitCode).toBe(1);
    expect(erroredEnvelope(run).error).toMatchObject({ code: 'CLI.INTERNAL_ERROR' });
  });
});
