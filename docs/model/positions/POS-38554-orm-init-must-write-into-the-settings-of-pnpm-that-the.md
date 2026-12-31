---
type: Position
description: "`orm init` must write into the settings of pnpm that the install script of esbuild is skipped."
x-follows-from: [ASM-190084, ASM-695032, POS-10562]
---

# Scope

pnpm from version 11 on, also with `--skip-install`, unless the project has decided on this script already or has switched pnpm's check off, in both cases in the `pnpm-workspace.yaml` that the command would change. If the command can't tell which version of pnpm is used, if the project has decided only for some versions of esbuild, or if the edit would change another value in the file, it writes nothing and warns. If it can't read the file as valid settings, it stops before it installs or writes anything

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
