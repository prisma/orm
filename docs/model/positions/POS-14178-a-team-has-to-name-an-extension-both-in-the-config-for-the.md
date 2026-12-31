---
type: Position
description: "A team has to name an extension both in the config, for the commands, and in the client, for the queries."
---

# Scope

Most extensions, such as the one for pgvector. Middleware is named only in the client's list `middleware`. The extension for Supabase is named in the config, and in the application its own function `supabase()` creates the client. A contract in TypeScript names the extension, too

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
