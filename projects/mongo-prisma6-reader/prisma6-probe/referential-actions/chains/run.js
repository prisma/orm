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
    for (const sameProject of [true, false]) {
      const project = id('project');
      const other = id('other project');
      const parent = id('parent');
      await attempt(
        `delete Project <- Cascade Task <- ${action} its subtask in ${sameProject ? 'the same' : 'another'} project`,
        {
          Project: [{ _id: project }, { _id: other }],
          [`Task${x}`]: [
            { _id: parent, projectId: project },
            { _id: id('child'), projectId: sameProject ? project : other, parentId: parent },
          ],
        },
        () => p.project.delete({ where: { id: project.toHexString() } }),
      );
    }
    const project = id('project');
    const parent = id('parent');
    const child = id('child');
    await attempt(
      `deleteMany of a task and its ${action} subtask together`,
      {
        Project: [{ _id: project }],
        [`Task${x}`]: [
          { _id: parent, projectId: project },
          { _id: child, projectId: project, parentId: parent },
        ],
      },
      () => p[`task${x}`].deleteMany({ where: { projectId: project.toHexString() } }),
    );
  }

  const ada = id('ada');
  await attempt(
    'change Account.email to a taken value, with onUpdate Cascade Login',
    {
      Account: [
        { _id: ada, email: 'ada' },
        { _id: id('grace'), email: 'grace' },
      ],
      Login: [
        { _id: id('login of ada'), accountEmail: 'ada' },
        { _id: id('login of grace'), accountEmail: 'grace' },
      ],
    },
    () => p.account.update({ where: { id: ada.toHexString() }, data: { email: 'grace' } }),
  );

  const gone = id('gone');
  await attempt(
    'delete a Project that is gone, with a Cascade Task that still refers to it',
    { TaskN: [{ _id: id('task'), projectId: gone }] },
    () => p.project.delete({ where: { id: gone.toHexString() } }),
  );
  await p.$disconnect();
  await c.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
