---
type: Position
description: "Prisma ORM may run on platforms other than Node.js and Bun, but we call none of them supported and promise nothing for them."
---

# Scope

Platforms that run code for each request, such as Cloudflare Workers and AWS Lambda, a mobile app and the browser. The serverless client for PostgreSQL is made for the former. We test an example application only for Cloudflare Workers. It isn't decided what applies to a fault that occurs only on such a platform. On Deno, such faults aren't corrected (POS-80985)

# Presented in

* [Supported platforms](../../design/subjects/supported-platforms.md)
