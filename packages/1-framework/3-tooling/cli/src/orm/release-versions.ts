import recorded from './release-versions.json' with { type: 'json' };

/** The version of each published package of ours in a release, by package name. */
export type ReleaseVersions = ReadonlyMap<string, string>;

/** The versions released with this toolchain, which `set-version` records at each release. */
export const RELEASE_VERSIONS: ReleaseVersions = new Map(Object.entries(recorded));
