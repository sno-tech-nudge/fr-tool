-- ============================================================================
-- Report builder, step 2: titles, images, sizes and pages
-- ============================================================================
-- Elements on a page stay stacked one under another (drag to reorder). Each
-- can now be a title, a text box, an image or a graph, and can be made
-- narrower (two side by side) or taller. Reports remember how many pages they
-- have, so an empty page stays until it is deleted.
-- Idempotent; run block by block after report_builder.sql.

-- Block 1: the new kinds (title, image) -------------------------------------------
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.fr_report_blocks'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind%'
  loop
    execute format('alter table public.fr_report_blocks drop constraint %I', c);
  end loop;
end $$;
alter table public.fr_report_blocks
  add constraint fr_report_blocks_kind_check check (kind in ('title', 'text', 'image', 'graph'));

-- Block 2: size on the page, and the image file ----------------------------------
-- layout: { "w": width as a % of the page (25 to 100), "h": height in px or null for natural height }
alter table public.fr_report_blocks add column if not exists layout jsonb not null default '{}'::jsonb;
-- Images live in the private fr-documents bucket under reports/<report id>/.
alter table public.fr_report_blocks add column if not exists image_path text;

-- Block 3: pages ------------------------------------------------------------------
alter table public.fr_reports add column if not exists page_count int not null default 1;
update public.fr_reports r
set page_count = greatest(1, coalesce((select max(b.page) from public.fr_report_blocks b where b.report_id = r.id), 1))
where page_count < coalesce((select max(b.page) from public.fr_report_blocks b where b.report_id = r.id), 1);

-- Block 4: check (expect 3 rows) ---------------------------------------------------
select table_name, column_name from information_schema.columns
where (table_name = 'fr_report_blocks' and column_name in ('layout', 'image_path'))
   or (table_name = 'fr_reports' and column_name = 'page_count')
order by 1, 2;
