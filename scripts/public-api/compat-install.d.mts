/** The repository's supply-chain settings, from the text of its `pnpm-workspace.yaml`, for an install outside the workspace. */
export function supplyChainSettings(
  workspaceYaml: string,
): Record<string, string | number | boolean | readonly (string | number | boolean)[]>;
