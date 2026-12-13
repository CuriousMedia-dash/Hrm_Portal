import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../lib/auth.jsx'
import { useToast } from '../components/Toast.jsx'
import { formatDate, todayISO, timeAgo } from '../lib/format.js'
import { describeDays, daysUntil } from '../lib/policy.js'
import {
  ROOMS, SLOTS, OPEN_AT, CLOSE_AT, roomLabel, hhmm, clock, clockRange,
  toMinutes, nowMinutes, findClash, roomStatus, blockStyle
} from '../lib/rooms.js'
import Icon from '../components/Icon.jsx'
import Modal from '../components/Modal.jsx'
import Confirm from '../components/Confirm.jsx'
import Badge from '../components/Badge.jsx'
import EmptyState from '../components/EmptyState.jsx'
import { SkeletonRows } from '../components/Skeleton.jsx'
import DateField from '../components/DateField.jsx'

const HOUR_MARKS = SLOTS.filter((s) => s.endsWith(':00'))

export default function MeetingRooms() {
  const { employee, isAdmin, isManager } = useAuth()
  const toast = useToast()
  const canBook = isAdmin || isManager          // matches can_book_rooms() in the database
  const [date, setDate] = useState(todayISO())
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(nowMinutes())

  const isToday = date === todayISO()

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    const { data, error } = await supabase
      .from('room_bookings')
      .select('*')
      .eq('booking_date', date)
      .order('start_time')
    if (error) toast.error(error.message)
    else setRows(data || [])
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  useEffect(() => { load() }, [load])

  // Someone books anywhere → every open board refreshes, no reload needed.
  useEffect(() => {
    const channel = supabase
      .channel('room-bookings-board')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'room_bookings' }, () => load(true))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [load])

  // Keep "In use / Available" honest as the clock moves.
  useEffect(() => {
    const id = setInterval(() => setNow(nowMinutes()), 30000)
    return () => clearInterval(id)
  }, [])

  const byRoom = useMemo(() => {
    const out = {}
    for (const r of ROOMS) out[r.value] = rows.filter((b) => b.room === r.value)
    return out
  }, [rows])

  const canEdit = (b) => isAdmin || (employee && b.booked_by === employee.id)
  const isOver = (b) => isToday && toMinutes(b.end_time) <= now
  const isLive = (b) => isToday && toMinutes(b.start_time) <= now && now < toMinutes(b.end_time)

  function startBooking(room) {
    setEditing({
      room: room || ROOMS[0].value,
      booking_date: firstBookableDate(date),
      team: employee?.department || ''
    })
  }

  async function cancelBooking() {
    setBusy(true)
    const { error } = await supabase.from('room_bookings').delete().eq('id', removing.id)
    setBusy(false); setRemoving(null)
    if (error) toast.error(error.message)
    else { toast.success('Booking cancelled.'); load(true) }
  }

  const dayLabel = isToday ? 'Today' : describeDays(daysUntil(date))

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Meeting rooms</h1>
          <p className="sub">
            {canBook
              ? 'Book Meeting Room 1, Meeting Room 2 or the Conference Room, 10 AM – 6 PM. Everyone sees this board live.'
              : 'See which room is free. Team leads and HR can book.'}
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-2 btn-sm" onClick={() => setDate(todayISO())} disabled={isToday}>
            Today
          </button>
          <div style={{ width: 160 }}>
            <DateField id="room_day" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </div>
          {canBook && (
            <button type="button" className="btn" onClick={() => startBooking()}>
              <Icon name="plus" size={16} /> Book a room
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        {ROOMS.map((room) => {
          const list = byRoom[room.value] || []
          const status = roomStatus(list, isToday, now)
          return (
            <section className="card room-card" key={room.value}>
              <div className="card-head">
                <div className="row" style={{ gap: 10 }}>
                  <span className={`room-icon is-${status.key}`}><Icon name="building" size={18} /></span>
                  <div>
                    <h2>{room.label}</h2>
                    <p className="sub">{dayLabel} · {formatDate(date)}</p>
                  </div>
                </div>
                <Badge label={status.label} tone={status.tone} />
              </div>

              <div className="card-body">
                <p className="room-now">
                  {status.key === 'in_use' && (
                    <>Until <strong>{clock(status.booking.end_time)}</strong> · {status.booking.purpose}
                      {status.booking.team ? ` · ${status.booking.team}` : ''}</>
                  )}
                  {status.key === 'booked' && status.booking && (
                    <>{isToday ? 'Next' : 'First'}: <strong>{clockRange(hhmm(status.booking.start_time), hhmm(status.booking.end_time))}</strong>
                      {' · '}{status.booking.purpose}</>
                  )}
                  {status.key === 'available' && (isToday ? 'Free for the rest of the day.' : 'Nothing booked yet.')}
                </p>

                <div className="room-track" aria-label={`${room.label} timeline`}>
                  {list.map((b) => (
                    <span
                      key={b.id}
                      className={`room-block ${isLive(b) ? 'is-live' : ''} ${isOver(b) ? 'is-over' : ''}`}
                      style={blockStyle(b.start_time, b.end_time)}
                      title={`${clockRange(hhmm(b.start_time), hhmm(b.end_time))} · ${b.purpose}${b.booked_by_name ? ` · ${b.booked_by_name}` : ''}`}
                    />
                  ))}
                  {isToday && now >= toMinutes(OPEN_AT) && now <= toMinutes(CLOSE_AT) && (
                    <span className="room-now-line" style={{ left: blockStyle(OPEN_AT, `${Math.floor(now / 60)}:${now % 60}`).width }} />
                  )}
                </div>
                <div className="room-hours">
                  {HOUR_MARKS.map((h) => <span key={h}>{clock(h).replace(':00', '').replace(' ', '')}</span>)}
                </div>
              </div>

              {canBook && (
                <div className="card-foot row spread">
                  <span className="muted" style={{ fontSize: '.8rem' }}>
                    {list.length ? `${list.length} booked` : 'No bookings'}
                  </span>
                  <button type="button" className="btn btn-2 btn-sm" onClick={() => startBooking(room.value)}>
                    <Icon name="plus" size={13} /> Book {room.label}
                  </button>
                </div>
              )}
            </section>
          )
        })}
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Bookings · {formatDate(date)}</h2>
            <p className="sub">Updates the moment anyone books, moves or cancels.</p>
          </div>
          <span className="chip"><span className="live-dot" /> Live</span>
        </div>
        <div className="card-body flush">
          {loading ? <SkeletonRows rows={4} avatar={false} />
            : rows.length === 0 ? (
              <EmptyState icon="calendar" title="No bookings for this day"
                hint={canBook ? 'All rooms are free. Book one with the button above.' : 'All rooms are free.'} />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Room</th>
                      <th>Meeting</th>
                      <th>Team</th>
                      <th>Booked by</th>
                      <th>Booked</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((b) => (
                      <tr key={b.id} style={isOver(b) ? { opacity: 0.55 } : undefined}>
                        <td className="nowrap tnum">
                          {clockRange(hhmm(b.start_time), hhmm(b.end_time))}
                          {isLive(b) && <> <Badge label="In use" tone="bad" /></>}
                        </td>
                        <td className="nowrap">{roomLabel(b.room)}</td>
                        <td>{b.purpose}</td>
                        <td>{b.team || '—'}</td>
                        <td className="nowrap">{b.booked_by_name || '—'}</td>
                        <td className="nowrap muted" title={new Date(b.created_at).toLocaleString('en-IN')}>
                          {timeAgo(b.created_at)}
                        </td>
                        <td>
                          {canEdit(b) && !isOver(b) && (
                            <div className="row-actions">
                              <button type="button" className="btn btn-2 btn-sm" onClick={() => setEditing(b)}>
                                <Icon name="edit" size={13} /> Edit
                              </button>
                              <button type="button" className="icon-btn" onClick={() => setRemoving(b)} title="Cancel booking">
                                <Icon name="trash" size={15} />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </div>
      </section>

      {editing && (
        <BookingForm
          value={editing}
          employeeName={employee?.full_name}
          onClose={() => setEditing(null)}
          onSaved={(msg, savedDate) => {
            setEditing(null)
            toast.success(msg)
            if (savedDate && savedDate !== date) setDate(savedDate)
            else load(true)
          }}
        />
      )}

      {removing && (
        <Confirm
          title={`Cancel this booking?`}
          body={`${roomLabel(removing.room)}, ${clockRange(hhmm(removing.start_time), hhmm(removing.end_time))} on ${formatDate(removing.booking_date)} — "${removing.purpose}". The slot opens up for everyone.`}
          confirmLabel="Cancel booking" danger busy={busy}
          onConfirm={cancelBooking} onClose={() => setRemoving(null)} />
      )}
    </>
  )
}

/** The viewed day, unless it is past or today's last slot has gone — then tomorrow. */
function firstBookableDate(viewed) {
  const today = todayISO()
  if (viewed > today) return viewed
  if (nowMinutes() < toMinutes(CLOSE_AT) - 30) return today
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return todayISO(tomorrow)
}

function BookingForm({ value, employeeName, onClose, onSaved }) {
  const isNew = !value.id
  const [form, setForm] = useState(() => ({
    room: value.room || ROOMS[0].value,
    booking_date: value.booking_date || todayISO(),
    start_time: hhmm(value.start_time) || '',
    end_time: hhmm(value.end_time) || '',
    team: value.team || '',
    purpose: value.purpose || ''
  }))
  const [taken, setTaken] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }))

  // What's already booked in that room on that day, so clashes show before saving.
  useEffect(() => {
    let active = true
    if (!form.booking_date) { setTaken([]); return undefined }
    supabase
      .from('room_bookings')
      .select('id, room, start_time, end_time, purpose, booked_by_name')
      .eq('booking_date', form.booking_date)
      .order('start_time')
      .then(({ data }) => { if (active) setTaken(data || []) })
    return () => { active = false }
  }, [form.booking_date])

  const isToday = form.booking_date === todayISO()
  const now = nowMinutes()
  const roomTaken = taken.filter((b) => b.room === form.room && b.id !== value.id)

  const startOptions = SLOTS.slice(0, -1).filter((s) =>
    !isToday || toMinutes(s) + 30 > now || s === form.start_time)   // keep a live booking's own start
  const endOptions = SLOTS.filter((s) => form.start_time && toMinutes(s) > toMinutes(form.start_time))

  const clash = form.start_time && form.end_time
    ? findClash(taken, { room: form.room, start: form.start_time, end: form.end_time, ignoreId: value.id })
    : null

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (!form.booking_date) { setError('Pick a date.'); return }
    if (!form.start_time || !form.end_time) { setError('Pick a start and end time.'); return }
    if (toMinutes(form.end_time) <= toMinutes(form.start_time)) { setError('The meeting must end after it starts.'); return }
    if (form.purpose.trim().length < 2) { setError('Add the meeting name or purpose.'); return }
    if (clash) {
      setError(`${roomLabel(form.room)} is already booked ${clockRange(hhmm(clash.start_time), hhmm(clash.end_time))}. Pick another time or the other room.`)
      return
    }

    setBusy(true)
    const payload = {
      room: form.room,
      booking_date: form.booking_date,
      start_time: form.start_time,
      end_time: form.end_time,
      team: form.team.trim() || null,
      purpose: form.purpose.trim()
    }
    const { error: saveError } = isNew
      ? await supabase.from('room_bookings').insert(payload)
      : await supabase.from('room_bookings').update(payload).eq('id', value.id)
    setBusy(false)

    if (saveError) {
      if (saveError.code === '23P01') setError('Someone just booked part of this slot. Pick another time.')
      else if (saveError.code === '42501') setError('Only team leads and HR can book rooms.')
      else setError(saveError.message)
      return
    }
    onSaved(
      isNew
        ? `${roomLabel(payload.room)} booked, ${clockRange(payload.start_time, payload.end_time)}.`
        : 'Booking updated.',
      payload.booking_date
    )
  }

  return (
    <Modal
      title={isNew ? 'Book a room' : 'Edit booking'}
      subtitle={`Open ${clock(OPEN_AT)} – ${clock(CLOSE_AT)}`}
      onClose={onClose}
    >
      {error && <div className="alert alert-bad"><Icon name="alert" size={16} /><span>{error}</span></div>}
      <form onSubmit={submit}>
        <div className="field">
          <label>Room</label>
          <div className="room-pick" role="radiogroup" aria-label="Room">
            {ROOMS.map((r) => (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={form.room === r.value}
                className={form.room === r.value ? 'on' : ''}
                onClick={() => setForm((f) => ({ ...f, room: r.value }))}
              >
                <Icon name="building" size={16} /> {r.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="rb_date">Date</label>
          <DateField id="rb_date" value={form.booking_date} min={todayISO()} required
            onChange={(e) => setForm((f) => ({ ...f, booking_date: e.target.value, start_time: '', end_time: '' }))} />
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="rb_start">Start time</label>
            <select id="rb_start" value={form.start_time} required
              onChange={(e) => {
                const start = e.target.value
                setForm((f) => ({
                  ...f,
                  start_time: start,
                  end_time: f.end_time && toMinutes(f.end_time) > toMinutes(start)
                    ? f.end_time
                    : SLOTS[Math.min(SLOTS.indexOf(start) + 2, SLOTS.length - 1)]   // default: one hour
                }))
              }}>
              <option value="">Select</option>
              {startOptions.map((s) => <option key={s} value={s}>{clock(s)}</option>)}
            </select>
            {startOptions.length === 0 && (
              <span className="hint">No slots left today (rooms close at {clock(CLOSE_AT)}). Pick a later date.</span>
            )}
          </div>
          <div className="field">
            <label htmlFor="rb_end">End time</label>
            <select id="rb_end" value={form.end_time} onChange={set('end_time')} required disabled={!form.start_time}>
              <option value="">Select</option>
              {endOptions.map((s) => <option key={s} value={s}>{clock(s)}</option>)}
            </select>
          </div>
        </div>

        {roomTaken.length > 0 && (
          <div className="room-taken">
            <span className="muted">Already booked in {roomLabel(form.room)}:</span>
            {roomTaken.map((b) => (
              <span key={b.id} className={clash && clash.id === b.id ? 'chip room-taken-clash' : 'chip'}>
                {clockRange(hhmm(b.start_time), hhmm(b.end_time))}
              </span>
            ))}
          </div>
        )}

        <div className="field">
          <label htmlFor="rb_purpose">Meeting name / purpose</label>
          <input id="rb_purpose" value={form.purpose} onChange={set('purpose')}
            placeholder="Weekly content review" required />
        </div>

        <div className="field-row">
          <div className="field">
            <label htmlFor="rb_team">Team / department</label>
            <input id="rb_team" value={form.team} onChange={set('team')} placeholder="Marketing" />
          </div>
          <div className="field">
            <label htmlFor="rb_by">Booked by</label>
            <input id="rb_by" value={isNew ? (employeeName || 'You') : (value.booked_by_name || '—')} disabled />
            <span className="hint">{isNew ? 'Filled in automatically.' : 'Stays with the original booker.'}</span>
          </div>
        </div>

        <div className="form-actions">
          <button type="button" className="btn btn-2" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="btn" disabled={busy || Boolean(clash)}>
            {busy && <span className="spinner" />} {isNew ? 'Book room' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
