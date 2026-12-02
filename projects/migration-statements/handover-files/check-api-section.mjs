import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { apiChanges, checkDescription, failureMessage, readChangedFiles } from '../../.github/workflows/scripts/api-changes.mjs';
const [base, bodyFile] = process.argv.slice(2);
const git = (args) => execFileSync('git', args.map((a) => a.replace(/^HEAD\^1(?=:|$)/, base)), { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
const groups = apiChanges(readChangedFiles({ git }));
console.log("names checked:", groups.flatMap(g => g.exports).length);
const result = checkDescription(readFileSync(bodyFile, 'utf8'), groups);
console.log(result.missing.length === 0 && result.withoutReason.length === 0 ? 'ok' : failureMessage(result, groups));
