-- Every seventh customer has no city, so that the benchmark reads nulls.
create function seeded_city(id integer) returns text immutable language sql
return case when id % 7 > 0 then 'City ' || id % 500 end;

create table "Customer" (
  id serial primary key,
  company text not null,
  contact text not null,
  city text,
  country text not null,
  phone text not null
);
create table "Order" (
  id serial primary key,
  "customerId" integer not null references "Customer",
  "placedAt" timestamptz(3) not null,
  freight integer not null,
  "shipCity" text not null
);
create table "Item" (
  id serial primary key,
  "orderId" integer not null references "Order",
  product text not null,
  quantity integer not null,
  cents integer not null
);

insert into "Customer" (company, contact, city, country, phone)
select 'Company ' || g, 'Contact ' || g, seeded_city(g), 'Country ' || g % 90, '+64 21 ' || g
from generate_series(1, 10000) g;

insert into "Order" ("customerId", "placedAt", freight, "shipCity")
select 1 + g % 10000, timestamptz '2026-12-01' - g * interval '1 minute 1 millisecond', g % 900, 'City ' || g % 500
from generate_series(1, 50000) g;

insert into "Item" ("orderId", product, quantity, cents)
select 1 + (g - 1) / 4, 'Product ' || g % 700, 1 + g % 9, 100 + g % 9000
from generate_series(1, 200000) g;

create index on "Order" ("customerId");
create index on "Item" ("orderId");
