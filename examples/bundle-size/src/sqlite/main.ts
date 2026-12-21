import sqlite from '@prisma/orm-sqlite/runtime';
import { contract } from './contract';

const db = sqlite({ contract });

async function main(): Promise<void> {
  const databasePath = process.env['SQLITE_PATH'];
  if (!databasePath) {
    console.error('SQLITE_PATH is required');
    process.exitCode = 1;
    return;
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
