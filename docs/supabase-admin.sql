-- Aletek QA Inspection: admin logins for Settings. Run once in the Supabase SQL editor (project kelykmqzfajgzfogtkua).
-- Only touches the QA app's own trigger function; nothing else in the project.

-- 1. The database skips Settings / job-check changes from logins that aren't admins.
create or replace function public.qa_records_touch() returns trigger language plpgsql as $$
declare
  win  jsonb;
  lose jsonb;
  r    integer;
begin
  -- Settings and job checks are changed only by admin logins (auth.users app_metadata qa_admin = true).
  -- Anyone else's change is skipped rather than refused, so a floor iPad's upload queue never gets stuck.
  if (new.id like 'settings:%' or new.id like 'jobtemplate:%')
     and coalesce((auth.jwt() -> 'app_metadata' ->> 'qa_admin')::boolean, false) is not true then
    return null;
  end if;
  if tg_op = 'UPDATE' and new.rev <= old.rev then
    if new.data = old.data then
      return old;
    end if;
    if coalesce(new.data->>'updatedAt', '') > coalesce(old.data->>'updatedAt', '') then
      win := new.data; lose := old.data;
    else
      win := old.data; lose := new.data;
    end if;
    r := old.rev + 1;
    new.rev := r;
    new.deleted := coalesce((win->>'deleted')::boolean, false);
    new.data := jsonb_set(win, '{rev}', to_jsonb(r)) || jsonb_build_object('history',
      coalesce(win->'history', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', now(), 'by', 'sync', 'what', 'Edited on two devices – kept the later version', 'other', lose - 'history')));
  end if;
  new.seq := nextval('public.qa_records_seq');
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- 2. Make a login an admin (repeat per admin; put the login's email in place of the example).
update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"qa_admin": true}'::jsonb
where email = 'admin@example.com';

-- To remove an admin:
-- update auth.users set raw_app_meta_data = raw_app_meta_data - 'qa_admin' where email = 'admin@example.com';
-- An iPad already signed in with that login picks the change up within an hour, or at once after signing out and in.
