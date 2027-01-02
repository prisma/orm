---
type: Guide
title: "Getting Started"
description: "What a new contributor reads first, how to build and test one package, and how to run the example apps, including the one that runs Prisma 7 and Prisma 8 side by side."
x-belongs-to: "/design/overview.md"
---

# Getting Started

> **This page isn't binding.** It belongs to [Overview](../design/overview.md), where you find what has been decided. <!-- recall -->

- Start with the [Docs index](../README.md) and `[AGENTS.md](../../AGENTS.md)` for repo entry points.
- Read the [Architecture Overview](../Architecture%20Overview.md) for the high-level model.
- Build and test:
  - `pnpm build`
  - the tests of the package you work on: `pnpm --filter <pkg> test` (CI runs the full suites; see [`running-tests.mdc`](../../.agents/rules/running-tests.mdc))
- Run the demo:
  - `cd examples/prisma-8-demo`
  - follow `[examples/prisma-8-demo/README.md](../../examples/prisma-8-demo/README.md)`
- Coming from Prisma 7? [examples/prisma7-adoption](../../examples/prisma7-adoption/README.md) runs Prisma 7 and Prisma 8 side by side on one database, with Prisma 8 reading the Prisma 7 schema.
- Working in a Cursor cloud agent? See [Cursor Cloud Agents](./Cursor-Cloud-Agents.md).

