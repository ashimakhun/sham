-- ARU-196: a discipline gets a description, written by the teacher (the same Markdown subset as course descriptions).
-- Adds one column, one trigger and two column grants; deletes nothing and rewrites no data: every existing discipline
-- gets '' (no description), so its card and page look as before.
-- Numbered 0087: 0085 is ARU-216's and 0086 is ARU-199's; this file doesn't depend on them.
-- No length check, by decision (as courses.description): the 10,000 visible-character limit is the app's only.
-- No policy changes: "teacher creates disciplines" and "teacher hides disciplines" (0031) and the workspace policy
-- and guard (0059) cover the new column. Realtime: disciplines is already published (0031).

alter table disciplines add column description text not null default '';

-- Stored trimmed like the name, with the same characters as JavaScript's trim() (trim_spaces(), 0031). Runs on
-- insert and whenever an update names the column, so a direct write is trimmed too; only spaces become ''.
create function disciplines_trim_description() returns trigger
  language plpgsql set search_path = public
  as $$
  begin
    new.description := trim_spaces(new.description);
    return new;
  end $$;
create trigger disciplines_trim_description before insert or update of description on disciplines
  for each row execute function disciplines_trim_description();
revoke execute on function disciplines_trim_description() from public, anon, authenticated;

-- The teacher writes it on create and changes it later; the name still can't change (not in the update grant).
grant insert (id, name, hidden, description) on disciplines to authenticated;
grant update (hidden, description) on disciplines to authenticated;
