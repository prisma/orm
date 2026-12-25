import { buildTree, requireNotKept } from './builds.ts';
import { main } from './tools.ts';

await main(async () => {
  const name = process.argv[2] ?? '';
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(name) || ['release', 'tree', 'pg', 'prisma7'].includes(name)) {
    throw new Error(
      'Usage: pnpm keep <name>, in small letters, and not release, tree, pg or prisma7',
    );
  }
  requireNotKept(name);
  await buildTree(name);
  console.error(`Kept. Compare the working tree with it: pnpm compare ${name} tree`);
});
