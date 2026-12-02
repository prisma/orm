# #30993 docs: add an agent skills marketplace for the Prisma 8 skill

Base `main`, author `GamerDubz`, opened 2026-11-10, signed off. Mergeable. CI never approved. No reply from us.

**What it changes.** Adds plugin marketplace manifests so Claude Code, Codex and other agents can install the `prisma-8` skill straight from this repository: `.agents/plugins/marketplace.json`, `.claude-plugin/marketplace.json`, `skills/.codex-plugin/plugin.json`, and a `skills/assets/logo.svg`. The manifests name the plugin "Prisma", give it version `0.1.3`, and tell agents to run `prisma skills sync` on a version mismatch.

**Safety.** JSON manifests and an SVG. No code CI runs. The descriptions contain instructions for agents that install the plugin; they are product text, not aimed at us.

**Direction.** A new distribution channel published under Prisma's name, so a product decision. The skills README records how the skill is meant to reach users (`skills/README.md`, "Install" and "Versioning"): it ships inside the packages so each project's copy matches its installed version; a GitHub install is a fallback pinned to a version, and nothing keeps such a copy up to date; and there is deliberately no host-wide install. A marketplace install reads the default branch, unpinned, at user level, which is the case that README argues against. That README is not an accepted ADR, so it does not ground a decline alone.

**Other points.**
- `.agents/*` is gitignored except `.agents/rules/` (`.gitignore:76-77`), so `.agents/plugins/marketplace.json` was force-added and sits in an ignored tree.
- The version `0.1.3` is invented; the skill has no version of its own.
- Check that the logo is Prisma's approved mark before anything ships under the Prisma name.

**Verdict: Blocked on us.** Will decides whether Prisma publishes a plugin marketplace from this repository. Recommendation: decline, for the version-matching reason in `skills/README.md`, and record the decision as an ADR on the steering list.

**Draft reply (if declined):**
> Thank you for this, and for testing the manifests. We've decided not to publish the skill through a plugin marketplace for now. The skill ships inside the Prisma packages so that each project's copy matches the version it has installed, and a marketplace install would read the newest skill from `main` whatever version the project uses. `prisma skills sync` is the supported way to install it. I'm closing this, and we've written the decision down so the next person finds it.
