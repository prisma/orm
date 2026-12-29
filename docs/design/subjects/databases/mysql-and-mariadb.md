---
type: Subject Page
title: "MySQL and MariaDB"
description: "What is true of MySQL and MariaDB as a whole, such as what their users are promised. For example: MariaDB is its own target. How they differ in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
---

# MySQL and MariaDB

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

MySQL and MariaDB are two targets, and a contract for one is refused by the other. MariaDB's packages are built from MySQL's and copy no code: they replace only what differs ([ADR 325](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md)).

[How MySQL and MariaDB store, report and compare scalar columns](../../../reference/mysql-mariadb-scalar-column-behaviour.md) has what we measured on both.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 325: MariaDB is its own target that extends the MySQL target](../../../architecture%20docs/adrs/ADR%20325%20-%20MariaDB%20is%20its%20own%20target%20that%20extends%20the%20MySQL%20target.md): MariaDB is a target with the ID `mariadb` and its own packages, and not a mode of MySQL. So a contract for one is refused by the other. Its packages are built from MySQL's and copy no code: they pass what differs to MySQL's factories, or override single methods. It uses MySQL's data types and codecs. The same ORM tests run against both.

<!-- recall:end -->
