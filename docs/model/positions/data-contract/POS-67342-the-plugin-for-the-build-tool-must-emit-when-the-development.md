---
type: Position
description: "The plugin for the build tool must emit when the development server starts and whenever the source or the config changes."
---

# Scope

Every build tool with a plugin, such as Vite, and only while its development server runs: for a production build, `contract emit` is run separately. It waits briefly, so that several changes give one run. If a TypeScript source imports an installed package or a CommonJS file, a change there needs a restart, and with Vite on Bun a change in any imported file does. Without a plugin, developers run `contract emit` themselves

# Presented in

* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
