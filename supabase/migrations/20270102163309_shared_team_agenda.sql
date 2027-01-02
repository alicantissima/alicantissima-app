create table public.agenda_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.agenda_members enable row level security;
revoke all on public.agenda_members from anon, authenticated;
grant select on public.agenda_members to authenticated;
create policy "Agenda members read own membership" on public.agenda_members for select to authenticated using (user_id = (select auth.uid()));
insert into public.agenda_members(user_id)
select id from public.profiles where role in ('admin','desk');

create table public.team_agenda (
  id uuid primary key default gen_random_uuid(),
  start_day date not null,
  end_day date not null,
  kind text not null check (kind in ('off','event','marina','sun','porreira')),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  created_at timestamptz not null default now(),
  check (end_day >= start_day and end_day <= start_day + 366),
  check (kind <> 'off' or (end_day = start_day and title = 'Alicia'))
);
create unique index team_agenda_off_day on public.team_agenda(start_day) where kind = 'off';
create index team_agenda_dates on public.team_agenda(start_day,end_day);
alter table public.team_agenda enable row level security;
revoke all on public.team_agenda from anon, authenticated;
grant select,insert,delete on public.team_agenda to authenticated;
create policy "Agenda staff read" on public.team_agenda for select to authenticated using (exists (select 1 from public.agenda_members where user_id = (select auth.uid())));
create policy "Agenda staff insert" on public.team_agenda for insert to authenticated with check (exists (select 1 from public.agenda_members where user_id = (select auth.uid())));
create policy "Agenda staff delete" on public.team_agenda for delete to authenticated using (exists (select 1 from public.agenda_members where user_id = (select auth.uid())));
insert into public.team_agenda(start_day,end_day,kind,title)
select d,d,'off','Alicia' from unnest(array['2027-01-01','2027-01-06','2027-01-10','2027-01-14','2027-01-19','2027-01-20','2027-01-25','2027-01-28']::date[]) as d;
