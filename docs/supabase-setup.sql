-- Aletek QA Inspection – shared sync. Run once in Supabase: SQL Editor → New query → paste → Run.
-- Safe to run again. Its own table (qa_records) and bucket (qa-photos); it doesn't touch the Compliance
-- (sync_state / sync) or NCM (ncr_sync_state / ncr-sync) objects in the same project.
-- Shared register: every signed-in user can read and write every inspection. Nobody can delete rows
-- (the app soft-deletes). Anonymous visitors get nothing.

create sequence if not exists public.qa_records_seq;

create table if not exists public.qa_records (
  id         text primary key,                    -- uuid for inspections; "settings:BDB:blankets", "profile:<user>" for settings;
                                                  -- in-process jobs: job:, jobline:, jobfilter:, jobsign:, jobncr:, signer:, jobtemplate:
  kind       text not null,
  site       text not null default '',
  area       text not null default '',
  date       date,
  data       jsonb not null,
  rev        integer not null default 0,
  deleted    boolean not null default false,
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  seq        bigint not null default nextval('public.qa_records_seq')
);
create index if not exists qa_records_seq_idx on public.qa_records (seq);
create index if not exists qa_records_site_area_date_idx on public.qa_records (site, area, date);

-- Every insert or update gets a new sequence number, so devices can ask for "everything after n".
-- Two devices editing the same record: an update that doesn't raise rev was made from an older copy.
-- Then the later edit (by its own updatedAt) is kept, rev goes up by one, and the other version is kept
-- in the record's history, so neither edit is silently lost. (The test stand-in, scripts/standin.mjs, does the same.)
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
drop trigger if exists qa_records_touch on public.qa_records;
create trigger qa_records_touch before insert or update on public.qa_records for each row execute function public.qa_records_touch();

alter table public.qa_records enable row level security;
revoke all on public.qa_records from anon;
grant select, insert, update on public.qa_records to authenticated;
grant usage, select on sequence public.qa_records_seq to authenticated;

drop policy if exists "qa_records read"   on public.qa_records;
drop policy if exists "qa_records insert" on public.qa_records;
drop policy if exists "qa_records update" on public.qa_records;
create policy "qa_records read"   on public.qa_records for select to authenticated using (true);
create policy "qa_records insert" on public.qa_records for insert to authenticated with check (true);
create policy "qa_records update" on public.qa_records for update to authenticated using (true) with check (true);

-- Private photo bucket: qa-photos/<site>/<record id>/<photo>.jpg, 50 MB per file.
insert into storage.buckets (id, name, public, file_size_limit)
values ('qa-photos', 'qa-photos', false, 52428800)
on conflict (id) do update set public = false;

drop policy if exists "qa-photos read"   on storage.objects;
drop policy if exists "qa-photos insert" on storage.objects;
drop policy if exists "qa-photos update" on storage.objects;
create policy "qa-photos read"   on storage.objects for select to authenticated using (bucket_id = 'qa-photos');
create policy "qa-photos insert" on storage.objects for insert to authenticated with check (bucket_id = 'qa-photos');
create policy "qa-photos update" on storage.objects for update to authenticated using (bucket_id = 'qa-photos') with check (bucket_id = 'qa-photos');

-- Check (optional):
-- select count(*), max(seq) from public.qa_records;
-- select id, public from storage.buckets where id = 'qa-photos';
