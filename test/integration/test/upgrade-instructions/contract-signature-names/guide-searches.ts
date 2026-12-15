import {
  EXPORTS,
  MEMBERS,
} from '../../../../../skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names';

const longestFirst = (names: readonly string[]): string =>
  [...names].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0)).join('|');

const EXCLUDED =
  '--exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading';

/** The guides' detection of a file that imports a renamed name from an `@prisma/orm-*` package. */
export function importedNamesPattern(): string {
  return `(?<![\\w$])(?:${longestFirst(Object.keys(EXPORTS))})(?![\\w$])[^;]*?\\bfrom\\s*['"]@prisma/orm-`;
}

/** The guides' detection of a renamed member read, written as a key, or declared, in a file that imports from Prisma. */
export function membersPattern(): string {
  const members = longestFirst(Object.keys(MEMBERS));
  return `@prisma/orm-[\\s\\S]*(?:\\.\\s*(?:${members})(?![\\w$])|(?:(?<!\\$)\\{|[,;])\\s*(?:(?:readonly|async|public|private|protected|static|override)\\s+)*(?:${members})\\s*\\??\\s*[:(]|\\breadonly\\s+(?:${members})\\s*=)`;
}

/** The guides' search for old names the script left. */
export function leftoverNamesSearch(): string {
  const names = [...Object.keys(EXPORTS), ...Object.keys(MEMBERS)].sort();
  return `grep -rnwE ${EXCLUDED} '${names.join('|')}' .`;
}

/** The guides' search for code that reads `marker` or `markerHash` from `--json` output. */
export function jsonReadersSearch(): string {
  return `grep -rnE ${EXCLUDED} '\\.marker(Hash)?\\b|\\[.marker(Hash)?.\\]|\\{[^}]*\\bmarker(Hash)?\\b[^}]*\\}[[:space:]]*[=:)]' .`;
}
