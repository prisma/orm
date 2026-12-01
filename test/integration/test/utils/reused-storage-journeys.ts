/**
 * Journeys where a new model, field or enum member is stored where one the same change removes was, shared by the SQLite and Postgres journey files. Nothing pairs the removed one with the new one, so each command asks about the removed one: `--rename` keeps its data for the new one, and `--delete` lets it go, so the new one starts empty.
 */

import { expect } from 'vitest';
import { engineError, getMigrationDirs, parseJsonOutput } from './journey-test-helpers';
import {
  emit,
  execute,
  expectSettled,
  type PlannedOperation,
  planAndApply,
  refusal,
  rows,
  run,
  type StoredNameJourney,
  start,
} from './stored-name-journeys';

/** The labels of the next actions of a consent refusal: one flag per line. */
function flagsOf(error: { readonly nextActions?: readonly { readonly label?: string }[] }) {
  return (error.nextActions ?? []).map(({ label }) => label);
}

async function refusedFlags(journey: StoredNameJourney, label: string, says = '') {
  const error = await refusal(journey, [], label);
  expect(error.code, `${label}: ${JSON.stringify(error)}`).toBe('CLI.CONSENT_REQUIRED');
  expect(error.why, `${label}: the question says why`).toContain(says);
  return flagsOf(error);
}

/**
 * The flags a question about contracts of the same storage offers: `migration plan` cannot write a
 * migration that starts and ends at the same storage, so it does not offer `--delete`.
 */
function sameStorageFlags(journey: StoredNameJourney, flags: readonly string[]) {
  return journey.command === 'migration plan'
    ? flags.filter((flag) => !flag.includes('--delete'))
    : flags;
}

/**
 * Runs the journey's command for contracts of the same storage: `db update` applies, and
 * `migration plan` writes no migration. Returns the operations `db update` planned.
 */
async function applySameStorage(
  journey: StoredNameJourney,
  args: readonly string[],
  label: string,
): Promise<readonly PlannedOperation[]> {
  if (journey.command === 'db update') return planAndApply(journey, args, label);
  const count = getMigrationDirs(journey).length;
  const result = await run(journey, args);
  expect(result.exitCode, `${label}: ${JSON.stringify(engineError(result))}`).toBe(0);
  expect(parseJsonOutput<{ noOp: boolean }>(result).noOp, `${label}: no migration`).toBe(true);
  expect(getMigrationDirs(journey), `${label}: nothing written`).toHaveLength(count);
  return [];
}

/** `migration plan` does not take `--delete` between contracts of the same storage: it asks again, with two migrations as the route. */
async function expectSameStorageRefusal(
  journey: StoredNameJourney,
  args: readonly string[],
  label: string,
): Promise<void> {
  const error = await refusal(journey, args, label);
  expect(
    [error.code, flagsOf(error).some((flag) => flag?.includes('--delete'))],
    `${label}: ${JSON.stringify(error)}`,
  ).toEqual(['CLI.CONSENT_REQUIRED', false]);
  expect(error.why, label).toContain(
    "your change needs nothing in the database's structure to change, so db migrate would run no migration on the databases whose structure already matches your contract.",
  );
}

const models = (name: string, extra = '') => `// use prisma-8

model ${name} {
  id   Int    @id
  name String${extra}
  @@map("accounts")
}
`;

const ACCOUNT = models('Account');
const PERSON = models('Person');
const ACCOUNT_SEED = `INSERT INTO "accounts" (id, name) VALUES (1, 'ada'), (2, 'bob')`;
const ACCOUNT_ROWS = [
  { id: 1, name: 'ada' },
  { id: 2, name: 'bob' },
];
const MODEL_FLAGS = [
  'Run the command again with --rename Account:Person',
  'Run the command again with --delete Account',
];

const ACCOUNT_TO_PERSON =
  'Your contract removes model "Account" and adds model "Person", stored in the same place as "Account", so the rows of "Account" are still there. Renaming keeps them as rows of "Person".';

const SHARED_ANSWER =
  "Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.";

const NICK_TO_ALIAS =
  'Your contract removes field "User.nick" and adds field "User.alias", stored in the same place as "User.nick", so the values of "User.nick" are still there. Renaming keeps them as values of "User.alias".';

const accounts = (journey: StoredNameJourney) =>
  rows(journey, 'SELECT id, name FROM "accounts" ORDER BY id');

/** Model `Account` removed and model `Person` added in its table, with the same fields. */
export async function reusedTableJourney(
  journey: StoredNameJourney,
  answer: 'rename' | 'delete',
): Promise<void> {
  await start(journey, ACCOUNT, ACCOUNT_SEED, 'M1.01');
  await emit(journey, PERSON, 'M1.02');
  expect(
    await refusedFlags(journey, 'M1.03', ACCOUNT_TO_PERSON),
    'M1.03: asked about Account',
  ).toEqual(sameStorageFlags(journey, MODEL_FLAGS));

  if (answer === 'rename') {
    expect(await applySameStorage(journey, ['--rename', 'Account:Person'], 'M1.04')).toEqual([]);
    expect(await accounts(journey), 'M1.05: the rows read as Person').toEqual(ACCOUNT_ROWS);
    expect(
      await applySameStorage(journey, [], 'M1.06'),
      'M1.06: a further run asks nothing',
    ).toEqual([]);
    await expectSettled(journey, 'M1.07');
    return;
  }
  if (journey.command === 'migration plan') {
    await expectSameStorageRefusal(journey, ['--delete', 'Account'], 'M1.04');
    return;
  }
  const deleted = await run(journey, ['--delete', 'Account']);
  expect(deleted.exitCode, `M1.04: ${JSON.stringify(engineError(deleted))}`).toBe(0);
  expect(
    parseJsonOutput<{ plan: { operations: PlannedOperation[] } }>(deleted).plan.operations.map(
      ({ label, operationClass }) => ({ label, operationClass }),
    ),
  ).toEqual([{ label: 'Delete every row of "accounts"', operationClass: 'destructive' }]);
  expect(JSON.stringify(deleted.events), 'M1.04: what another database needs').toContain(
    JSON.stringify(
      'Your change needs nothing in the database\'s structure to change, so the databases whose structure already matches your contract share this run\'s answer: db update will not ask this question on any of them again. In each of those databases that still holds rows of "Account", delete those rows by hand. The database this run changed needs nothing more.',
    ),
  );
  expect(await accounts(journey), 'M1.05: Person starts with no rows').toEqual([]);
  await expectSettled(journey, 'M1.06');
}

/** The same change, where `Person` also adds a column, so the storage changes. */
export async function reusedTableWithNewColumnJourney(
  journey: StoredNameJourney,
  answer: 'rename' | 'delete',
  addColumn: PlannedOperation,
): Promise<void> {
  await start(journey, ACCOUNT, ACCOUNT_SEED, 'M2.01');
  await emit(journey, models('Person', '\n  age  Int?'), 'M2.02');
  expect(await refusedFlags(journey, 'M2.03'), 'M2.03: asked about Account').toEqual(MODEL_FLAGS);

  if (answer === 'rename') {
    expect(await planAndApply(journey, ['--rename', 'Account:Person'], 'M2.04')).toEqual([
      addColumn,
    ]);
    expect(
      await rows(journey, 'SELECT id, name, age FROM "accounts" ORDER BY id'),
      'M2.05: the rows read as Person',
    ).toEqual(ACCOUNT_ROWS.map((row) => ({ ...row, age: null })));
  } else {
    expect(await planAndApply(journey, ['--delete', 'Account'], 'M2.04')).toEqual([
      { label: 'Delete every row of "accounts"', operationClass: 'destructive' },
      addColumn,
    ]);
    expect(await accounts(journey), 'M2.05: Person starts with no rows').toEqual([]);
  }
  await expectSettled(journey, 'M2.06');
}

const referencedContract = (name: string) => `// use prisma-8

model ${name} {
  id     Int     @id
  name   String
  orders Order[]
  @@map("accounts")
}

model Order {
  id        Int @id
  accountId Int @map("account_id")
  account   ${name} @relation(fields: [accountId], references: [id], onDelete: Cascade)
  @@map("orders")
}
`;

const CASCADE_ADVICE =
  'Deleting rows of "accounts" also deletes the rows of "orders" that reference them, as the foreign keys\' ON DELETE says. To keep those rows, first change their references so that they no longer point at rows of "accounts".';

/**
 * `Account` removed and `Person` added in its table, where `Order` references the table with `ON DELETE CASCADE`: the question says that deleting the rows deletes the orders that reference them too, and `--delete` does. `migration plan` does not offer `--delete`, and its route deletes the rows by hand, so its question says it too.
 */
export async function reusedReferencedTableJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    referencedContract('Account'),
    `${ACCOUNT_SEED}; INSERT INTO "orders" (id, account_id) VALUES (10, 1), (11, 2)`,
    'M3.01',
  );
  await emit(journey, referencedContract('Person'), 'M3.02');
  const error = await refusal(journey, [], 'M3.03');
  if (journey.command === 'migration plan') {
    expect([error.code, flagsOf(error)], 'M3.03: asked about Account').toEqual([
      'CLI.CONSENT_REQUIRED',
      sameStorageFlags(journey, MODEL_FLAGS),
    ]);
    expect(
      error.why,
      'M3.03: the route deletes the rows by hand, so it says what that does',
    ).toContain(CASCADE_ADVICE);
    return;
  }
  expect([error.code, flagsOf(error), error.why], 'M3.03: asked about Account').toEqual([
    'CLI.CONSENT_REQUIRED',
    MODEL_FLAGS,
    `${ACCOUNT_TO_PERSON} Deleting deletes them, so "Person" starts empty. ${CASCADE_ADVICE} ${SHARED_ANSWER}`,
  ]);
  expect(await planAndApply(journey, ['--delete', 'Account'], 'M3.04')).toEqual([
    { label: 'Delete every row of "accounts"', operationClass: 'destructive' },
  ]);
  expect(
    [await accounts(journey), await rows(journey, 'SELECT id FROM "orders" ORDER BY id')],
    'M3.05: the cascade deleted the orders too',
  ).toEqual([[], []]);
  await expectSettled(journey, 'M3.06');
}

const unreferencedContract = `// use prisma-8

model Person {
  id   Int    @id
  name String
  @@map("accounts")
}

model Order {
  id        Int @id
  accountId Int @map("account_id")
  @@map("orders")
}
`;

/**
 * `Account` removed and `Person` added in its table, where `Order` references the table with `ON DELETE NO ACTION` and the change removes that reference: `--delete` drops the foreign key first, so the delete neither fails on it nor reaches the orders, which keep their rows.
 */
export async function reusedTableDroppedReferenceJourney(
  journey: StoredNameJourney,
): Promise<void> {
  await start(
    journey,
    referencedContract('Account').replace('onDelete: Cascade', 'onDelete: NoAction'),
    `${ACCOUNT_SEED}; INSERT INTO "orders" (id, account_id) VALUES (10, 1), (11, 2)`,
    'M8.01',
  );
  await emit(journey, unreferencedContract, 'M8.02');
  const error = await refusal(journey, [], 'M8.03');
  expect([error.code, flagsOf(error)], 'M8.03: asked about Account').toEqual([
    'CLI.CONSENT_REQUIRED',
    MODEL_FLAGS,
  ]);
  expect(error.why, 'M8.03: the delete does not act on the orders').not.toContain('"orders"');
  expect(await planAndApply(journey, ['--delete', 'Account'], 'M8.04')).toEqual([
    { label: 'Drop constraint "orders_account_id_fkey" on "orders"', operationClass: 'widening' },
    { label: 'Delete every row of "accounts"', operationClass: 'destructive' },
    { label: 'Drop index "orders_account_id_idx_3b48271c"', operationClass: 'widening' },
  ]);
  expect(
    [await accounts(journey), await rows(journey, 'SELECT id FROM "orders" ORDER BY id')],
    'M8.05: the orders keep their rows',
  ).toEqual([[], [{ id: 10 }, { id: 11 }]]);
  await expectSettled(journey, 'M8.06');
}

const notedContract = (name: string, removedModels: boolean) => `// use prisma-8

model ${name} {
  id     Int     @id
  name   String
  orders Order[]
  @@map("accounts")
}

model Order {
  id        Int @id
  accountId Int @map("account_id")
  account   ${name} @relation(fields: [accountId], references: [id], onDelete: Cascade)
${removedModels ? '  notes     Note[]\n  invoices  Invoice[]\n' : ''}  @@map("orders")
}

model Note {
  id      Int @id
  orderId Int @map("order_id")
${removedModels ? '  order   Order @relation(fields: [orderId], references: [id], onDelete: NoAction)\n' : ''}  @@map("notes")
}
${
  removedModels
    ? `
model Invoice {
  id      Int   @id
  orderId Int   @map("order_id")
  order   Order @relation(fields: [orderId], references: [id], onDelete: NoAction)
  @@map("invoices")
}
`
    : ''
}`;

/**
 * `Account` removed and `Person` added in its table, where `Order` references it with `ON DELETE CASCADE`, `Note` references `Order` with `ON DELETE NO ACTION`, a reference the change removes, and `Invoice`, a model the change removes, references `Order` with `ON DELETE NO ACTION`: `--delete` drops both foreign keys before the delete, so the cascade through the orders fails on neither, and the notes keep their rows.
 */
export async function reusedTableCascadeReachesDroppedReferenceJourney(
  journey: StoredNameJourney,
): Promise<void> {
  await start(
    journey,
    notedContract('Account', true),
    `${ACCOUNT_SEED}; INSERT INTO "orders" (id, account_id) VALUES (10, 1), (11, 2); INSERT INTO "notes" (id, order_id) VALUES (20, 10); INSERT INTO "invoices" (id, order_id) VALUES (30, 10)`,
    'M9.01',
  );
  await emit(journey, notedContract('Person', false), 'M9.02');
  const planned = await planAndApply(
    journey,
    ['--delete', 'Account', '--delete', 'Invoice'],
    'M9.03',
  );
  expect(planned.slice(0, 3), 'M9.03: both keys are dropped before the delete').toEqual([
    { label: 'Drop constraint "notes_order_id_fkey" on "notes"', operationClass: 'widening' },
    { label: 'Drop constraint "invoices_order_id_fkey" on "invoices"', operationClass: 'widening' },
    { label: 'Delete every row of "accounts"', operationClass: 'destructive' },
  ]);
  expect(
    [
      await accounts(journey),
      await rows(journey, 'SELECT id FROM "orders" ORDER BY id'),
      await rows(journey, 'SELECT id FROM "notes" ORDER BY id'),
    ],
    'M9.04: the cascade deleted the orders, and the notes keep their rows',
  ).toEqual([[], [], [{ id: 20 }]]);
  await expectSettled(journey, 'M9.05');
}

const fieldContract = (field: string) => `// use prisma-8

model User {
  id  Int     @id
  ${field} String? @map("n")
  @@map("users")
}
`;

/** Field `User.nick` removed and field `User.alias` added in its column. */
export async function reusedColumnJourney(
  journey: StoredNameJourney,
  answer: 'rename' | 'delete',
  deleteOperations: readonly PlannedOperation[],
): Promise<void> {
  await start(
    journey,
    fieldContract('nick'),
    `INSERT INTO "users" (id, n) VALUES (1, 'ada'), (2, NULL)`,
    'F1.01',
  );
  await emit(journey, fieldContract('alias'), 'F1.02');
  expect(
    await refusedFlags(journey, 'F1.03', NICK_TO_ALIAS),
    'F1.03: asked about User.nick',
  ).toEqual(
    sameStorageFlags(journey, [
      'Run the command again with --rename User.nick:User.alias',
      'Run the command again with --delete User.nick',
    ]),
  );
  const values = () => rows(journey, 'SELECT id, n FROM "users" ORDER BY id');

  if (answer === 'rename') {
    expect(await applySameStorage(journey, ['--rename', 'User.nick:User.alias'], 'F1.04')).toEqual(
      [],
    );
    expect(await values(), 'F1.05: the values read as alias').toEqual([
      { id: 1, n: 'ada' },
      { id: 2, n: null },
    ]);
    await expectSettled(journey, 'F1.06');
    return;
  }
  if (journey.command === 'migration plan') {
    await expectSameStorageRefusal(journey, ['--delete', 'User.nick'], 'F1.04');
    return;
  }
  expect(await planAndApply(journey, ['--delete', 'User.nick'], 'F1.04')).toEqual(deleteOperations);
  expect(await values(), 'F1.05: alias starts with no values').toEqual([
    { id: 1, n: null },
    { id: 2, n: null },
  ]);
  await expectSettled(journey, 'F1.06');
}

/** How the required field `User.nick`, and `User.alias` in its column, are written. */
export type RequiredReusedColumn = 'no default' | 'default' | 'enum' | 'unique';

const requiredFieldContract = (field: string, variant: RequiredReusedColumn, typeLine: string) => {
  const type = variant === 'enum' ? 'Kind' : 'String';
  const attributes = [
    ...(variant === 'unique' ? ['@unique'] : []),
    ...(variant === 'default' && field === 'alias' ? ['@default("none")'] : []),
    '@map("n")',
  ].join(' ');
  const kind =
    variant === 'enum' ? `enum Kind {\n${typeLine}  ADA = "ada"\n  BOB = "bob"\n}\n\n` : '';
  return `// use prisma-8

${kind}model User {
  id  Int     @id
  ${field} ${type} ${attributes}
  @@map("users")
}
`;
};

const DEFAULT_OR_STOP =
  'Deleting deletes them. "User.alias" is required, so each row takes its default, if the field has one that every row can hold. If not, and "User" has rows, the migration stops before changing anything.';

/**
 * Required field `User.nick` removed and required `User.alias` added in its column, on a table
 * with rows. `--delete` drops the column and adds it again: a text column gets a temporary value
 * in every row, one with a default gets the default, and an enum or unique column, which no one
 * value fits, is added only to an empty table, so the migration stops before changing anything.
 */
export async function requiredReusedColumnJourney(
  journey: StoredNameJourney,
  variant: RequiredReusedColumn,
  typeLine: string,
): Promise<void> {
  await start(
    journey,
    requiredFieldContract('nick', variant, typeLine),
    `INSERT INTO "users" (id, n) VALUES (1, 'ada'), (2, 'bob')`,
    'F4.01',
  );
  await emit(journey, requiredFieldContract('alias', variant, typeLine), 'F4.02');
  const deleting = {
    'no default':
      'Deleting deletes them. "User.alias" is required, so db update fills it with an empty string in every row, which you then replace with real values.',
    default: DEFAULT_OR_STOP,
    enum: DEFAULT_OR_STOP,
    unique: DEFAULT_OR_STOP,
  }[variant];
  const question = await refusal(journey, [], 'F4.03');
  expect(question.why, 'F4.03: what deleting does to the required field').toBe(
    [`${NICK_TO_ALIAS} ${deleting}`, ...(variant === 'default' ? [] : [SHARED_ANSWER])].join(' '),
  );
  const values = () => rows(journey, 'SELECT id, n FROM "users" ORDER BY id');
  if (variant === 'enum' || variant === 'unique') {
    const error = engineError(await run(journey, ['--delete', 'User.nick']));
    expect(
      error?.code,
      `F4.04: the migration stops, at its check on Postgres and at the copy SQLite rolls back: ${JSON.stringify(error)}`,
    ).toBe(
      journey.database.kind === 'sqlite'
        ? 'MIGRATION.EXECUTION_FAILED'
        : 'MIGRATION.PRECHECK_FAILED',
    );
    expect(await values(), 'F4.05: before changing anything').toEqual([
      { id: 1, n: 'ada' },
      { id: 2, n: 'bob' },
    ]);
    return;
  }
  if (variant === 'no default') {
    const deleted = await run(journey, ['--delete', 'User.nick']);
    expect(deleted.exitCode, `F4.04: ${JSON.stringify(engineError(deleted))}`).toBe(0);
    expect(JSON.stringify(deleted.events), 'F4.04: what another database needs').toContain(
      JSON.stringify(
        'Your change needs nothing in the database\'s structure to change, so the databases whose structure already matches your contract share this run\'s answer: db update will not ask this question on any of them again. In each of those databases that still holds values of "User.nick", set them to what "User.alias" should hold. The database this run changed needs nothing more.',
      ),
    );
  } else {
    await planAndApply(journey, ['--delete', 'User.nick'], 'F4.04');
  }
  const value = variant === 'default' ? 'none' : '';
  expect(await values(), 'F4.05: what "User.alias" starts with').toEqual([
    { id: 1, n: value },
    { id: 2, n: value },
  ]);
}

const indexedFieldContract = (field: string) => `// use prisma-8

model User {
  id  Int     @id
  ${field} String? @map("n")
  @@index([${field}], map: "users_n_idx")
  @@map("users")
}
`;

/**
 * Field `User.nick` removed and `User.alias` added in its column, which an index uses. SQLite drops such a column by rebuilding the table, and the question still names the field, not the table it rebuilds.
 */
export async function reusedIndexedColumnJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    indexedFieldContract('nick'),
    `INSERT INTO "users" (id, n) VALUES (1, 'ada'), (2, NULL)`,
    'F3.01',
  );
  await emit(journey, indexedFieldContract('alias'), 'F3.02');
  const error = await refusal(journey, [], 'F3.03');
  expect([error.code, flagsOf(error), error.why], 'F3.03: asked about User.nick').toEqual([
    'CLI.CONSENT_REQUIRED',
    [
      'Run the command again with --rename User.nick:User.alias',
      'Run the command again with --delete User.nick',
    ],
    `${NICK_TO_ALIAS} Deleting deletes them, so "User.alias" starts empty, or with its default if it has one. ${SHARED_ANSWER}`,
  ]);
  expect(await applySameStorage(journey, ['--rename', 'User.nick:User.alias'], 'F3.04')).toEqual(
    [],
  );
  expect(
    await rows(journey, 'SELECT id, n FROM "users" ORDER BY id'),
    'F3.05: the values read as alias',
  ).toEqual([
    { id: 1, n: 'ada' },
    { id: 2, n: null },
  ]);
  await expectSettled(journey, 'F3.06');
}

const statusContract = (members: string, required = false) => `// use prisma-8

enum Status {
  @@type("sqlite/text@1")
${members}}

model Task {
  id     Int     @id
  status Status${required ? '' : '?'}
  @@map("task")
}
`;

/** `Status.CANCELLED = "cancelled"` removed and `Status.VOIDED = "cancelled"` added. */
export async function reusedStoredValueJourney(
  journey: StoredNameJourney,
  answer: 'rename' | 'delete',
  typeLine: string,
): Promise<void> {
  const contract = (members: string) =>
    statusContract(members).replace('  @@type("sqlite/text@1")\n', typeLine);
  await start(
    journey,
    contract('  OPEN = "open"\n  CANCELLED = "cancelled"\n'),
    `INSERT INTO "task" (id, status) VALUES (1, 'open'), (2, 'cancelled')`,
    'E1.01',
  );
  await emit(journey, contract('  OPEN = "open"\n  VOIDED = "cancelled"\n'), 'E1.02');
  expect(
    await refusedFlags(
      journey,
      'E1.03',
      'Your contract removes enum value "Status.CANCELLED" and adds enum value "Status.VOIDED" with the same stored value, "cancelled". Renaming makes the rows that hold "cancelled" read as "Status.VOIDED".',
    ),
    'E1.03: asked about Status.CANCELLED',
  ).toEqual(
    sameStorageFlags(journey, [
      'Run the command again with --rename Status.CANCELLED:Status.VOIDED',
      'Run the command again with --delete Status.CANCELLED',
    ]),
  );
  const statuses = () => rows(journey, 'SELECT id, status FROM "task" ORDER BY id');

  if (answer === 'rename') {
    expect(
      await applySameStorage(journey, ['--rename', 'Status.CANCELLED:Status.VOIDED'], 'E1.04'),
    ).toEqual([]);
    expect(await statuses(), 'E1.05: the row reads as VOIDED').toEqual([
      { id: 1, status: 'open' },
      { id: 2, status: 'cancelled' },
    ]);
    expect(await applySameStorage(journey, [], 'E1.06'), 'E1.06: asks nothing again').toEqual([]);
    return;
  }
  if (journey.command === 'migration plan') {
    await expectSameStorageRefusal(journey, ['--delete', 'Status.CANCELLED'], 'E1.04');
    return;
  }
  expect(await planAndApply(journey, ['--delete', 'Status.CANCELLED'], 'E1.04')).toEqual([
    {
      label: 'Remove value "cancelled" from column "status" of "task"',
      operationClass: 'destructive',
    },
  ]);
  expect(await statuses(), 'E1.05: VOIDED starts with no rows').toEqual([
    { id: 1, status: 'open' },
    { id: 2, status: null },
  ]);
}

/**
 * `Role` with `A = "a"` and `B = "b"` becomes `V = "v"`, `N = "a"` and `B = "b"`: `--rename
 * Role.A:Role.V` moves the rows of `A` to `"v"` and `N` starts with none; `--rename Role.A:Role.N`
 * keeps them under `N`.
 */
export async function roleJourney(
  journey: StoredNameJourney,
  renamedTo: 'V' | 'N',
  typeLine: string,
): Promise<void> {
  const contract = (members: string) => `// use prisma-8

enum Role {
${typeLine}${members}}

model Member {
  id   Int   @id
  role Role?
  @@map("member")
}
`;
  await start(
    journey,
    contract('  A = "a"\n  B = "b"\n'),
    `INSERT INTO "member" (id, role) VALUES (1, 'a'), (2, 'b')`,
    'R1.01',
  );
  await emit(journey, contract('  V = "v"\n  N = "a"\n  B = "b"\n'), 'R1.02');
  expect(await refusedFlags(journey, 'R1.03'), 'R1.03: asked about Role.A').toEqual([
    "Run the command again with --rename 'Role.A:Role.<new name>'",
    'Run the command again with --delete Role.A',
  ]);
  const planned = await planAndApply(journey, ['--rename', `Role.A:Role.${renamedTo}`], 'R1.04');
  expect(
    planned.map(({ label }) => label).filter((label) => !label.includes('check constraint')),
    'R1.04: the stored values the rename rewrites, besides the enum check on Postgres',
  ).toEqual(renamedTo === 'V' ? ['Replace value "a" with "v" in column "role" of "member"'] : []);
  expect(await rows(journey, 'SELECT id, role FROM "member" ORDER BY id')).toEqual([
    { id: 1, role: renamedTo === 'V' ? 'v' : 'a' },
    { id: 2, role: 'b' },
  ]);
}

/** A required column: `--delete` of the removed member stops the apply at its check while rows hold the value. */
export async function requiredReusedStoredValueJourney(
  journey: StoredNameJourney,
  typeLine: string,
): Promise<void> {
  const contract = (members: string) =>
    statusContract(members, true).replace('  @@type("sqlite/text@1")\n', typeLine);
  await start(
    journey,
    contract('  OPEN = "open"\n  CANCELLED = "cancelled"\n'),
    `INSERT INTO "task" (id, status) VALUES (1, 'open'), (2, 'cancelled')`,
    'E2.01',
  );
  await emit(journey, contract('  OPEN = "open"\n  VOIDED = "cancelled"\n'), 'E2.02');
  const result = await run(journey, ['--delete', 'Status.CANCELLED']);
  const error = engineError(result);
  expect(
    [error?.code, (error?.nextActions ?? []).map(({ label }) => label)],
    'E2.03: the apply stops at its check, and the advice names the rename',
  ).toEqual([
    'MIGRATION.PRECHECK_FAILED',
    [
      'To keep that data, rename the removed enum value to the new one with the same stored value: run `prisma-test db update --rename Status.CANCELLED:Status.VOIDED`',
    ],
  ]);
  expect(
    await rows(journey, 'SELECT id, status FROM "task" ORDER BY id'),
    'E2.04: the rows are unchanged',
  ).toEqual([
    { id: 1, status: 'open' },
    { id: 2, status: 'cancelled' },
  ]);
}

const variantContract = (removed: string) => `// use prisma-8

model Task {
  id   Int    @id
  type String
  @@discriminator(type)
  @@map("task")
}

model Epic {
  scope String?
  @@base(Task, "epic")
}

${removed}`;

const BUG = `model Bug {
  severity String?
  @@base(Task, "bug")
  @@map("bug")
}
`;

const DEFECT = `model Defect {
  id       Int     @id
  severity String?
  @@map("bug")
}
`;

/**
 * Variant `Bug`, stored in table `bug` of its own, removed and root model `Defect` added in `bug`.
 * `--rename Bug:Defect` is refused, since the rows of `Bug` in `task` would keep a discriminator
 * value no variant has; `--delete Bug` deletes its rows in both tables.
 */
export async function removedVariantTableJourney(
  journey: StoredNameJourney,
  answer: 'rename' | 'delete',
): Promise<void> {
  await start(
    journey,
    variantContract(BUG),
    `INSERT INTO "task" (id, type) VALUES (1, 'bug'), (2, 'epic'); INSERT INTO "bug" (id, severity) VALUES (1, 'high')`,
    'V1.01',
  );
  await emit(journey, variantContract(DEFECT), 'V1.02');
  expect(await refusedFlags(journey, 'V1.03'), 'V1.03: asked about Bug').toEqual([
    'Run the command again with --delete Bug',
  ]);
  const stored = async () => [
    await rows(journey, 'SELECT id, type FROM "task" ORDER BY id'),
    await rows(journey, 'SELECT id, severity FROM "bug" ORDER BY id'),
  ];

  if (answer === 'rename') {
    const error = await refusal(journey, ['--rename', 'Bug:Defect'], 'V1.04');
    expect([error.code, error.why], 'V1.04: the rename is refused').toEqual([
      'MIGRATION.PLANNING_FAILED',
      'Cannot rename variant "Bug" to "Defect": "Defect" is not a variant, and the rows of "Bug" in its base table "task" would keep value "bug" in column "type", which no variant then has',
    ]);
    expect(flagsOf(error), 'V1.04: the routes').toEqual([
      'A rename keeps the rows where they are, and a model that is not a variant has no rows in "task". To let the data of "Bug" go, pass --delete Bug instead. To keep it, make the change in three plans with migration plan. First add "Defect" in a table that no model uses, and copy the data of "Bug" into it in a dataTransform of that plan\'s migration.ts. Then remove "Bug" with --delete Bug. Then give "Defect" table "bug" again with @@map, which is planned as a rename of its table.',
    ]);
    expect(await stored(), 'V1.05: the rows are unchanged').toEqual([
      [
        { id: 1, type: 'bug' },
        { id: 2, type: 'epic' },
      ],
      [{ id: 1, severity: 'high' }],
    ]);
    return;
  }
  await planAndApply(journey, ['--delete', 'Bug'], 'V1.04');
  expect(await stored(), 'V1.05: the rows of Bug are deleted in both tables').toEqual([
    [{ id: 2, type: 'epic' }],
    [],
  ]);
  await expectSettled(journey, 'V1.06');
}

const swapContract = (userTable: string, accountTable: string) => `// use prisma-8

model User {
  id   Int    @id
  name String
  @@map("${userTable}")
}

model Account {
  id   Int    @id
  name String
  @@map("${accountTable}")
}
`;

/** Two models of the same shape swap tables, which leaves the storage unchanged: both commands refuse the swap, as for any swap. */
export async function identicalSwapJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    swapContract('users', 'accounts'),
    `INSERT INTO "users" (id, name) VALUES (1, 'user'); INSERT INTO "accounts" (id, name) VALUES (1, 'account')`,
    'S1.01',
  );
  await emit(journey, swapContract('accounts', 'users'), 'S1.02');
  const error = await refusal(journey, [], 'S1.03');
  expect([error.code, error.why], 'S1.03: the swap is refused').toEqual([
    'MIGRATION.PLANNING_FAILED',
    'Cannot rename table "accounts" to "users": table "users" is renamed in the same plan',
  ]);
}

/**
 * The same change through `db update --db <url>`, which advances no ref: the run still replaces the
 * snapshot of the contract the database is at, so a second run asks nothing.
 */
export async function reusedTableWithDbFlagJourney(
  journey: StoredNameJourney,
  url: string,
): Promise<void> {
  await start(journey, ACCOUNT, ACCOUNT_SEED, 'M4.01');
  await emit(journey, PERSON, 'M4.02');
  expect(await planAndApply(journey, ['--db', url, '--rename', 'Account:Person'], 'M4.03')).toEqual(
    [],
  );
  expect(
    await planAndApply(journey, ['--db', url], 'M4.04'),
    'M4.04: a second run asks nothing',
  ).toEqual([]);
  expect(await accounts(journey), 'M4.05: the rows read as Person').toEqual(ACCOUNT_ROWS);
}

const keyColumnContract = (field: string, referenced: string) => `// use prisma-8

model User {
  ${field}
  name  String
  posts Post[]
  @@map("users")
}

model Post {
  id       Int  @id
  authorId Int  @map("author_id")
  author   User @relation(fields: [authorId], references: [${referenced}])
  @@map("posts")
}
`;

/**
 * Field `User.id`, the primary key that `Post` references, removed and `User.userId` added in its
 * column: the plan refuses to drop the column, so no question offers `--delete`, and names the
 * rename, which keeps the values and the references.
 */
export async function reusedKeyColumnJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    keyColumnContract('id     Int @id', 'id'),
    `INSERT INTO "users" (id, name) VALUES (1, 'ada'); INSERT INTO "posts" (id, author_id) VALUES (10, 1)`,
    'K1.01',
  );
  await emit(journey, keyColumnContract('userId Int @id @map("id")', 'userId'), 'K1.02');
  const error = await refusal(journey, [], 'K1.03');
  expect([error.code, error.why, flagsOf(error)], 'K1.03: the drop is refused').toEqual([
    'MIGRATION.PLANNING_FAILED',
    'Cannot drop column "users"."id": it is the primary key of table "users", and column "author_id" of table "posts" refers to it',
    [
      `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. "id" is the primary key of table "users", and column "author_id" of table "posts" refers to it, so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. To give "User.userId" its own values, pass that rename, then, in each database you run it against, ${journey.database.kind === 'sqlite' ? 'make these changes yourself, in this order: turn foreign key checks off with `PRAGMA foreign_keys = OFF`, give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, turn them on again with `PRAGMA foreign_keys = ON`, and run `PRAGMA foreign_key_check`, which lists every row that refers to no row. With foreign key checks on, that foreign key stops either value change. SQLite starts each connection with foreign key checks off, and ignores `PRAGMA foreign_keys` inside a transaction.' : 'make these changes yourself, in this order: drop the foreign key of column "author_id" of table "posts", give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change.'}`,
    ],
  ]);
  expect(await applySameStorage(journey, ['--rename', 'User.id:User.userId'], 'K1.04')).toEqual([]);
  expect(
    [
      await rows(journey, 'SELECT id, name FROM "users" ORDER BY id'),
      await rows(journey, 'SELECT id, author_id FROM "posts" ORDER BY id'),
    ],
    'K1.05: the values and the references are kept',
  ).toEqual([[{ id: 1, name: 'ada' }], [{ id: 10, author_id: 1 }]]);
  if (journey.database.kind === 'sqlite') {
    await expect(
      execute(journey, 'PRAGMA foreign_keys = ON; UPDATE "users" SET id = 2 WHERE id = 1'),
      'K1.06: with foreign key checks on, the foreign key stops the first value change',
    ).rejects.toThrow('FOREIGN KEY constraint failed');
    await execute(
      journey,
      'PRAGMA foreign_keys = OFF; UPDATE "users" SET id = 2 WHERE id = 1; UPDATE "posts" SET author_id = 2 WHERE author_id = 1; PRAGMA foreign_keys = ON',
    );
    expect(
      [
        await rows(journey, 'SELECT id, name FROM "users" ORDER BY id'),
        await rows(journey, 'SELECT id, author_id FROM "posts" ORDER BY id'),
        await rows(journey, 'PRAGMA foreign_key_check'),
      ],
      'K1.07: the route as written gives the new values and the references to them',
    ).toEqual([[{ id: 2, name: 'ada' }], [{ id: 10, author_id: 2 }], []]);
  }
  await expectSettled(journey, 'K1.08');
}

const checkedFieldContract = (field: string) => `// use prisma-8

enum Status {
  @@type("pg/text@1")
  OPEN = "open"
  DONE = "done"
}

model User {
  id     Int     @id
  ${field} String? @map("n")
  status Status
  @@map("users")
}
`;

/**
 * Field `User.nick` removed and `User.alias` added in its column, in a table whose `status` column
 * has a check: `--delete` drops and adds only the column, and leaves the check of `status` as the
 * database has it.
 */
export async function reusedColumnBesideCheckJourney(journey: StoredNameJourney): Promise<void> {
  await start(
    journey,
    checkedFieldContract('nick '),
    `INSERT INTO "users" (id, n, status) VALUES (1, 'ada', 'open')`,
    'C1.01',
  );
  await emit(journey, checkedFieldContract('alias'), 'C1.02');
  expect(await planAndApply(journey, ['--delete', 'User.nick'], 'C1.03')).toEqual([
    { label: 'Drop column "n" from "users"', operationClass: 'destructive' },
    { label: 'Add column "n" to "users"', operationClass: 'additive' },
  ]);
  expect(await rows(journey, 'SELECT id, n, status FROM "users" ORDER BY id')).toEqual([
    { id: 1, n: null, status: 'open' },
  ]);
  await expectSettled(journey, 'C1.04');
}
