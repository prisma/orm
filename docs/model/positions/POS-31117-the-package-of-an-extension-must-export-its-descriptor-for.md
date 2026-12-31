---
type: Position
description: "The package of an extension must export its descriptor for the commands at `/control` and the one for the client at `/runtime`."
x-follows-from: [POS-35616]
---

# Scope

Most extensions that are packages of their own. If a team keeps an extension in the application's code, the config and the client import the descriptors from there. Middleware has no descriptor. The extension for Supabase has no `/control`, the config names its `/pack`, and its `/runtime` has the function `supabase()`

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
