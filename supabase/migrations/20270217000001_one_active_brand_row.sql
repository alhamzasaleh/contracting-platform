-- =============================================================================
-- One active row per named brand under a material (review, Dec 2026). Showing a hidden brand again
-- must never leave two active copies of it (pricing would take either one's price). Brandless rows
-- are left alone: older catalogues hold several under one material. Non-destructive: production has
-- no such pair (checked before writing this).
-- =============================================================================

create unique index products_one_active_brand_row
  on public.products (equivalence_group_id, brand_id)
  where is_active and equivalence_group_id is not null and brand_id is not null;
