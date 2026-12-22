import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'pathe';
import { fixtureAppDir } from '../utils/cli-test-helpers';

export { fixtureAppDir };

export const samplesDir = join(fixtureAppDir, 'fixtures/stored-by-release');

export const isPreRelease = (release: string) => release.includes('-');

export const rootVersion: string = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../../../package.json'), 'utf8'),
).version;

/** Each release that has samples. A name that starts with a dot is what an interrupted run of the script left. */
export const releases: readonly string[] = readdirSync(samplesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map(({ name }) => name);
