import type { DatabaseCapabilitiesNotProvided } from '@internal/framework-components/control';
import { MONGO_MIN_SERVER_VERSION } from '../server-version';

const VERSION_QUERY = 'db.runCommand({ buildInfo: 1 })';

function versionWithoutSuffix(text: string): string | undefined {
  return /^\d+(?:\.\d+){0,2}/.exec(text)?.[0];
}

function isOlder(version: string, than: string): boolean {
  const parts = version.split('.').map(Number);
  const others = than.split('.').map(Number);
  for (let index = 0; index < Math.max(parts.length, others.length); index++) {
    const difference = (parts[index] ?? 0) - (others[index] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

/** Why a server that reports `versionText` is refused: it is older than the oldest supported version, or its version could not be read. `undefined` when it is supported. */
export function mongoDatabaseCapabilitiesNotProvided(
  versionText: string | undefined,
): DatabaseCapabilitiesNotProvided | undefined {
  const databaseVersion = versionText === undefined ? undefined : versionWithoutSuffix(versionText);
  if (databaseVersion === undefined) {
    return {
      database: 'MongoDB',
      findings: [{ kind: 'version-not-read', versionQuery: VERSION_QUERY }],
    };
  }
  if (!isOlder(databaseVersion, MONGO_MIN_SERVER_VERSION)) return undefined;
  return {
    database: 'MongoDB',
    findings: [
      {
        kind: 'older-than-supported',
        databaseVersion,
        oldestSupported: MONGO_MIN_SERVER_VERSION,
      },
    ],
  };
}
