---
type: Subject Page
title: "Telemetry"
description: "What the commands report to us, and how users switch it off. For example: there is no toggle for a project."
---

# Telemetry

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

The commands report anonymous usage to us until the user switches this off, and never report anything in CI. Before the first event, a notice says so and names the ways to switch it off ([ADR 223](../../../architecture%20docs/adrs/ADR%20223%20-%20CLI%20telemetry%20defaults%20to%20opt-out%20with%20a%20first-run%20notice.md)).

- **There is no toggle for a project,** as [Telemetry](../../../Telemetry.md) says, the page for users. It also lists what is reported.
- **An installation is counted by a random ID,** and never by anything derived from the machine ([ADR 216](../../../architecture%20docs/adrs/ADR%20216%20-%20CLI%20telemetry%20installation%20ID%20is%20a%20stored%20random%20UUID%20not%20a%20system%20fingerprint.md)).
- **Telemetry can't slow down a command or change its result,** because a separate process sends it ([ADR 217](../../../architecture%20docs/adrs/ADR%20217%20-%20CLI%20telemetry%20runs%20in%20a%20detached%20subprocess%20spawned%20at%20command%20start.md)).

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 216: CLI telemetry installation ID is a stored random UUID, not a system fingerprint](../../../architecture%20docs/adrs/ADR%20216%20-%20CLI%20telemetry%20installation%20ID%20is%20a%20stored%20random%20UUID%20not%20a%20system%20fingerprint.md): Telemetry counts installations by a random UUID in a file in the user's config folder, and never by anything derived from the machine. It is created when the first event is sent, and never changes by itself. Users reset it by deleting the file. An opt-out by environment variable never changes the file. The question in `init` that the record describes no longer exists.
- [ADR 217: CLI telemetry runs in a detached subprocess spawned at command start](../../../architecture%20docs/adrs/ADR%20217%20-%20CLI%20telemetry%20runs%20in%20a%20detached%20subprocess%20spawned%20at%20command%20start.md): Telemetry can't slow down a command, or change its output or exit code: a separate process, started when the command begins, collects the rest and sends the event. If sending fails, the event is lost, without a retry, a queue or a message. So events don't say whether the command succeeded. Tests never start this process. Crash reports would need another design.
- [ADR 223: CLI telemetry defaults to opt-out with a first-run notice](../../../architecture%20docs/adrs/ADR%20223%20-%20CLI%20telemetry%20defaults%20to%20opt-out%20with%20a%20first-run%20notice.md): Telemetry is on until the user switches it off, by `prisma telemetry disable`, in the config file or by an environment variable. It never runs in CI. Before the first event, a notice on stderr says so and names the ways to switch it off. No command asks for consent, not even `init`. Whoever had switched it off earlier stays opted out. The `telemetry` command itself sends nothing.

**Pages that aren't binding**

- [Telemetry](../../../Telemetry.md): What the commands report to Prisma and what they don't, where the preference and the installation ID are stored, how users switch telemetry off, and what Prisma does with the data.

<!-- recall:end -->
