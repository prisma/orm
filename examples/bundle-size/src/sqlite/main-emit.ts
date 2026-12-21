import { db } from './generated/db';

async function main(): Promise<void> {
  const databasePath = process.env['SQLITE_PATH'];
  if (!databasePath) {
    throw new Error('SQLITE_PATH is required');
  }
  const runtime = await db.connect({ path: databasePath });
  try {
    const notes = await runtime.query(db.sql.Note.select('id').limit(10).build());
    console.log(JSON.stringify(notes, null, 2));
  } finally {
    await db.close();
  }
}

await main();
