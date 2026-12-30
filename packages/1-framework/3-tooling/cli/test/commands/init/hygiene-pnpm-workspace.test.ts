import { describe, expect, it } from 'vitest';
import {
  PnpmWorkspaceParseError,
  planEsbuildSkip,
} from '../../../src/commands/init/hygiene-pnpm-workspace';

const SKIPPED = 'allowBuilds:\n  esbuild: false\n';

describe('planEsbuildSkip', () => {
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
      'an empty allowBuilds with a comment, in a file with its own indentation',
      'packages:\n    - a\nallowBuilds: # none yet\n\ncatalog:\n    a: 1.0.0\n',
      'packages:\n    - a\nallowBuilds: # none yet\n  esbuild: false\n\ncatalog:\n    a: 1.0.0\n',
    ],
    [
      'a null allowBuilds with a comment',
      'allowBuilds: null # none yet\n',
      'allowBuilds: # none yet\n  esbuild: false\n',
    ],
    [
      'no value for esbuild, with a comment',
      'allowBuilds:\n  esbuild: # decide\n  sharp: true\n',
      'allowBuilds:\n  esbuild: false # decide\n  sharp: true\n',
    ],
    [
      'an alias that decides nothing',
      'x: &v later\nallowBuilds:\n  esbuild: *v\n',
      'x: &v later\nallowBuilds:\n  esbuild: false\n',
    ],
    [
      'a merged placeholder',
      'x: &d\n  esbuild: later\nallowBuilds:\n  <<: *d\n',
      'x: &d\n  esbuild: later\nallowBuilds:\n  <<: *d\n  esbuild: false\n',
    ],
    ['the check left on', 'strictDepBuilds: true\n', `strictDepBuilds: true\n${SKIPPED}`],
    [
      'an empty allowBuilds in braces, leaving the rest of the file alone',
      'packages:\n- a\nallowBuilds: {}\nlimit: 0x1F\n',
      'packages:\n- a\nallowBuilds:\n  esbuild: false\nlimit: 0x1F\n',
    ],
    [
      'an empty allowBuilds in braces, with a comment',
      'allowBuilds: {} # none yet\n',
      'allowBuilds: # none yet\n  esbuild: false\n',
    ],
    [
      'an allowBuilds in braces over several lines, beside a number JavaScript would round',
      'packages:\n- a\nallowBuilds: {\n  sharp: true, # images\n}\nx: 9007199254740993\n',
      'packages:\n- a\nallowBuilds: {\n  sharp: true, esbuild: false, # images\n}\nx: 9007199254740993\n',
    ],
    [
      'an allowBuilds that comes from a merge, beside a number JavaScript would round',
      'x: &x\n  allowBuilds:\n    sharp: true\n<<: *x\ny: 9007199254740993\n',
      'x: &x\n  allowBuilds:\n    sharp: true\n<<: *x\ny: 9007199254740993\nallowBuilds:\n  sharp: true\n  esbuild: false\n',
    ],
    [
      'an allowBuilds in braces',
      '# ours\nallowBuilds: { sharp: true }\n',
      '# ours\nallowBuilds: { sharp: true, esbuild: false }\n',
    ],
  ])('skips the script given %s', (_, existing, expected) => {
    expect(planEsbuildSkip(existing)).toEqual({ kind: 'edit', content: expected });
  });

  it.each([
    'allowBuilds:\n  esbuild: true\n',
    'allowBuilds:\n  esbuild: false\n',
    'allowBuilds: { "esbuild": true }\n',
    'x: &v true\nallowBuilds:\n  esbuild: *v\n',
    'x: &d\n  esbuild: true\nallowBuilds:\n  <<: *d\n  sharp: true\n',
    'x: &a\n  esbuild: true\nallowBuilds: *a\n',
    'strictDepBuilds: false\n',
    'dangerouslyAllowAllBuilds: true\nallowBuilds:\n  sharp: true\n',
    "allowBuilds:\n  esbuild: true\n  'esbuild@0.28.2': false\n",
  ])('leaves a decision the project made: %j', (existing) => {
    expect(planEsbuildSkip(existing)).toEqual({ kind: 'decided' });
  });

  it.each([
    'x: &a\n  sharp: true\nallowBuilds: *a\n',
    'x: &n\nallowBuilds: *n\n',
    'allowBuilds: &a\n  sharp: true\nother: *a\n',
    'allowBuilds: &n\nother: *n\n',
    '{ packages: [a], x: 9007199254740993 }\n',
  ])('leaves a file it cannot add the line to without changing other values: %j', (existing) => {
    expect(planEsbuildSkip(existing)).toEqual({ kind: 'shared' });
  });

  it('edits an allowBuilds whose anchor nothing uses', () => {
    expect(planEsbuildSkip('allowBuilds: &a\n  sharp: true\n')).toEqual({
      kind: 'edit',
      content: 'allowBuilds: &a\n  sharp: true\n  esbuild: false\n',
    });
  });

  it('names the entries when only versions are decided', () => {
    expect(
      planEsbuildSkip(
        'allowBuilds:\n  esbuild@0.25.11 || 0.27.2: true\n  esbuild@0.20.0: false\n  esbuild: later\n',
      ),
    ).toEqual({
      kind: 'decided-for-versions',
      entries: ['esbuild@0.25.11 || 0.27.2', 'esbuild@0.20.0'],
    });
  });

  it.each([
    ['allowBuilds: [oops\n', /./],
    ['a: 1\na: 2\n', /unique/],
    ['- a\n', /top level is not a mapping/],
    ['allowBuilds:\n  - esbuild\n', /`allowBuilds` is not a mapping/],
  ])('refuses %j', (existing, message) => {
    expect(() => planEsbuildSkip(existing)).toThrow(PnpmWorkspaceParseError);
    expect(() => planEsbuildSkip(existing)).toThrow(message);
  });
});
