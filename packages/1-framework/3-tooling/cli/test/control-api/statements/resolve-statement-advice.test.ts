import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { resolveStatements } from '../../../src/control-api/statements/resolve-statements';
import { renameStatements } from '../../../src/control-api/statements/statement-text';
import { chooseAction } from '../../../src/utils/next-actions';
import { adviceText } from '../../helpers/advice';
import { contractOf, expectFailure } from './statement-fixtures';

const UNRESOLVED = 'MIGRATION.STATEMENT_UNRESOLVED';
const INVALID = 'MIGRATION.STATEMENT_INVALID';

function resolve(
  renames: readonly string[],
  origin: ReturnType<typeof contractOf>,
  destination: ReturnType<typeof contractOf>,
) {
  return resolveStatements({
    statements: renameStatements(renames),
    origin: { kind: 'contract', contract: origin },
    destination,
  });
}

function unbound(models: Record<string, readonly string[]>) {
  return contractOf({
    [UNBOUND_NAMESPACE_ID]: {
      models: Object.fromEntries(
        Object.entries(models).map(([name, fields]) => [name, { fields }]),
      ),
    },
  });
}

const profile = unbound({ Profile: ['id', 'name', 'handle'], Post: ['id'] });
const user = unbound({ User: ['id', 'fullName', 'handle'], Post: ['id'] });

function adviceOf(result: ReturnType<typeof resolve>, code: string) {
  const failure = expectFailure(result, code);
  return { why: failure.why, nextActions: failure.nextActions };
}

describe('statement errors say what to type', () => {
  it('says a statement the database has already applied should be left out', () => {
    expect(adviceOf(resolve(['Profile:User'], user, user), UNRESOLVED)).toEqual({
      why: 'The origin contract already has "User" and has no "Profile", so this rename has already happened. For db update, the database is already at the new name.',
      nextActions: [chooseAction('Leave out --rename Profile:User.')],
    });
  });

  it('says the same for a field statement that has already been applied', () => {
    expect(
      adviceOf(resolve(['User.name:User.fullName'], user, user), UNRESOLVED).nextActions,
    ).toEqual([chooseAction('Leave out --rename User.name:User.fullName.')]);
  });

  it('writes a backwards statement the right way round', () => {
    expect(adviceOf(resolve(['User:Profile'], profile, user), UNRESOLVED)).toEqual({
      why: 'The statement is the wrong way round: "Profile" is the old name, in the origin contract, and "User" the new name, in the destination contract.',
      nextActions: [chooseAction('Write the old name first: --rename Profile:User.')],
    });
  });

  it('refuses a field swap and gives the three plans that make it', () => {
    const origin = unbound({ Profile: ['id', 'name', 'handle'] });
    expect(
      adviceOf(
        resolve(['Profile.name:Profile.handle', 'Profile.handle:Profile.name'], origin, origin),
        INVALID,
      ),
    ).toEqual({
      why: '"Profile.name" and "Profile.handle" swap names: each is both an old name and a new name, and statements cannot swap names in one plan.',
      nextActions: [
        chooseAction(
          'Make the swap in three plans. First, in the contract source, give "Profile.name" a temporary name; then run `{bin} contract emit`; then plan it with --rename Profile.name:Profile.<temporary name>. Second, give "Profile.handle" the name "Profile.name"; then run `{bin} contract emit`; then plan it with --rename Profile.handle:Profile.name. Third, rename the field with the temporary name to "Profile.handle"; then run `{bin} contract emit`; then plan it with --rename Profile.<temporary name>:Profile.handle.',
        ),
      ],
    });
  });

  it('advises three plans whose statements each resolve against their contracts', () => {
    const contracts = [
      unbound({ Profile: ['id', 'name', 'handle'] }),
      unbound({ Profile: ['id', 'tmp', 'handle'] }),
      unbound({ Profile: ['id', 'tmp', 'name'] }),
      unbound({ Profile: ['id', 'handle', 'name'] }),
    ];
    const [first] = contracts;
    if (first === undefined) throw new Error('expected contracts');
    const { nextActions } = adviceOf(
      resolve(['Profile.name:Profile.handle', 'Profile.handle:Profile.name'], first, first),
      INVALID,
    );
    const advised = [
      ...adviceText({ nextActions })
        .replaceAll('<temporary name>', 'tmp')
        .matchAll(/--rename (\S+?)\.(?:\s|$)/g),
    ].map((match) => match[1] ?? '');
    expect(advised).toEqual([
      'Profile.name:Profile.tmp',
      'Profile.handle:Profile.name',
      'Profile.tmp:Profile.handle',
    ]);
    advised.forEach((statement, index) => {
      const [from, to] = [contracts[index], contracts[index + 1]];
      if (from === undefined || to === undefined) throw new Error('expected contracts');
      expect(resolve([statement], from, to).ok, statement).toBe(true);
    });
  });

  it('refuses a model swap the same way', () => {
    const origin = unbound({ Profile: ['id'], User: ['id'] });
    expect(adviceOf(resolve(['Profile:User'], origin, origin), INVALID).why).toContain(
      'swap names',
    );
  });

  it('says a model renamed to itself renames nothing, and what to do when only its stored name changed', () => {
    expect(adviceOf(resolve(['Profile:Profile'], profile, profile), INVALID)).toEqual({
      why: 'The statement renames model "Profile" to itself.',
      nextActions: [
        chooseAction(
          'Leave out --rename Profile:Profile and plan again. A model or field that keeps its name needs no statement when only its stored name changes (@map or @@map).',
        ),
      ],
    });
  });

  it('says a field renamed to itself renames nothing, and what to do when only its stored name changed', () => {
    expect(
      adviceOf(resolve(['Profile.name:Profile.name'], profile, profile), INVALID).nextActions,
    ).toEqual([
      chooseAction(
        'Leave out --rename Profile.name:Profile.name and plan again. A model or field that keeps its name needs no statement when only its stored name changes (@map or @@map).',
      ),
    ]);
  });

  it('puts a model statement given after its field statement first', () => {
    const origin = unbound({ Profile: ['id', 'name'] });
    const destination = unbound({ Account: ['id', 'fullName'] });
    const advice = adviceOf(
      resolve(['Account.name:Account.fullName', 'Profile:Account'], origin, destination),
      UNRESOLVED,
    );
    expect(advice.nextActions).toEqual([
      chooseAction('Put --rename Profile:Account before --rename Account.name:Account.fullName.'),
    ]);
    expect(advice.why).not.toContain('namespace.Model');
  });

  it('writes both statements a mix of model and field may have meant', () => {
    expect(
      adviceOf(resolve(['Profile:User.fullName'], profile, user), INVALID).nextActions,
    ).toEqual([
      chooseAction(
        "To rename the model, write --rename Profile:User. To rename a field, write --rename User.<old field>:User.fullName, naming the field's model as the new contract names it.",
      ),
    ]);
  });
});

describe('statement errors in a contract with no namespaces', () => {
  it.each([
    ['Nope:User', profile, user],
    ['Profile:User', user, user],
    ['Account.name:Account.fullName', profile, user],
    ['Profile:User', profile, unbound({ Profile: ['id'], User: ['id'] })],
  ])('never show the internal namespace id (%s)', (text, origin, destination) => {
    const result = resolve([text], origin, destination);
    if (result.ok) throw new Error('expected a failure');
    const envelope = result.failure.toEnvelope();
    expect(JSON.stringify(envelope)).not.toContain(UNBOUND_NAMESPACE_ID);
  });
});
