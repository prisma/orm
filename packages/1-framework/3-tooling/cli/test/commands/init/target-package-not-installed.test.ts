import { describe, expect, it } from 'vitest';
import {
  errorInitRequiredPeersNotInstalled,
  errorInitTargetPackageNotInstalled,
  IF_SOMETHING_PINS_IT,
} from '../../../src/commands/init/errors';

const INIT_AGAIN = {
  kind: 'run-command',
  label: 'Then run this command again, with the flags you gave',
  command: '{bin} orm init',
};

const WITHOUT_PLUG_N_PLAY = [
  {
    kind: 'edit-file',
    label:
      "If the project uses Yarn Plug'n'Play, which `prisma orm init` does not support, set `nodeLinker: node-modules` in `.yarnrc.yml`",
  },
  { kind: 'run-command', label: 'Then run this command', command: 'yarn install' },
  INIT_AGAIN,
];

const IF_PINNED = { kind: 'user-choice', label: IF_SOMETHING_PINS_IT };

function afterInstall(manager: string) {
  return [
    {
      kind: 'user-choice',
      label: `Check that \`${manager} add @prisma/orm-postgres pg\` makes @prisma/orm-postgres resolvable from this directory`,
    },
    INIT_AGAIN,
  ];
}

function underSkipInstall(manager: string) {
  return [
    {
      kind: 'run-command',
      label: 'Install it',
      command: `${manager} add @prisma/orm-postgres pg`,
    },
    IF_PINNED,
    {
      kind: 'run-command',
      label:
        'Then run this command again, with the flags you gave, or run it without `--skip-install`',
      command: '{bin} orm init',
    },
  ];
}

describe('the next actions of CLI.INIT_TARGET_PACKAGE_NOT_INSTALLED', () => {
  it.each([
    ['after an install', 'yarn add @prisma/orm-postgres pg', afterInstall('yarn')],
    ['under --skip-install', undefined, underSkipInstall('yarn')],
  ])("say what to do about Yarn Plug'n'Play %s in a Yarn project", (_case, ranCommand, advice) => {
    const error = errorInitTargetPackageNotInstalled({
      packageName: '@prisma/orm-postgres',
      installCommand: 'yarn add @prisma/orm-postgres pg',
      ranCommand,
      unlisted: false,
      packageManager: 'yarn',
    });

    expect(error.nextActions).toEqual([...advice, ...WITHOUT_PLUG_N_PLAY]);
  });

  it('say nothing about Yarn in a project on another package manager', () => {
    const error = errorInitTargetPackageNotInstalled({
      packageName: '@prisma/orm-postgres',
      installCommand: 'pnpm add @prisma/orm-postgres pg',
      ranCommand: 'pnpm add @prisma/orm-postgres pg',
      unlisted: false,
      packageManager: 'pnpm',
    });

    expect(error.nextActions).toEqual(afterInstall('pnpm'));
  });
});

describe('the advice to install what --skip-install left out', () => {
  it('follows the command for the database package with what to do if something pins it', () => {
    const error = errorInitTargetPackageNotInstalled({
      packageName: '@prisma/orm-postgres',
      installCommand: 'pnpm add @prisma/orm-postgres pg',
      ranCommand: undefined,
      unlisted: false,
      packageManager: 'pnpm',
    });

    expect(error.nextActions).toEqual(underSkipInstall('pnpm'));
  });

  it('follows the command for missing required peers with what to do if something pins them', () => {
    const error = errorInitRequiredPeersNotInstalled({
      packageName: '@prisma/orm-postgres',
      missing: ['temporal-polyfill'],
      installCommand: 'pnpm add temporal-polyfill@^1.0.8',
      listedMissing: [],
      restoreCommand: 'pnpm install',
    });

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Add them',
        command: 'pnpm add temporal-polyfill@^1.0.8',
      },
      IF_PINNED,
      INIT_AGAIN,
    ]);
  });
});
