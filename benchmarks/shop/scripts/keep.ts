import { buildTree, prepareBuilds, requireNotKept } from './builds.ts';
import { main } from './tools.ts';

await main(async () => {
  const name = process.argv[2] ?? '';
  const taken = ['release', 'tree', 'pg', 'prisma7', 'results'];
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(name) || taken.includes(name)) {
    throw new Error(`Usage: pnpm keep <name>, in small letters, and none of ${taken.join(', ')}`);
  }
  requireNotKept(name);
  await buildTree(name);
  await prepareBuilds([name]);
  console.error(`Kept. Compare the working tree with it: pnpm compare ${name} tree`);
});
