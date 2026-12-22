import type { FindPnpmSettingsFile } from '../../src/orm/pnpm-settings';

/** For tests of a project whose pnpm, older than 11, needs no build script setting. */
export const noPnpmSettingsFile: FindPnpmSettingsFile = async () => ({ kind: 'not-needed' });
