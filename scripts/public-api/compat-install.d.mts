/** The repository's supply-chain settings, from the text of its `pnpm-workspace.yaml`, for an install outside the workspace. */
export function supplyChainSettings(
  workspaceYaml: string,
): Record<string, string | number | boolean | readonly (string | number | boolean)[]>;

/** pnpm overrides that give every third-party package the given packages depend on, directly or not, the version installed for them. `conflicts` lists what overrides cannot express. */
export function thirdPartyVersions(
  packageDirs: readonly string[],
  ownNames: ReadonlySet<string>,
): {
  readonly versions: Record<string, string>;
  readonly conflicts: Record<string, readonly string[]>;
};
