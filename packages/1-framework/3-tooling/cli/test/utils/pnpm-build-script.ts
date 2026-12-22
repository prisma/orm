import type { LocateBuildScriptSetting } from '../../src/orm/init-pnpm-build-script';

/** For tests of a project whose pnpm, older than 11, needs no build script setting. */
export const noBuildScriptSetting: LocateBuildScriptSetting = async () => ({ kind: 'not-needed' });
