-- =============================================================================
-- Each maker's own name for a material (owner, Dec 2026: «there's no product called profile —
-- Jotun, Al-Jazeera, Asib each name it their own way, and so for every product»). A brand row under
-- a material (products) keeps it: Al-Jazeera's profile = «NEWTEX». Supplier quotes and purchase
-- invoices are matched by it. Non-destructive: one nullable column.
-- =============================================================================

alter table public.products add column trade_name text
  check (trade_name is null or char_length(btrim(trade_name)) between 3 and 120);

comment on column public.products.trade_name is 'The maker''s own product name for this material (NEWTEX…); matched in supplier quotes and invoices';
