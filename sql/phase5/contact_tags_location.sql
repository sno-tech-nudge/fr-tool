-- ============================================================================
-- Contacts: location and tags
-- ============================================================================
-- Location is free text (city, or city + country). Tags are short labels a
-- person adds from the row menu or the contact form; the view below lists the
-- tags in use, for suggestions. Idempotent; run block by block.

-- Block 1: the columns ------------------------------------------------------
alter table public.fr_contacts add column if not exists location text;
alter table public.fr_contacts add column if not exists tags text[] not null default '{}';
create index if not exists fr_contacts_tags_idx on public.fr_contacts using gin (tags);

-- Block 2: tags in use, for suggestions (counted in the database) ----------
create or replace view public.fr_contact_tag_names with (security_invoker = on) as
select t as name, count(*) as contacts
from public.fr_contacts c, unnest(c.tags) as t
where c.deleted_at is null
group by t;

-- Block 3: check ---------------------------------------------------------------
select count(*) filter (where location is not null) as with_location,
       count(*) filter (where cardinality(tags) > 0)  as with_tags,
       count(*)                                       as contacts
from public.fr_contacts where deleted_at is null;
