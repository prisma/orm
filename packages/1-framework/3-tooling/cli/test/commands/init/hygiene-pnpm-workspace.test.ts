import { describe, expect, it } from 'vitest';
import {
  PnpmWorkspaceParseError,
  skipEsbuildBuildScript,
} from '../../../src/commands/init/hygiene-pnpm-workspace';

const SKIPPED = 'allowBuilds:\n  esbuild: false\n';

describe('skipEsbuildBuildScript', () => {
  it.each([
    ['no file', undefined, SKIPPED],
    ['an empty file', '', SKIPPED],
    ['a file of comments', '# ours\n', `# ours\n${SKIPPED}`],
    ['no final newline', 'packages:\n- apps/*', `packages:\n- apps/*\n${SKIPPED}`],
    [
      'comments, quotes and spacing of its own',
      "packages:\n- 'apps/*'   # apps\n\n\n# versions\ncatalog:\n    a:   1.0.0\n",
      `packages:\n- 'apps/*'   # apps\n\n\n# versions\ncatalog:\n    a:   1.0.0\n${SKIPPED}`,
    ],
    [
      'CRLF line endings',
      'packages:\r\n  - a\r\n',
      'packages:\r\n  - a\r\nallowBuilds:\r\n  esbuild: false\r\n',
    ],
    [
      "pnpm's placeholder",
      'allowBuilds:\n  esbuild: set this to true or false # decide\n  sharp: true\n',
      'allowBuilds:\n  esbuild: false # decide\n  sharp: true\n',
    ],
    ['a quoted false', "allowBuilds:\n  esbuild: 'false'\n", SKIPPED],
    ['no value for esbuild', 'allowBuilds:\n  esbuild:\n', SKIPPED],
    ['an empty allowBuilds', 'allowBuilds:\n', SKIPPED],
    [
      'other packages in allowBuilds',
      'allowBuilds:\n    # images\n    sharp: true # yes\n    # none\n\ncatalog:\n    a: 1.0.0\n',
      'allowBuilds:\n    # images\n    sharp: true # yes\n    esbuild: false\n    # none\n\ncatalog:\n    a: 1.0.0\n',
    ],
    [
      'allowBuilds last, with no final newline',
      'allowBuilds:\n  sharp: true',
      'allowBuilds:\n  sharp: true\n  esbuild: false\n',
    ],
    [
      'an allowBuilds in braces',
      '# ours\nallowBuilds: { sharp: true }\n',
      '# ours\nallowBuilds: { sharp: true, esbuild: false }\n',
    ],
  ])('skips the script given %s', (_, existing, expected) => {
    expect(skipEsbuildBuildScript(existing)).toBe(expected);
  });

  it.each([
    'allowBuilds:\n  esbuild: true\n',
    'allowBuilds:\n  esbuild: false\n',
    'allowBuilds: { "esbuild": true }\n',
    "allowBuilds:\n  'esbuild@0.28.2': true\n",
  ])('leaves a decision the project made: %j', (existing) => {
    expect(skipEsbuildBuildScript(existing)).toBeNull();
  });

  it.each([
    ['allowBuilds: [oops\n', /./],
    ['a: 1\na: 2\n', /unique/],
    ['- a\n', /top level is not a mapping/],
    ['allowBuilds:\n  - esbuild\n', /`allowBuilds` is not a mapping/],
  ])('refuses %j', (existing, message) => {
    expect(() => skipEsbuildBuildScript(existing)).toThrow(PnpmWorkspaceParseError);
    expect(() => skipEsbuildBuildScript(existing)).toThrow(message);
  });
});
