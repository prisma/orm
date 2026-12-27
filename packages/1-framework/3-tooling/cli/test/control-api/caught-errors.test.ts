import { runtimeError } from '@internal/framework-components/runtime';
import { errorInvalidRefName } from '@internal/migration-tools/errors';
import { InvariantError } from '@internal/utils/invariant-error';
import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import {
  errorFromCaught,
  readFailureReportedAsItself,
} from '../../src/control-api/operations/caught-errors';
import { errorRuntime } from '../../src/utils/cli-errors';

const why = (message: string) => `Unexpected error during test: ${message}`;

describe('errorFromCaught', () => {
  it('returns a CLI error unchanged', () => {
    const error = errorRuntime('CLI.UNEXPECTED', 'already structured');
    expect(errorFromCaught(error, why)).toBe(error);
  });

  it('returns a migration tools error unchanged, since it is a CLI error', () => {
    const error = errorInvalidRefName('Bad Name');
    expect(errorFromCaught(error, why)).toBe(error);
  });

  it('reports a library error with a structured code as itself', () => {
    const error = structuredError('CONTRACT.DEFAULT_INVALID', 'Column "t"."c" has a bad default', {
      why: 'The codec refuses it.',
      fix: 'Correct the default.',
      where: { path: 'contract.json' },
      meta: { table: 't', column: 'c' },
    });
    expect(errorFromCaught(error, why).toEnvelope()).toEqual({
      ok: false,
      code: 'CONTRACT.DEFAULT_INVALID',
      severity: 'error',
      summary: 'Column "t"."c" has a bad default',
      why: 'The codec refuses it.',
      fix: 'Correct the default.',
      nextActions: [],
      where: { path: 'contract.json' },
      meta: { table: 't', column: 'c' },
    });
  });

  it('reports a runtime error with a structured code as itself', () => {
    const error = runtimeError('RUNTIME.TYPE_PARAMS_INVALID', "Invalid typeParams for codec 'x'");
    expect(errorFromCaught(error, why).toEnvelope()).toMatchObject({
      code: 'RUNTIME.TYPE_PARAMS_INVALID',
      summary: "Invalid typeParams for codec 'x'",
    });
  });

  it('passes an internal error through, so the command boundary reports it as a bug', () => {
    const error = new InvariantError('an invariant broke');
    expect(() => errorFromCaught(error, why)).toThrow(error);
  });

  it('reports anything else as unexpected, with the why the command gives and any code it carries in meta', () => {
    const plain = new Error('boom');
    const coded = Object.assign(new Error('no such file'), { code: 'ENOENT' });
    expect(
      [plain, coded, 'string failure'].map((error) => {
        const { code, summary, why: reason, meta } = errorFromCaught(error, why).toEnvelope();
        return { code, summary, why: reason, meta };
      }),
    ).toEqual([
      { code: 'CLI.UNEXPECTED', summary: 'Unexpected error', why: why('boom'), meta: undefined },
      {
        code: 'CLI.UNEXPECTED',
        summary: 'Unexpected error',
        why: why('no such file'),
        meta: { code: 'ENOENT' },
      },
      {
        code: 'CLI.UNEXPECTED',
        summary: 'Unexpected error',
        why: why('string failure'),
        meta: undefined,
      },
    ]);
  });

  describe('with the connection string the command holds', () => {
    const connection = 'postgresql://alice:hunter2@db.example.com:5432/app';
    const masked = 'postgresql://****:****@db.example.com:5432/app';

    it('removes it from the message, why, fix, next actions and every string in meta of a library error', () => {
      const error = structuredError('DRIVER.CONNECTION_FAILED', `Could not reach ${connection}`, {
        why: `The server at ${connection} refused the connection`,
        fix: `Check that ${connection} is reachable`,
        nextActions: [{ kind: 'run-command', label: 'Connect', command: `psql ${connection}` }],
        meta: { url: connection, attempts: 2, tried: [{ url: connection }] },
      });
      expect(errorFromCaught(error, why, { connection }).toEnvelope()).toEqual({
        ok: false,
        code: 'DRIVER.CONNECTION_FAILED',
        severity: 'error',
        summary: `Could not reach ${masked}`,
        why: `The server at ${masked} refused the connection`,
        fix: `Check that ${masked} is reachable`,
        nextActions: [{ kind: 'run-command', label: 'Connect', command: `psql ${masked}` }],
        meta: { url: masked, attempts: 2, tried: [{ url: masked }] },
      });
    });

    it('removes it from malformed next actions of an extension without failing', () => {
      const reported = (nextActions: unknown) =>
        errorFromCaught(
          Object.assign(structuredError('DRIVER.CONNECTION_FAILED', 'No answer'), { nextActions }),
          why,
          { connection },
        ).nextActions;

      expect(
        reported([
          { kind: 'run-command', command: `psql ${connection}` },
          { kind: 'user-choice', label: { text: connection }, hint: connection },
          `Check ${connection}`,
          null,
        ]),
      ).toEqual([
        { kind: 'run-command', command: `psql ${masked}` },
        { kind: 'user-choice', label: { text: masked }, hint: masked },
        `Check ${masked}`,
        null,
      ]);
      expect(reported(`Check ${connection}`)).toBe(`Check ${masked}`);
    });

    it('removes it from next actions and meta that refer back to themselves', () => {
      const looped: Record<string, unknown> = { kind: 'user-choice', label: connection };
      looped['self'] = looped;
      const list: unknown[] = [connection];
      list.push(list);
      const error = errorFromCaught(
        Object.assign(
          structuredError('DRIVER.CONNECTION_FAILED', 'No answer', { meta: { looped } }),
          {
            nextActions: [looped, { kind: 'user-choice', label: 'Look', list }],
          },
        ),
        why,
        { connection },
      );

      const cleanLoop: Record<string, unknown> = { kind: 'user-choice', label: masked };
      cleanLoop['self'] = cleanLoop;
      const cleanList: unknown[] = [masked];
      cleanList.push(cleanList);
      expect(error.nextActions).toEqual([
        { kind: 'user-choice', label: masked, self: cleanLoop },
        { kind: 'user-choice', label: 'Look', list: cleanList },
      ]);
      expect(error.meta).toEqual({ looped: cleanLoop });
    });

    it('removes it from next actions whose fields are getters of a class, and keeps them', () => {
      class RunAgain {
        readonly kind = 'run-command';
        get label() {
          return `Connect to ${connection}`;
        }
        get command() {
          return `connect ${connection}`;
        }
      }
      const error = errorFromCaught(
        Object.assign(structuredError('DRIVER.CONNECTION_FAILED', 'No answer'), {
          nextActions: [new RunAgain()],
        }),
        why,
        { connection },
      );

      expect(error.nextActions).toEqual([
        { kind: 'run-command', label: `Connect to ${masked}`, command: `connect ${masked}` },
      ]);
    });

    it('reports the error, not the exception, when the getter of a next action throws', () => {
      class Broken {
        readonly kind = 'run-command';
        get label(): string {
          throw new Error('broken getter');
        }
        get command() {
          return `connect ${connection}`;
        }
      }
      const error = errorFromCaught(
        Object.assign(structuredError('DRIVER.CONNECTION_FAILED', 'No answer'), {
          nextActions: [new Broken()],
        }),
        why,
        { connection },
      );

      expect({ code: error.code, nextActions: error.nextActions }).toEqual({
        code: 'DRIVER.CONNECTION_FAILED',
        nextActions: [{ kind: 'run-command', command: `connect ${masked}` }],
      });
    });

    it('removes it from a key named __proto__ inside meta, and keeps the key', () => {
      const error = errorFromCaught(
        structuredError('DRIVER.CONNECTION_FAILED', 'No answer', {
          meta: { detail: JSON.parse(`{"__proto__":{"note":"Connect to ${connection}"}}`) },
        }),
        why,
        { connection },
      );

      expect(JSON.stringify(error.meta)).toBe(
        `{"detail":{"__proto__":{"note":"Connect to ${masked}"}}}`,
      );
    });

    it('removes it from a CLI error and from an unexpected error', () => {
      const cliError = errorRuntime('RUNTIME.X', `Failed at ${connection}`, {
        why: `Because of ${connection}`,
      });
      const reported = [cliError, new Error(`boom at ${connection}`)].map((error) =>
        errorFromCaught(error, why, { connection }).toEnvelope(),
      );
      expect(JSON.stringify(reported)).not.toContain('hunter2');
      expect(
        reported.map(({ code, summary, why: reason }) => ({ code, summary, why: reason })),
      ).toEqual([
        { code: 'RUNTIME.X', summary: `Failed at ${masked}`, why: `Because of ${masked}` },
        { code: 'CLI.UNEXPECTED', summary: 'Unexpected error', why: why(`boom at ${masked}`) },
      ]);
    });
  });
});

describe('readFailureReportedAsItself', () => {
  it('reports a data type refusing the type parameters of the contract as itself', () => {
    const error = structuredError(
      'CONTRACT.TYPE_PARAMS_INVALID',
      'pg/varchar: length must be at least 1 (was 0)',
      { meta: { dataType: 'pg/varchar', parameters: ['length'] } },
    );
    expect(readFailureReportedAsItself(error, 'contract.json')?.toEnvelope()).toEqual({
      ok: false,
      code: 'CONTRACT.TYPE_PARAMS_INVALID',
      severity: 'error',
      summary: 'pg/varchar: length must be at least 1 (was 0)',
      nextActions: [],
      meta: { dataType: 'pg/varchar', parameters: ['length'] },
    });
  });

  it('leaves any other refusal of the contract to the reader', () => {
    const error = structuredError('CONTRACT.VALIDATION_FAILED', 'bad contract shape');
    expect(readFailureReportedAsItself(error, 'contract.json')).toBeUndefined();
  });
});
