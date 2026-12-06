-- ARU-256: a Blog post can be published without a title (text only).
--
-- materials.title may now be null ("no title"). A title that is given must still have a visible character, so '' and
-- only-spaces are refused: the app sends null for an empty title. Only this constraint is loosened: no row, policy,
-- grant, trigger or function changes, so app versions from before this update keep working (they may show an empty
-- title line on a post without a title).
--
-- Nothing else needs redefining, and supabase/tests/aru256_optional_post_title.test.sql checks each of these:
--   * refuse_blocked_words() (0065) calls text_has_blocked_word(new.title), which returns false for null, so a post
--     without a title is still checked on its text;
--   * new_material_recipients() (latest body: 0069) returns materials.title as item_title, so it is null;
--   * comment_notification_recipients() (0091) returns materials.title as post_title, so it is null;
--   * report_content() (latest body: 0089) copies the title into content_reports.content_title, which is nullable.
-- The Edge Function new-material-notifications chooses the no-title texts for a null title (redeploy it).
--
-- Knowledge base PDFs (material_files.name) are unchanged: the name stays required.

alter table materials alter column title drop not null;

-- The 0001 check was declared inline, so Postgres named it materials_title_check. Any other check that reads only the
-- title column is dropped too, in case a project named it differently.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.materials'::regclass
      and con.contype = 'c'
      and con.conkey = array[(
        select a.attnum from pg_attribute a where a.attrelid = 'public.materials'::regclass and a.attname = 'title'
      )]
  loop
    execute format('alter table public.materials drop constraint %I', c.conname);
  end loop;
end $$;

alter table materials add constraint materials_title_check check (title is null or length(trim(title)) > 0);
