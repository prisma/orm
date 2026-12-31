---
type: Position
description: "A server that calls itself MySQL must be judged by the version that it reports."
x-follows-from: [POS-24456]
---

# Scope

Every such server, also one that is only compatible with MySQL. If it reports a version older than the oldest supported one, it is refused, and has to be upgraded, or set to report the version as which it behaves. Aurora MySQL 3 reports 8.0, so its users have to move to Aurora MySQL 8.4. TiDB reports 8.0, too, unless its setting `server-version` is 8.4 or later

# Presented in

* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
