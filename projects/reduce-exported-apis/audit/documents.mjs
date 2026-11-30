// Release notes and upgrade guides, here or copied into another repository: written for users, and
// naming an old path to record what changed.
export const isChangeRecord = (file) =>
  /(^|\/)(docs\/releases\/|skills\/prisma-8\/upgrading\/[^/]+\/upgrades\/|upgrade-instructions\/)/.test(
    file,
  ) || /(^|\/)CHANGELOG\.md$/.test(file);
