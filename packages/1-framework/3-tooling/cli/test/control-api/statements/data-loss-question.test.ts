import { asNamespaceId } from '@internal/contract/types';
import type { MigrationSubject } from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import { SHARED_SNAPSHOT_ANSWER } from '../../../src/control-api/operations/storage-contract';
import {
  consentDescription,
  dataLossQuestion,
} from '../../../src/control-api/statements/plan-questions';
import { contractOf } from './statement-fixtures';

const origin = contractOf({ app: { models: { User: { fields: ['email'] } } } });
const destination = contractOf({ app: { models: { User: { fields: ['email'] } } } });
const drop = {
  operationIndex: 0,
  label: 'Drop column age from user',
  subject: { kind: 'storage', name: 'public.user.age' },
  loss: 'drop',
} as const;

describe('dataLossQuestion for data no model names', () => {
  it('says a type change changes the type of the data and can change or lose its values', () => {
    const question = dataLossQuestion(
      {
        operationIndex: 0,
        label: 'Cast field age in collection users from string to int',
        subject: { kind: 'storage', name: 'users.age' },
        loss: 'typeChange',
      },
      {
        origin,
        destination,
        statements: [],
        canConvert: false,
        originKnown: false,
        temporaryValues: [],
      },
    );

    expect({ question: question.question, verbs: question.verbs }).toEqual({
      question:
        'Cast field age in collection users from string to int would change the type of "users.age", named by its storage name because the origin contract is unknown, and can change or lose its values. --delete keeps the field and lets the database cast its values, which can change or lose some.',
      verbs: ['delete'],
    });
  });

  it('says no model stored it before the change, and gives no note on an answer shared across databases, since none is recorded', () => {
    const question = dataLossQuestion(drop, {
      origin,
      destination,
      statements: [],
      canConvert: true,
      originKnown: true,
      temporaryValues: [],
      sharedSnapshotAnswer: SHARED_SNAPSHOT_ANSWER,
    });

    expect({ question: question.question, verbs: question.verbs }).toEqual({
      question:
        'Drop column age from user would lose the data in "public.user.age", which no model stored before this change.',
      verbs: ['delete'],
    });
  });

  it('says the name is a storage name when the origin contract is unknown', () => {
    const question = dataLossQuestion(drop, {
      origin,
      destination,
      statements: [],
      canConvert: true,
      originKnown: false,
      temporaryValues: [],
    });

    expect(question.question).toBe(
      'Drop column age from user would lose the data in "public.user.age", named by its storage name because the origin contract is unknown; --delete loses that data.',
    );
  });
});

describe('dataLossQuestion verbs', () => {
  const unbound = asNamespaceId('app');
  const destinationWithoutNickname = contractOf({
    app: { models: { User: { fields: ['email'] } } },
  });
  const withNickname = contractOf({ app: { models: { User: { fields: ['email', 'nickname'] } } } });

  function questionFor(field: string, destination: typeof origin) {
    return dataLossQuestion(
      {
        operationIndex: 0,
        label: 'An operation',
        subject: { kind: 'field', namespaceId: unbound, model: 'User', field },
        loss: 'drop',
      },
      {
        origin: withNickname,
        destination,
        statements: [],
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
      },
    );
  }

  function verbsFor(field: string, destination: typeof origin) {
    return questionFor(field, destination).verbs;
  }

  it('offers rename for a field the destination no longer has', () => {
    expect(verbsFor('nickname', destinationWithoutNickname)).toEqual(['rename', 'delete']);
  });

  it('offers only delete for a field that keeps its name, such as one whose type changes', () => {
    expect(verbsFor('email', destinationWithoutNickname)).toEqual(['delete']);
  });

  it('offers only delete for a field a rename statement of the plan already renamed', () => {
    const destination = contractOf({ app: { models: { User: { fields: ['email', 'handle'] } } } });
    const question = dataLossQuestion(
      {
        operationIndex: 1,
        label: 'Recreate table User',
        subject: { kind: 'field', namespaceId: unbound, model: 'User', field: 'nickname' },
        loss: 'drop',
      },
      {
        origin: withNickname,
        destination,
        statements: [{ verb: 'rename', text: 'User.nickname:User.handle' }],
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
      },
    );
    expect(question.verbs).toEqual(['delete']);
  });

  it('asks again for the new name when rename is typed with the old name only', () => {
    expect(
      questionFor('nickname', destinationWithoutNickname).validate('rename', 'User.nickname'),
    ).toBe('rename needs the new name: type rename User.nickname:User.<new name>.');
  });

  it('writes the rename form of a field with its model, as a field rename is written', () => {
    expect(questionFor('nickname', destinationWithoutNickname).forms).toEqual({
      rename: 'User.nickname:User.<new name>',
    });
  });
});

describe('dataLossQuestion for a removed model', () => {
  const app = asNamespaceId('app');
  const accounts = { table: 'accounts' };
  const withAccount = contractOf({
    app: { models: { Account: { fields: ['name'], storage: accounts } } },
  });

  function formsFor(
    destination: typeof origin,
    statements: readonly { verb: 'rename'; text: string }[] = [],
    from = withAccount,
  ) {
    return dataLossQuestion(
      {
        operationIndex: 0,
        label: 'Delete every row of "accounts"',
        subject: { kind: 'model', namespaceId: app, model: 'Account' },
        loss: 'drop',
      },
      {
        origin: from,
        destination,
        statements,
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
      },
    ).forms;
  }

  it('offers the rename to the one new model stored where the removed model was', () => {
    expect(
      formsFor(
        contractOf({ app: { models: { Person: { fields: ['name'], storage: accounts } } } }),
      ),
    ).toEqual({ rename: 'Account:Person' });
  });

  it('offers a rename to a new name when the one new model is stored elsewhere', () => {
    expect(
      formsFor(
        contractOf({
          app: { models: { Archive: { fields: ['name'], storage: { table: 'archive' } } } },
        }),
      ),
    ).toEqual({ rename: 'Account:<new name>' });
  });

  it('leaves out a new model a rename statement of the plan names', () => {
    expect(
      formsFor(
        contractOf({
          app: {
            models: {
              Person: { fields: ['name'], storage: accounts },
              Member: { fields: ['name'], storage: accounts },
            },
          },
        }),
        [{ verb: 'rename', text: 'Old:Member' }],
        contractOf({
          app: {
            models: {
              Account: { fields: ['name'], storage: accounts },
              Old: { fields: ['name'], storage: { table: 'old' } },
            },
          },
        }),
      ),
    ).toEqual({ rename: 'Account:Person' });
  });
});

describe('dataLossQuestion for storage a new object takes', () => {
  const app = asNamespaceId('app');
  const loss = (subject: MigrationSubject) =>
    ({
      operationIndex: 0,
      label: 'Delete every row of "accounts"',
      subject,
      loss: 'drop',
      storedAs: 'public.accounts',
    }) as const;
  const contractsOf = (origin: typeof destination, target: typeof destination) => ({
    origin,
    destination: target,
    statements: [],
    canConvert: true,
    originKnown: true,
    temporaryValues: [],
  });

  it('says what the change does to the rows of the removed model, and what each answer does', () => {
    const question = dataLossQuestion(
      loss({ kind: 'model', namespaceId: app, model: 'Account' }),
      contractsOf(
        contractOf({ app: { models: { Account: { storage: { table: 'accounts' } } } } }),
        contractOf({ app: { models: { Person: { storage: { table: 'accounts' } } } } }),
      ),
    );
    expect(question.question).toBe(
      'Your change removes model "Account" and adds model "Person", stored under the same name, "public.accounts". The rows of "Account" are still there, so they would become rows of "Person". Renaming keeps them as rows of "Person"; deleting would delete every row of "accounts".',
    );
  });

  it('says the place is the same without naming it when the operation names no stored object', () => {
    const { storedAs: _storedAs, ...unnamed } = loss({
      kind: 'model',
      namespaceId: app,
      model: 'Account',
    });
    const question = dataLossQuestion(
      unnamed,
      contractsOf(
        contractOf({ app: { models: { Account: { storage: { table: 'accounts' } } } } }),
        contractOf({ app: { models: { Person: { storage: { table: 'accounts' } } } } }),
      ),
    );
    expect(question.question).toBe(
      'Your change removes model "Account" and adds model "Person", stored in the same place in the database. The rows of "Account" are still there, so they would become rows of "Person". Renaming keeps them as rows of "Person"; deleting would delete every row of "accounts".',
    );
  });

  it('ends with the note the command gives when the answer is recorded for every database at the storage', () => {
    const question = dataLossQuestion(loss({ kind: 'model', namespaceId: app, model: 'Account' }), {
      ...contractsOf(
        contractOf({ app: { models: { Account: { storage: { table: 'accounts' } } } } }),
        contractOf({ app: { models: { Person: { storage: { table: 'accounts' } } } } }),
      ),
      sharedSnapshotAnswer: SHARED_SNAPSHOT_ANSWER,
    });
    expect(question.question).toMatch(
      /would delete every row of "accounts"\. Your change leaves the database's structure as it is, so db update records the first answer to each question for every database whose structure matches this contract, and does not ask it on the others\. Answer on a database that still holds the data in question\.$/,
    );
  });

  it('keeps what deleting the rows does when the command does not offer --delete, since the route deletes them by hand', () => {
    const cascade =
      'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says.';
    const question = dataLossQuestion(
      {
        ...loss({ kind: 'model', namespaceId: app, model: 'Account' }),
        keepDataAdvice: cascade,
      },
      {
        ...contractsOf(
          contractOf({ app: { models: { Account: { storage: { table: 'accounts' } } } } }),
          contractOf({ app: { models: { Person: { storage: { table: 'accounts' } } } } }),
        ),
        deleteUnavailable: ({ rename }) => `Route with --rename ${rename}.`,
      },
    );
    expect({ question: question.question, verbs: question.verbs }).toEqual({
      question: `Your change removes model "Account" and adds model "Person", stored under the same name, "public.accounts". The rows of "Account" are still there, so they would become rows of "Person". Renaming keeps them as rows of "Person". ${cascade} Route with --rename Account:Person.`,
      verbs: ['rename'],
    });
  });

  it('lists the operations deleting would run when there are several', () => {
    const question = dataLossQuestion(
      loss({ kind: 'model', namespaceId: app, model: 'Account' }),
      contractsOf(
        contractOf({ app: { models: { Account: { storage: { table: 'accounts' } } } } }),
        contractOf({ app: { models: { Person: { storage: { table: 'accounts' } } } } }),
      ),
      [],
      ['Delete every row of "accounts"', 'Drop column "nick" from "accounts"'],
    );
    expect(question.question).toBe(
      [
        'Your change removes model "Account" and adds model "Person", stored under the same name, "public.accounts". The rows of "Account" are still there, so they would become rows of "Person". Renaming keeps them as rows of "Person". Deleting would run these operations:',
        '- Delete every row of "accounts"',
        '- Drop column "nick" from "accounts"',
      ].join('\n'),
    );
  });

  it('offers the field stored in the reused column, though the model has another new field', () => {
    const storage = (fields: Record<string, string>) => ({
      table: 'users',
      fields: Object.fromEntries(
        Object.entries(fields).map(([field, column]) => [field, { column }]),
      ),
    });
    const question = dataLossQuestion(
      {
        ...loss({ kind: 'field', namespaceId: app, model: 'User', field: 'nick' }),
        label: 'Drop column "n" from "users"',
        storedAs: 'public.users.n',
      },
      contractsOf(
        contractOf({
          app: { models: { User: { fields: ['nick'], storage: storage({ nick: 'n' }) } } },
        }),
        contractOf({
          app: {
            models: {
              User: { fields: ['alias', 'age'], storage: storage({ alias: 'n', age: 'age' }) },
            },
          },
        }),
      ),
    );
    expect([question.forms, question.question]).toEqual([
      { rename: 'User.nick:User.alias' },
      'Your change removes field "User.nick" and adds field "User.alias", stored under the same name, "public.users.n". The values of "User.nick" are still there, so they would become values of "User.alias". Renaming keeps them as values of "User.alias"; deleting would drop column "n" from "users".',
    ]);
  });

  it('says which enum value takes over the stored value of a removed one, and what each answer does', () => {
    const withStatus = (members: readonly (readonly [string, string])[]) => {
      const contract = contractOf({ app: { enums: { Status: [] } } });
      const namespace = contract.domain.namespaces['app'];
      return {
        ...contract,
        domain: {
          namespaces: {
            app: {
              ...namespace,
              models: namespace?.models ?? {},
              enum: {
                Status: {
                  codecId: 'test/text@1',
                  members: members.map(([name, value]) => ({ name, value })),
                },
              },
            },
          },
        },
      };
    };
    const question = dataLossQuestion(
      {
        ...loss({ kind: 'enumValue', namespaceId: app, enum: 'Status', member: 'CANCELLED' }),
        label: 'Remove value "cancelled" from column "status" of "task"',
        storedAs: 'public.status',
      },
      contractsOf(
        withStatus([
          ['OPEN', 'open'],
          ['CANCELLED', 'cancelled'],
        ]),
        withStatus([
          ['OPEN', 'open'],
          ['VOIDED', 'cancelled'],
        ]),
      ),
    );
    expect([question.forms, question.question]).toEqual([
      { rename: 'Status.CANCELLED:Status.VOIDED' },
      'Your change removes enum value "Status.CANCELLED" and adds enum value "Status.VOIDED" with the same stored value, "cancelled". The rows that hold "cancelled" are still there, so they would read as "Status.VOIDED". Renaming keeps them as "Status.VOIDED"; deleting would remove value "cancelled" from column "status" of "task".',
    ]);
  });

  it('offers no rename for a removed variant whose base has no new variant', () => {
    const question = dataLossQuestion(
      loss({ kind: 'model', namespaceId: app, model: 'Bug' }),
      contractsOf(
        contractOf({
          app: {
            models: {
              Task: { fields: ['type'], discriminator: 'type', variants: { bug: 'Bug' } },
              Bug: { base: 'Task', storage: { table: 'bug' } },
            },
          },
        }),
        contractOf({
          app: { models: { Task: { fields: ['type'] }, Defect: { storage: { table: 'bug' } } } },
        }),
      ),
    );
    expect(question.verbs).toEqual(['delete']);
  });
});

describe('dataLossQuestion for a type change', () => {
  const unbound = asNamespaceId('app');
  const int = { codecId: 'test/int@1' };
  const from = contractOf({ app: { models: { User: { fields: ['age'] } } } });
  const to = contractOf({
    app: { models: { User: { fields: ['age'], fieldTypes: { age: int } } } },
  });
  const renamedTo = contractOf({
    app: { models: { User: { fields: ['years'], fieldTypes: { years: int } } } },
  });
  const ageChange = {
    operationIndex: 0,
    label: 'Alter type of "User"."age" to int4',
    subject: { kind: 'field', namespaceId: unbound, model: 'User', field: 'age' },
    loss: 'typeChange',
  } as const;

  function question(
    canConvert: boolean,
    destination = to,
    statements: readonly { verb: 'rename'; text: string }[] = [],
  ) {
    return dataLossQuestion(ageChange, {
      origin: from,
      destination,
      statements,
      canConvert,
      originKnown: true,
      temporaryValues: [],
    });
  }

  it('offers convert and delete where the command writes a migration to fill in', () => {
    const asked = question(true);
    expect({ verbs: asked.verbs, forms: asked.forms }).toEqual({
      verbs: ['convert', 'delete'],
      forms: { convert: 'User.age' },
    });
    expect(asked.validate('convert', 'User.age')).toBeUndefined();
  });

  it("says the operation changes the field's type, whatever its label", () => {
    const rebuild = dataLossQuestion(
      { ...ageChange, label: 'Recreate table User' },
      {
        origin: from,
        destination: to,
        statements: [],
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
      },
    );
    expect(rebuild.question).toBe(
      'Recreate table User would change the type of field "User.age" and can change or lose its values. --convert writes a conversion for you to fill in; --delete keeps the field and lets the database cast its values, which can change or lose some.',
    );
  });

  it('offers only delete where the command has no migration to fill in', () => {
    expect(question(false).verbs).toEqual(['delete']);
  });

  it('names the field to convert as the destination names it after a rename', () => {
    const asked = question(true, renamedTo, [{ verb: 'rename', text: 'User.age:User.years' }]);
    expect({
      subject: asked.subject,
      forms: asked.forms,
      accepted: asked.validate('convert', 'User.years'),
      rejected: asked.validate('convert', 'User.age'),
    }).toEqual({
      subject: 'User.age',
      forms: { convert: 'User.years' },
      accepted: undefined,
      rejected:
        'convert names the field as the destination contract names it: --convert User.years.',
    });
  });
});

describe('dataLossQuestion for a field whose model the destination names differently', () => {
  const app = asNamespaceId('app');
  const profile = contractOf({ app: { models: { Profile: { fields: ['email', 'nickname'] } } } });
  const person = contractOf({ app: { models: { Person: { fields: ['email', 'alias'] } } } });
  const loss = {
    operationIndex: 0,
    label: 'Remove field nickname from collection profiles',
    subject: { kind: 'field', namespaceId: app, model: 'Profile', field: 'nickname' },
    loss: 'drop',
  } as const;

  it('offers only delete, and says to rename the model first', () => {
    const question = dataLossQuestion(loss, {
      origin: profile,
      destination: person,
      statements: [],
      canConvert: true,
      originKnown: true,
      temporaryValues: [],
    });
    expect({ verbs: question.verbs, question: question.question }).toEqual({
      verbs: ['delete'],
      question:
        'Remove field nickname from collection profiles would lose the values of field "Profile.nickname". The destination contract has no model "Profile"; to keep the values instead, also pass --rename Profile:<new model name>, naming the model that stores them now, and the question then offers to rename the field.',
    });
  });

  it('offers the field rename once the printed model rename is passed, and accepts it', () => {
    const question = dataLossQuestion(loss, {
      origin: profile,
      destination: person,
      statements: [{ verb: 'rename', text: 'Profile:Person' }],
      canConvert: true,
      originKnown: true,
      temporaryValues: [],
    });
    expect({
      subject: question.subject,
      verbs: question.verbs,
      forms: question.forms,
      accepted: question.validate('rename', 'Person.nickname:Person.alias'),
    }).toEqual({
      subject: 'Person.nickname',
      verbs: ['rename', 'delete'],
      forms: { rename: 'Person.nickname:Person.alias' },
      accepted: undefined,
    });
  });
});

describe('consentDescription', () => {
  const age = {
    kind: 'field',
    namespaceId: asNamespaceId('app'),
    model: 'User',
    field: 'age',
  } as const;

  it('says a delete that answers a type change accepts the lossy change, not that it deletes the field', () => {
    expect([
      consentDescription('delete', age, 'User.age', 'typeChange'),
      consentDescription('delete', age, 'User.age', 'drop'),
    ]).toEqual(['accept lossy type change of field "User.age"', 'delete field "User.age"']);
  });

  it('reads a loss of a kind a later release adds as the cautious one, a delete', () => {
    expect(consentDescription('delete', age, 'User.age', 'truncation')).toBe(
      'delete field "User.age"',
    );
  });
});

describe('dataLossQuestion with advice from the target', () => {
  it('ends the question with how to keep the data, and still offers only delete', () => {
    const app = asNamespaceId('app');
    const users = contractOf({ app: { models: { User: { fields: ['email'] } } } });
    const question = dataLossQuestion(
      {
        operationIndex: 0,
        label: 'Drop storage users',
        subject: { kind: 'model', namespaceId: app, model: 'User' },
        loss: 'drop',
        keepDataAdvice: 'To keep its data, move it by hand.',
      },
      {
        origin: users,
        destination: users,
        statements: [],
        canConvert: true,
        originKnown: true,
        temporaryValues: [],
      },
    );

    expect({ question: question.question, verbs: question.verbs }).toEqual({
      question:
        'Drop storage users would lose the data of model "User". To keep its data, move it by hand.',
      verbs: ['delete'],
    });
  });
});
