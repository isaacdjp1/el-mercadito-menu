-- El Mercadito — adds the CASHIER staff role.
-- Kept in its own migration: Postgres can't use a new enum value in the same
-- transaction that adds it, and the next migration uses it.
alter type staff_role add value if not exists 'CASHIER';
