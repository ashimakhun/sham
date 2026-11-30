-- ARU-216: a homework file path may not climb out of its folder.
-- submit_homework() and the insert policies check a path only by its start ('<sender>/<homework>/%'), so a name like
-- '<sender>/<homework>/../../<other>/x.jpg' passed, and homework-photos-zip built a Storage address from it with the
-- service key (fetch resolves the dots). The function now refuses such paths too; this is the database half.
--
-- A homework file path is refused when it has an empty part (leading, trailing or double slash), a '.' or '..' part,
-- a backslash or a control character. Checked by triggers on every write of homework.photo_path, homework_files.path
-- and homework_pdfs.path, for everyone (admin fixes included), with the same messages and hints the app already knows:
-- sham:homework_photo_not_yours for photos, sham:homework_pdf_not_yours for the PDF. submit_homework() inserts the
-- homework and its files in one transaction, so a bad path in any position saves nothing.
--
-- Existing rows are not changed. Before deploying, this should answer 0:
--   select count(*) from homework_photo_paths where not homework_path_is_clean(path);
-- (the Edge Function leaves any such file out of the ZIP either way).

create function homework_path_is_clean(p text) returns boolean
  language sql immutable set search_path = public
  as $$
    select p is not null
      and p <> ''
      and p !~ '(^|/)\.\.?(/|$)'
      and p !~ '(^/|/$|//)'
      and p !~ '[\\[:cntrl:]]'
  $$;
grant execute on function homework_path_is_clean(text) to authenticated, service_role;

create function homework_photo_path_clean() returns trigger
  language plpgsql set search_path = public
  as $$
  declare
    p text;
  begin
    -- Separate branches: NEW has no 'path' field on homework (and no 'photo_path' on the others).
    if tg_table_name = 'homework' then
      p := new.photo_path;
    else
      p := new.path;
    end if;
    if p is not null and not homework_path_is_clean(p) then
      if tg_table_name = 'homework_pdfs' then
        raise exception 'A homework file must be in your own folder.' using errcode = '42501',
          hint = 'sham:homework_pdf_not_yours';
      end if;
      raise exception 'A homework photo must be in your own folder.' using errcode = '42501',
        hint = 'sham:homework_photo_not_yours';
    end if;
    return new;
  end $$;
revoke execute on function homework_photo_path_clean() from public, anon, authenticated;

-- 'a_' so it runs before the other before-triggers of these tables (they fire in name order).
create trigger a_homework_path_clean before insert or update of photo_path on homework
  for each row execute function homework_photo_path_clean();
create trigger a_homework_path_clean before insert or update of path on homework_files
  for each row execute function homework_photo_path_clean();
create trigger a_homework_path_clean before insert or update of path on homework_pdfs
  for each row execute function homework_photo_path_clean();
