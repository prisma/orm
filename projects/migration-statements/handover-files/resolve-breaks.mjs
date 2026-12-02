import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { apiFingerprint } from '../../scripts/public-api/fingerprint.mjs';

const HUNK = /<<<<<<< HEAD\n([\s\S]*?)=======\n([\s\S]*?)>>>>>>> [0-9a-f]+\n/g;
const reasonOf = (block) => JSON.parse(block.match(/"reason": ("(?:[^"\\]|\\.)*")/)[1]);

function mergedReason(ours, main) {
  if (ours === main) return main;
  let i = 0;
  while (i < Math.min(ours.length, main.length) && ours[i] === main[i]) i++;
  const boundary = ours.lastIndexOf('. ', i);
  const start = i === main.length || i === main.length - 1 ? i : boundary === -1 ? 0 : boundary + 2;
  const added = ours.slice(start).trim();
  if (added === '' || main.includes(added)) return main;
  return `${main.trimEnd()} ${added}`;
}

for (const file of process.argv.slice(2)) {
  const text = readFileSync(file, 'utf8');
  const resolved = text.replace(HUNK, (_, ours, main) => {
    const reason = mergedReason(reasonOf(ours), reasonOf(main));
    return ours.replace(/"reason": "(?:[^"\\]|\\.)*"/, `"reason": ${JSON.stringify(reason)}`);
  });
  const records = JSON.parse(resolved);
  const api = readFileSync(join(dirname(file), 'api.txt'), 'utf8');
  let changed = 0;
  for (const record of records) {
    const fingerprint = apiFingerprint(api, record.path, record.export);
    if (record.fingerprint !== fingerprint) {
      record.fingerprint = fingerprint;
      changed++;
    }
  }
  writeFileSync(file, `${JSON.stringify(records, null, 2)}\n`);
  console.log(file, records.length, 'records,', changed, 'fingerprints recomputed');
}
