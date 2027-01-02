const { PrismaClient } = require('@prisma/client');
const { MongoClient, ObjectId } = require('mongodb');
(async () => {
  const p = new PrismaClient();
  const c = new MongoClient(process.env.DATABASE_URL);
  const db = c.db('r6');
  const names = new Map();
  const id = (name) => {
    const value = new ObjectId();
    names.set(value.toHexString(), name);
    return value;
  };
  const show = (value) => (value instanceof ObjectId ? names.get(value.toHexString()) : value);
  const attempt = async (what, stored, run) => {
    for (const [name, documents] of Object.entries(stored)) {
      if (documents.length > 0) await db.collection(name).insertMany(documents);
    }
    let result = 'succeeds';
    try {
      await run();
    } catch (e) {
      result = `FAILS ${e.code ?? e.name}`;
    }
    console.log(`${what}: ${result}; left:`);
    for (const name of Object.keys(stored)) {
      const left = await db.collection(name).find().sort({ _id: 1 }).toArray();
      const shown = left.map((d) =>
        Object.fromEntries(Object.entries(d).map(([key, value]) => [key, show(value)])),
      );
      console.log(`  ${name} ${JSON.stringify(shown)}`);
      await db.collection(name).deleteMany({});
    }
  };

  for (const low of ['LowRestrict', 'LowCascade']) {
    const top = id('top');
    const mid = id('mid');
    await attempt(
      `delete Top <- Cascade, @@ignore Mid <- ${low}, @@ignore`,
      { Top: [{ _id: top }], Mid: [{ _id: mid, k: top }], [low]: [{ _id: id('low'), k: mid }] },
      () => p.top.delete({ where: { id: top.toHexString() } }),
    );
  }

  for (const x of ['R', 'C']) {
    const person = id('person');
    await attempt(
      `delete Person <- SetNull Comment.authorId <- onUpdate ${x === 'R' ? 'Restrict' : 'Cascade'} Note`,
      {
        Person: [{ _id: person }],
        [`Comment${x}`]: [{ _id: id('comment'), authorId: person }],
        [`Note${x}`]: [{ _id: id('note'), k: person }],
      },
      () => p.person.delete({ where: { id: person.toHexString() } }),
    );
  }

  for (const x of ['N', 'R']) {
    const action = x === 'N' ? 'NoAction' : 'Restrict';
    const project = id('project');
    const parent = id('parent');
    await attempt(
      `delete Project <- Cascade Task <- ${action} its subtask in the same project`,
      {
        Project: [{ _id: project }],
        [`Task${x}`]: [
          { _id: parent, projectId: project },
          { _id: id('child'), projectId: project, parentId: parent },
        ],
      },
      () => p.project.delete({ where: { id: project.toHexString() } }),
    );
  }

  const gone = id('gone');
  await attempt(
    'delete a Project that is gone, with a Cascade Task that still refers to it',
    { TaskN: [{ _id: id('task'), projectId: gone }] },
    () => p.project.delete({ where: { id: gone.toHexString() } }),
  );

  for (const x of ['R', 'C']) {
    const account = id('account');
    await attempt(
      `change Account.email <- onUpdate Cascade Login.accountEmail <- onUpdate ${x === 'R' ? 'Restrict' : 'Cascade'} Device`,
      {
        Account: [{ _id: account, email: 'old' }],
        Login: [{ _id: id('login'), accountEmail: 'old' }],
        [`Device${x}`]: [{ _id: id('device'), k: 'old' }],
      },
      () => p.account.update({ where: { id: account.toHexString() }, data: { email: 'new' } }),
    );
  }

  const changes = {
    delete: (model, where) => p[model].delete({ where }),
    change: (model, where, data) => p[model].update({ where, data }),
  };
  for (const [what, run] of Object.entries(changes)) {
    for (const [state, value] of Object.entries({
      null: { slug: null },
      missing: {},
      "'red'": { slug: 'red' },
    })) {
      const team = id('team');
      await attempt(
        `${what} a Team whose slug is ${state} <- Cascade Member, Restrict Domain`,
        {
          Team: [{ _id: team, ...value }],
          Member: [
            { _id: id('member of red'), k: 'red' },
            { _id: id('member with null'), k: null },
            { _id: id('member without key') },
          ],
          Domain: [{ _id: id('domain with null'), k: null }, { _id: id('domain without key') }],
        },
        () => run('team', { id: team.toHexString() }, { slug: 'green' }),
      );
    }
    const room = id('room');
    await attempt(
      `${what} a Room whose number is null <- Cascade Seat, key of two fields`,
      {
        Room: [{ _id: room, building: 'A', number: null }],
        Seat: [
          { _id: id('seat with null'), building: 'A', number: null },
          { _id: id('seat without number'), building: 'A' },
        ],
      },
      () => run('room', { id: room.toHexString() }, { number: '1' }),
    );
  }
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
