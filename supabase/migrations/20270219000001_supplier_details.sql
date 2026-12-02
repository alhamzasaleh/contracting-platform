-- A supplier's unified number (السجل التجاري / الرقم الموحد) and address (owner, Dec 2026: «the supplier
-- has his VAT number but not his unified number nor his address»). Entered on his record, or read from
-- his quote / invoice — filling only what his record lacks. Non-destructive: two nullable columns.
alter table public.suppliers
  add column if not exists cr_number text check (cr_number ~ '^[0-9]{10}$'),
  add column if not exists address text check (char_length(address) between 4 and 300);

comment on column public.suppliers.cr_number is 'Unified number / commercial registration (10 digits).';
comment on column public.suppliers.address is 'Address as printed on his documents (street, district, city).';
