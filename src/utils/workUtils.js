export const CREW_COLORS = [
  '#4A90E2', // blue
  '#E8924A', // orange
  '#27AE60', // green
  '#9B59B6', // purple
  '#E84393', // pink
  '#F39C12', // amber
  '#1ABC9C', // teal
  '#E74C3C', // red
  '#00BCD4', // cyan
  '#8E44AD', // deep purple
  '#F1C40F', // yellow
  '#2ECC71', // light green
  '#E67E22', // dark orange
  '#3498DB', // light blue
];

export function parsePayEntry(val) {
  if (typeof val === 'boolean') return { paid: val, amount: 0 };
  if (val && typeof val === 'object') return { paid: val.paid === true, amount: Number(val.amount) || 0 };
  return { paid: false, amount: 0 };
}

// Which of a crew's days in a week its payment covers. Marking paid saves those
// days (paidDays); a day added later stays unpaid until it's paid too. Older
// entries without paidDays cover the days up to the date they were marked paid
// (all of them if that date isn't known).
export function isDayPaid(val, dayId) {
  if (!parsePayEntry(val).paid) return false;
  if (Array.isArray(val?.paidDays)) return val.paidDays.includes(dayId);
  if (val?.paidAt) return dayId <= dateStr(new Date(val.paidAt));
  return true;
}

// Pay state of one crew-week: 'paid' (every day covered), 'partial' (paid, but
// some days added after it) or 'unpaid'
export function crewWeekPay(val, dayIds) {
  const { paid, amount } = parsePayEntry(val);
  const unpaidDays = dayIds.filter(id => !isDayPaid(val, id));
  const status = !paid ? 'unpaid' : unpaidDays.length ? 'partial' : 'paid';
  return { paid, amount, unpaidDays, status };
}

function pad(n) { return String(n).padStart(2, '0'); }

export function dateStr(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Returns YYYY-MM-DD of the Monday that starts the week containing dateStr.
export function getMondayId(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay(); // 0=Sun
  d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function getWeekDates(mondayId) {
  const d = new Date(mondayId + 'T12:00:00');
  return Array.from({ length: 7 }, (_, i) => {
    const x = new Date(d);
    x.setDate(d.getDate() + i);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  });
}

export function formatWeekRange(mondayId) {
  const dates = getWeekDates(mondayId);
  const fmt = s => new Date(s + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${fmt(dates[0])} – ${fmt(dates[6])}`;
}

export function formatDayFull(ds) {
  return new Date(ds + 'T12:00:00').toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric',
  });
}

// A work day can hold a second crew (day.second = { crewId, windows, doors, isCrewLead, memberIds, comment })
// for the rare day split between two crews. Returns one entry per crew worked that day,
// each shaped like a day ({ id, crewId, windows, doors, isCrewLead, comment }).
// A "trip only" day (day.isTrip: went to the job, nothing installed) isn't work, so
// only its second crew, if any, counts here; see tripOf() for the trip itself.
export function dayEntries(day) {
  if (!day || day.isOff) return [];
  const out = day.isTrip ? [] : [day];
  if (day.second?.crewId) out.push({ comment: '', memberIds: [], ...day.second, id: day.id, isSecond: true });
  return out;
}

// Trip only: the job fell through (e.g. windows mismeasured). Not a working day and
// not a day off. Its pay is decided on its own: tripPay = { status: 'paid' | 'unpaid', amount }
// (no status yet = still open).
export const TRIP_COLOR = '#E8875A';
export function tripOf(day) {
  if (!day || day.isOff || !day.isTrip) return null;
  const pay = day.tripPay || {};
  return {
    id: day.id, crewId: day.crewId || null, memberIds: day.memberIds || [],
    hours: Number(day.tripHours) || 0, reason: (day.comment || '').trim(),
    status: pay.status === 'paid' || pay.status === 'unpaid' ? pay.status : null,
    amount: pay.status === 'paid' ? Number(pay.amount) || 0 : 0,
  };
}

export const formatHours = h => `${h} hour${h === 1 ? '' : 's'}`;
