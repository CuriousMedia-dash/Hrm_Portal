/**
 * Meeting room rules, in one place.
 * The database enforces the same rooms and hours — see supabase/add_meeting_rooms.sql.
 * Change them in both places or they will disagree.
 */
export const ROOMS = [
  { value: 'meeting_room_1',  label: 'Meeting Room 1' },
  { value: 'meeting_room_2',  label: 'Meeting Room 2' },
  { value: 'conference_room', label: 'Conference Room' }
]

export const OPEN_AT = '10:00'
export const CLOSE_AT = '18:00'
const STEP_MINUTES = 30

export const roomLabel = (value) => ROOMS.find((r) => r.value === value)?.label ?? value

/** "13:30:00" or "13:30" → minutes since midnight. */
export function toMinutes(time) {
  const [h, m] = String(time || '0:0').split(':').map(Number)
  return h * 60 + (m || 0)
}

/** minutes → "13:30" */
export function fromMinutes(total) {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Postgres hands back "13:30:00"; the form works in "13:30". */
export const hhmm = (time) => (time ? String(time).slice(0, 5) : '')

/** "13:30" → "1:30 PM" */
export function clock(time) {
  const mins = toMinutes(time)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

export const clockRange = (start, end) => `${clock(start)} – ${clock(end)}`

/** Every bookable half hour between opening and closing, as "HH:MM". */
export const SLOTS = (() => {
  const out = []
  for (let t = toMinutes(OPEN_AT); t <= toMinutes(CLOSE_AT); t += STEP_MINUTES) out.push(fromMinutes(t))
  return out
})()

/** Does [start, end) overlap any booking in the list (ignoring one id)? */
export function findClash(bookings, { room, start, end, ignoreId }) {
  const a = toMinutes(start)
  const b = toMinutes(end)
  return bookings.find((bk) =>
    bk.room === room && bk.id !== ignoreId &&
    toMinutes(bk.start_time) < b && a < toMinutes(bk.end_time)) || null
}

/** Minutes since midnight right now, in the viewer's clock. */
export function nowMinutes(date = new Date()) {
  return date.getHours() * 60 + date.getMinutes()
}

/**
 * Where a room stands, for a given day's bookings (sorted by start).
 * Today it is live — in use / booked later / available. Any other day it
 * just says how busy the day is.
 */
export function roomStatus(dayBookings, isToday, now = nowMinutes()) {
  if (isToday) {
    const current = dayBookings.find((b) => toMinutes(b.start_time) <= now && now < toMinutes(b.end_time))
    if (current) return { key: 'in_use', label: 'In use', tone: 'bad', booking: current }
    const next = dayBookings.find((b) => toMinutes(b.start_time) > now)
    if (next) return { key: 'booked', label: 'Booked later', tone: 'warn', booking: next }
    return { key: 'available', label: 'Available', tone: 'good', booking: null }
  }
  if (dayBookings.length) {
    return { key: 'booked', label: `${dayBookings.length} booking${dayBookings.length > 1 ? 's' : ''}`, tone: 'warn', booking: dayBookings[0] }
  }
  return { key: 'available', label: 'Free all day', tone: 'good', booking: null }
}

/** Left offset and width, as percentages of the 10–6 day, for the timeline bar. */
export function blockStyle(start, end) {
  const open = toMinutes(OPEN_AT)
  const span = toMinutes(CLOSE_AT) - open
  const left = ((toMinutes(start) - open) / span) * 100
  const width = ((toMinutes(end) - toMinutes(start)) / span) * 100
  return { left: `${Math.max(0, left)}%`, width: `${Math.max(0, width)}%` }
}
