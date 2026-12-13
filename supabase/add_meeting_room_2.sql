-- =====================================================================
-- Adds Meeting Room 2 to the meeting room booking.
-- Run once in Supabase > SQL Editor, after add_meeting_rooms.sql.
-- Safe to re-run. Existing bookings are untouched.
-- =====================================================================
alter table public.room_bookings drop constraint if exists room_bookings_room_check;

alter table public.room_bookings
  add constraint room_bookings_room_check
  check (room in ('meeting_room_1','meeting_room_2','conference_room'));
