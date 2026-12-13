-- =====================================================================
-- Meeting room booking
--
--   Two rooms: Meeting Room 1 and the Conference Room.
--   - Everyone signed in can see every booking (the live board).
--   - Managers (team leads) and HR can book.
--   - A booker can change or cancel their own booking; HR can change or
--     cancel anyone's (override).
--   - Bookings sit between 10:00 and 18:00 and never overlap in a room —
--     the database refuses an overlap, so two people booking the same
--     slot at the same moment cannot both win.
--   - Changes are pushed live to every open screen (Supabase Realtime).
--
-- Run once in Supabase > SQL Editor. Safe to re-run.
-- =====================================================================

-- needed so the overlap rule can compare the room name and the time range together
create extension if not exists btree_gist;

create table if not exists public.room_bookings (
  id              uuid primary key default gen_random_uuid(),
  room            text not null check (room in ('meeting_room_1','meeting_room_2','conference_room')),
  booking_date    date not null,
  start_time      time not null,
  end_time        time not null,
  team            text,                       -- team / department the meeting is for
  purpose         text not null,              -- meeting title / purpose
  booked_by       uuid references public.employees(id) on delete set null,
  booked_by_name  text,                       -- kept on the row: employees can't read the directory
  created_at      timestamptz not null default now(),   -- booking timestamp
  updated_at      timestamptz not null default now(),

  constraint room_bookings_office_hours
    check (start_time >= time '10:00' and end_time <= time '18:00' and end_time > start_time),

  -- no two bookings of one room may overlap; back-to-back (11:00-12:00, 12:00-13:00) is fine
  constraint room_bookings_no_overlap
    exclude using gist (
      room with =,
      tsrange(booking_date + start_time, booking_date + end_time, '[)') with &&
    )
);

create index if not exists room_bookings_date_idx on public.room_bookings (booking_date, room, start_time);

-- ---------------------------------------------------------------------
-- Who may book
-- ---------------------------------------------------------------------
-- To let every employee book, change this to:  select auth.uid() is not null;
create or replace function public.can_book_rooms()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_hr_admin() or public.is_manager();
$$;

-- ---------------------------------------------------------------------
-- Stamp who booked it, and refuse bookings in the past
-- ---------------------------------------------------------------------
create or replace function public.room_bookings_stamp()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  now_local timestamp := now() at time zone 'Asia/Kolkata';
begin
  if tg_op = 'INSERT' then
    new.booked_by      := public.current_employee_id();
    new.booked_by_name := (select full_name from public.employees where id = new.booked_by);
    new.created_at     := now();
  else
    -- the booker never changes, even when HR edits someone else's booking
    new.booked_by      := old.booked_by;
    new.booked_by_name := old.booked_by_name;
    new.created_at     := old.created_at;
  end if;

  if new.booking_date + new.end_time <= now_local then
    raise exception 'That time has already passed. Pick a later slot.'
      using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists room_bookings_stamp on public.room_bookings;
create trigger room_bookings_stamp before insert or update on public.room_bookings
  for each row execute function public.room_bookings_stamp();

-- ---------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------
alter table public.room_bookings enable row level security;

drop policy if exists room_bookings_select on public.room_bookings;
create policy room_bookings_select on public.room_bookings
  for select to authenticated
  using (true);

drop policy if exists room_bookings_insert on public.room_bookings;
create policy room_bookings_insert on public.room_bookings
  for insert to authenticated
  with check (public.can_book_rooms());

drop policy if exists room_bookings_update on public.room_bookings;
create policy room_bookings_update on public.room_bookings
  for update to authenticated
  using (public.is_hr_admin() or booked_by = public.current_employee_id())
  with check (public.is_hr_admin() or booked_by = public.current_employee_id());

drop policy if exists room_bookings_delete on public.room_bookings;
create policy room_bookings_delete on public.room_bookings
  for delete to authenticated
  using (public.is_hr_admin() or booked_by = public.current_employee_id());

grant select, insert, update, delete on public.room_bookings to authenticated;

-- ---------------------------------------------------------------------
-- Live updates: every open board refreshes the moment someone books
-- ---------------------------------------------------------------------
alter table public.room_bookings replica identity full;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_bookings'
  ) then
    alter publication supabase_realtime add table public.room_bookings;
  end if;
end $$;
