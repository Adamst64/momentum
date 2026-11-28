import React, { useState } from 'react';
import { T } from '../../theme';
import { getMondayId, formatWeekRange, parsePayEntry, crewWeekPay, dayEntries, tripOf, formatHours, TRIP_COLOR } from '../../utils/workUtils';
import { ConfirmSheet } from '../routines/CommitmentSheets';

const NO_LEAD = '#E8875A'; // orange tag for days worked without being crew leader

function fmt(n) {
  if (!n) return '—';
  return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function StatBox({ value, label, color, strong }) {
  return (
    <div style={{ background: T.bg, border: `1px solid ${strong ? T.khaki + '66' : T.cardBorder}`, borderRadius: 8, padding: '6px 2px', textAlign: 'center' }}>
      <div style={{ fontSize: strong ? 18 : 15, fontWeight: strong ? 800 : 700, color, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 10, color: T.muted, marginTop: 2 }}>{label}</div>
    </div>
  );
}

// Every week works the same: "Mark Paid" opens the amount field and saves both at
// once; once paid, the amount shows with a pencil to fix it, and Paid can be
// undone (with a confirm) if it was marked by mistake
// A payment covers the days it was marked for; a day added later makes the week
// "partially paid" until "Pay rest" adds that day's amount.
function WeekCrewRow({ mondayId, crewId, stats, rawEntry, crews, onSetPayment }) {
  const dayIds = stats.days.map(d => d.id);
  const { paid, amount: savedAmount, unpaidDays, status } = crewWeekPay(rawEntry, dayIds);
  const crew = crews.find(c => c.id === crewId);
  const [localAmt, setLocalAmt]       = useState('');
  const [editing, setEditing]         = useState(false);
  const [marking, setMarking]         = useState(false); // "Mark Paid" amount field open
  const [extraAmt, setExtraAmt]       = useState('');
  const [payingRest, setPayingRest]   = useState(false);
  const [confirmUnpay, setConfirmUnpay] = useState(false);

  const startEdit = () => { setLocalAmt(savedAmount > 0 ? String(savedAmount) : ''); setPayingRest(false); setEditing(true); };
  const saveAmount = () => {
    onSetPayment(mondayId, crewId, paid, parseFloat(localAmt) || 0);
    setEditing(false);
  };
  // "Mark Paid" opens the amount field right here; Save marks it paid with that amount
  const startMarking = () => { setLocalAmt(savedAmount > 0 ? String(savedAmount) : ''); setEditing(false); setMarking(true); };
  const saveMarkPaid = () => {
    onSetPayment(mondayId, crewId, true, parseFloat(localAmt) || 0, dayIds);
    setMarking(false);
  };
  const setPaid = (newPaid) => {
    const amount = editing ? parseFloat(localAmt) || 0 : savedAmount;
    onSetPayment(mondayId, crewId, newPaid, amount, newPaid ? dayIds : undefined);
    setEditing(false);
  };
  // Money for the days added after the first payment: added on top of the total
  const payRest = () => {
    onSetPayment(mondayId, crewId, true, savedAmount + (parseFloat(extraAmt) || 0), dayIds);
    setPayingRest(false);
  };
  const shortDate = id => new Date(id + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });

  const dc = stats.days.length;
  const leadDays = stats.days.filter(d => d.isCrewLead).length;

  const sortedDays = [...stats.days].sort((a, b) => a.id.localeCompare(b.id));

  return (
    <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.cardBorder}` }}>
      {/* Crew + paid */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {crew?.color && <div style={{ width: 8, height: 8, borderRadius: '50%', background: crew.color, flexShrink: 0 }} />}
          <span style={{ fontSize: 15, fontWeight: 700, color: T.text }}>{crew?.name || 'No crew'}</span>
        </div>
        {status === 'partial' ? (
          <button
            onClick={() => setConfirmUnpay(true)}
            aria-label="Partially paid. Tap to mark as unpaid"
            style={{
              padding: '6px 13px', borderRadius: 10, fontSize: 13, fontWeight: 600, flexShrink: 0,
              background: T.khaki + '22', color: T.khaki, border: `1px solid ${T.khaki}44`,
            }}
          >Partially paid</button>
        ) : (
          <button
            onClick={() => (paid ? setConfirmUnpay(true) : marking ? setMarking(false) : startMarking())}
            aria-label={paid ? 'Paid. Tap to mark as unpaid' : 'Mark paid'}
            style={{
              padding: '6px 13px', borderRadius: 10, fontSize: 13, fontWeight: 600, flexShrink: 0,
              background: paid ? T.green + '22' : T.subtle,
              color: paid ? T.green : T.muted,
              border: `1px solid ${paid ? T.green + '44' : T.cardBorder}`,
            }}
          >{paid ? 'Paid ✓' : 'Mark Paid'}</button>
        )}
      </div>

      {marking && !paid && (
        <div style={{ background: T.green + '10', border: `1px solid ${T.green}33`, borderRadius: 10, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ fontSize: 13, color: T.text, marginBottom: 8 }}>How much were you paid for this week?</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 14, color: T.muted }}>$</span>
            <input
              autoFocus value={localAmt} inputMode="decimal" placeholder="Amount…"
              aria-label="Amount paid"
              onChange={e => setLocalAmt(e.target.value.replace(/[^0-9.]/g, ''))}
              onKeyDown={e => { if (e.key === 'Enter') saveMarkPaid(); if (e.key === 'Escape') setMarking(false); }}
              style={{ flex: 1, minWidth: 0, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 8, padding: '9px 12px', color: T.text, fontSize: 15, outline: 'none' }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button onClick={() => setMarking(false)} style={{ flex: 1, padding: '10px 0', borderRadius: 10, background: T.subtle, color: T.muted, fontSize: 14, fontWeight: 600 }}>Cancel</button>
            <button onClick={saveMarkPaid} style={{ flex: 2, padding: '10px 0', borderRadius: 10, background: T.olive, color: '#fff', fontSize: 14, fontWeight: 700 }}>Save as paid</button>
          </div>
        </div>
      )}

      {status === 'partial' && (
        <div style={{ background: T.khaki + '14', border: `1px solid ${T.khaki}33`, borderRadius: 10, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ fontSize: 13, color: T.text }}>
            Not paid yet: <b>{unpaidDays.map(shortDate).join(', ')}</b>
          </div>
          {payingRest ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
              <span style={{ fontSize: 14, color: T.muted }}>+ $</span>
              <input
                autoFocus value={extraAmt} inputMode="decimal" placeholder={`For ${unpaidDays.length === 1 ? 'that day' : 'those days'}…`}
                onChange={e => setExtraAmt(e.target.value.replace(/[^0-9.]/g, ''))}
                onKeyDown={e => { if (e.key === 'Enter') payRest(); if (e.key === 'Escape') setPayingRest(false); }}
                style={{ flex: 1, minWidth: 0, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 8, padding: '8px 12px', color: T.text, fontSize: 15, outline: 'none' }}
              />
              <button onClick={() => setPayingRest(false)} aria-label="Cancel" style={{ padding: '8px 12px', borderRadius: 8, background: T.subtle, color: T.muted, fontSize: 14, fontWeight: 700 }}>✕</button>
              <button onClick={payRest} aria-label="Save payment for the rest" style={{ padding: '8px 14px', borderRadius: 8, background: T.olive, color: '#fff', fontSize: 14, fontWeight: 700 }}>✓</button>
            </div>
          ) : (
            <button
              onClick={() => { setExtraAmt(''); setEditing(false); setPayingRest(true); }}
              style={{ marginTop: 8, padding: '7px 12px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: T.green + '22', color: T.green, border: `1px solid ${T.green}44` }}
            >Pay rest…</button>
          )}
        </div>
      )}

      {/* Totals for the week */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 4, marginBottom: 10 }}>
        <StatBox value={dc} label={dc === 1 ? 'day' : 'days'} color={T.text} strong />
        <StatBox value={leadDays} label="leader" color={T.green} />
        <StatBox value={dc - leadDays} label="no leader" color={NO_LEAD} />
        <StatBox value={stats.windows} label="windows" color={T.text} />
        <StatBox value={stats.doors} label={stats.doors === 1 ? 'door' : 'doors'} color={T.text} />
      </div>

      {/* One row per day */}
      <div style={{ background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, marginBottom: 10 }}>
        {sortedDays.map((d, i) => {
          const c = d.isCrewLead ? T.green : NO_LEAD;
          const dayUnpaid = status === 'partial' && unpaidDays.includes(d.id);
          return (
            <div key={d.id} style={{ padding: '8px 10px', borderTop: i ? `1px solid ${T.cardBorder}` : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 13, color: T.text, fontWeight: 600, width: 74, flexShrink: 0, whiteSpace: 'nowrap' }}>
                  {new Date(d.id + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })}
                </span>
                <span style={{ fontSize: 10, fontWeight: 700, color: c, background: c + '22', border: `1px solid ${c}44`, borderRadius: 6, padding: '1px 6px', flexShrink: 0 }}>
                  {d.isCrewLead ? 'LEADER' : 'NO LEADER'}
                </span>
                {dayUnpaid && <span style={{ fontSize: 10, fontWeight: 700, color: T.red, flexShrink: 0 }}>NOT PAID</span>}
                <span style={{ flex: 1, textAlign: 'right', fontSize: 12, color: T.muted, whiteSpace: 'nowrap' }}>
                  {d.windows || 0} win · {d.doors || 0} door{d.doors === 1 ? '' : 's'}
                </span>
              </div>
              {d.comment && <div style={{ fontSize: 12, color: T.muted, marginTop: 3, paddingLeft: 82 }}>{d.comment}</div>}
            </div>
          );
        })}
      </div>

      {editing ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 14, color: T.muted }}>$</span>
          <input
            value={localAmt}
            onChange={e => setLocalAmt(e.target.value.replace(/[^0-9.]/g, ''))}
            onKeyDown={e => { if (e.key === 'Enter') saveAmount(); if (e.key === 'Escape') setEditing(false); }}
            placeholder="Amount…"
            inputMode="decimal"
            autoFocus
            style={{
              flex: 1, minWidth: 0, background: T.bg, border: `1px solid ${T.cardBorder}`,
              borderRadius: 8, padding: '8px 12px', color: T.text, fontSize: 15,
              outline: 'none', colorScheme: 'dark',
            }}
          />
          <button
            onClick={() => setEditing(false)}
            aria-label="Cancel"
            style={{ padding: '8px 12px', borderRadius: 8, background: T.subtle, color: T.muted, fontSize: 14, fontWeight: 700, flexShrink: 0 }}
          >✕</button>
          <button
            onClick={saveAmount}
            aria-label="Save amount"
            style={{ padding: '8px 14px', borderRadius: 8, background: T.olive, color: '#fff', fontSize: 14, fontWeight: 700, flexShrink: 0 }}
          >✓</button>
        </div>
      ) : !marking && (paid || savedAmount > 0) && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: 16, fontWeight: 700, color: savedAmount > 0 ? T.khaki : T.muted }}>
            {savedAmount > 0 ? `$${savedAmount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : '—'}
          </span>
          <button
            onClick={startEdit}
            aria-label="Edit amount"
            style={{ fontSize: 16, color: T.muted, padding: '4px 8px' }}
          >✎</button>
        </div>
      )}

      {confirmUnpay && (
        <ConfirmSheet
          title={`Mark ${crew?.name || 'this crew'} as unpaid?`}
          message={`For the week of ${formatWeekRange(mondayId)}.${savedAmount > 0 ? ` The amount ($${savedAmount.toLocaleString('en-US')}) is kept.` : ''}`}
          confirmLabel="Mark unpaid"
          onConfirm={() => setPaid(false)}
          onClose={() => setConfirmUnpay(false)}
        />
      )}
    </div>
  );
}

// A trip-only day (nothing installed). Its pay stays open until you decide:
// paid (with the amount) or not paid. Reopening asks first.
function TripRow({ trip, crews, onSetTripPay }) {
  const crew = crews.find(c => c.id === trip.crewId);
  const [entering, setEntering] = useState(false);
  const [amt, setAmt] = useState('');
  const [confirmReopen, setConfirmReopen] = useState(false);
  const date = new Date(trip.id + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });
  const savePaid = () => { onSetTripPay(trip.id, 'paid', parseFloat(amt) || 0); setEntering(false); };

  return (
    <div style={{ padding: '12px 16px', borderBottom: `1px solid ${T.cardBorder}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: TRIP_COLOR, background: TRIP_COLOR + '22', border: `1px solid ${TRIP_COLOR}55`, borderRadius: 6, padding: '1px 6px', flexShrink: 0 }}>TRIP ONLY</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{date}</span>
        {crew?.color && <span style={{ width: 7, height: 7, borderRadius: '50%', background: crew.color }} />}
        <span style={{ fontSize: 12, color: T.muted, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{crew?.name || 'No crew'}</span>
        {trip.hours > 0 && <span style={{ fontSize: 12, color: T.muted, flexShrink: 0 }}>{formatHours(trip.hours)}</span>}
      </div>
      {trip.reason && <div style={{ fontSize: 12, color: T.muted, marginTop: 4 }}>{trip.reason}</div>}

      <div style={{ marginTop: 10 }}>
        {entering ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 14, color: T.muted }}>$</span>
            <input
              autoFocus value={amt} inputMode="decimal" placeholder="Amount paid…"
              onChange={e => setAmt(e.target.value.replace(/[^0-9.]/g, ''))}
              onKeyDown={e => { if (e.key === 'Enter') savePaid(); if (e.key === 'Escape') setEntering(false); }}
              style={{ flex: 1, minWidth: 0, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 8, padding: '8px 12px', color: T.text, fontSize: 15, outline: 'none' }}
            />
            <button onClick={() => setEntering(false)} aria-label="Cancel" style={{ padding: '8px 12px', borderRadius: 8, background: T.subtle, color: T.muted, fontSize: 14, fontWeight: 700 }}>✕</button>
            <button onClick={savePaid} aria-label="Save trip pay" style={{ padding: '8px 14px', borderRadius: 8, background: T.olive, color: '#fff', fontSize: 14, fontWeight: 700 }}>✓</button>
          </div>
        ) : trip.status ? (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: trip.status === 'paid' ? T.green : '#C9625B' }}>
              {trip.status === 'paid' ? `Paid ${fmt(trip.amount)} ✓` : 'Not paid'}
            </span>
            <button onClick={() => setConfirmReopen(true)} style={{ fontSize: 12, color: T.muted, padding: '4px 8px' }}>Change</button>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: 1, fontSize: 12, color: T.khaki }}>Pay not settled yet</span>
            <button onClick={() => { setAmt(''); setEntering(true); }} style={{ padding: '6px 12px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: T.green + '22', color: T.green, border: `1px solid ${T.green}44` }}>Paid…</button>
            <button onClick={() => onSetTripPay(trip.id, 'unpaid')} style={{ padding: '6px 12px', borderRadius: 10, fontSize: 13, fontWeight: 600, background: T.subtle, color: T.muted, border: `1px solid ${T.cardBorder}` }}>Not paid</button>
          </div>
        )}
      </div>

      {confirmReopen && (
        <ConfirmSheet
          title={`Reopen pay for the ${date} trip?`}
          message={trip.status === 'paid' ? `It's marked paid (${fmt(trip.amount)}). Reopening clears that so you can mark it again.` : "It's marked not paid. Reopening lets you mark it again."}
          confirmLabel="Reopen"
          onConfirm={() => onSetTripPay(trip.id, null)}
          onClose={() => setConfirmReopen(false)}
        />
      )}
    </div>
  );
}

export default function WorkPaySection({ days, weeks, crews, onSetPayment, onSetTripPay }) {
  const currentYear    = String(new Date().getFullYear());
  const currentMondayId = getMondayId((() => { const d = new Date(); const pad = n => String(n).padStart(2,'0'); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; })());
  const [summaryYear, setSummaryYear] = useState(currentYear);
  // Expanded weeks in the list; the current week starts open so its pay is easy to enter
  const [openWeeks, setOpenWeeks] = useState(() => new Set([currentMondayId]));
  const toggleWeek = id => setOpenWeeks(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const weeksMap = {};
  weeks.forEach(w => { weeksMap[w.id] = w; });

  // Group work days (exclude off) by week → crew
  const grouped = {};
  // (a day split between two crews counts for each crew)
  days.flatMap(dayEntries).forEach(day => {
    const wk  = getMondayId(day.id);
    const cid = day.crewId || '__none__';
    if (!grouped[wk]) grouped[wk] = {};
    if (!grouped[wk][cid]) grouped[wk][cid] = { days: [], windows: 0, doors: 0 };
    grouped[wk][cid].days.push(day);
    grouped[wk][cid].windows += day.windows || 0;
    grouped[wk][cid].doors   += day.doors   || 0;
  });

  // Trip-only days by week; their pay is settled per trip, not per crew-week
  const tripsByWeek = {};
  days.map(tripOf).filter(Boolean).forEach(t => {
    const wk = getMondayId(t.id);
    (tripsByWeek[wk] = tripsByWeek[wk] || []).push(t);
  });
  Object.values(tripsByWeek).forEach(list => list.sort((a, b) => a.id.localeCompare(b.id)));
  const tripPaidIn = wk => (tripsByWeek[wk] || []).reduce((a, t) => a + t.amount, 0);

  // Earnings per year → crewId → sum of paid amounts
  const earnings = {};
  weeks.forEach(w => {
    const yr = w.id.slice(0, 4);
    Object.entries(w).forEach(([key, val]) => {
      if (key === 'id') return;
      const { paid, amount } = parsePayEntry(val);
      if (paid && amount > 0) {
        if (!earnings[yr]) earnings[yr] = {};
        earnings[yr][key] = (earnings[yr][key] || 0) + amount;
      }
    });
  });

  // Available years: only years that have actual (non-off) work days
  const yearSet = new Set(days.filter(d => !d.isOff).map(d => d.id.slice(0, 4)));
  const availableYears = [...yearSet].sort((a, b) => b.localeCompare(a));
  // If selected year no longer has data, snap to most recent
  const effectiveSummaryYear = availableYears.includes(summaryYear)
    ? summaryYear
    : (availableYears[0] || currentYear);

  const sortedWeekIds = [...new Set([...Object.keys(grouped), ...Object.keys(tripsByWeek)])].sort((a, b) => b.localeCompare(a));

  const yearData  = earnings[effectiveSummaryYear] || {};
  // Trip-only days this year: count, how they were settled, and pay (added to the total)
  const yearTrips   = days.map(tripOf).filter(t => t && t.id.slice(0, 4) === effectiveSummaryYear);
  const tripsPaid   = yearTrips.filter(t => t.status === 'paid');
  const tripsUnpaid = yearTrips.filter(t => t.status === 'unpaid').length;
  const tripsOpen   = yearTrips.filter(t => !t.status).length;
  const tripPayYear = tripsPaid.reduce((a, t) => a + t.amount, 0);
  const yearTotal = Object.values(yearData).reduce((s, v) => s + v, 0) + tripPayYear;
  // Trips belong to the crew they were for: their pay and count show on that crew's row
  const tripPayByCrew = {}, tripsByCrew = {};
  yearTrips.forEach(t => {
    const cid = t.crewId || '__none__';
    tripsByCrew[cid] = (tripsByCrew[cid] || 0) + 1;
    if (t.status === 'paid') tripPayByCrew[cid] = (tripPayByCrew[cid] || 0) + t.amount;
  });

  // Days worked per crew for the selected year
  const yearDaysMap = {};
  days.filter(d => d.id.slice(0, 4) === effectiveSummaryYear).flatMap(dayEntries).filter(e => e.crewId)
    .forEach(e => { yearDaysMap[e.crewId] = (yearDaysMap[e.crewId] || 0) + 1; });
  // Calendar days worked (a split day is still one day)
  const totalYearDays = days.filter(d => d.id.slice(0, 4) === effectiveSummaryYear && dayEntries(d).length > 0).length;
  const uniqueDays = crewMap => new Set(Object.values(crewMap).flatMap(st => st.days.map(d => d.id))).size;

  // All crews that have days or earnings in selected year, sorted by days desc
  const allYearCrewIds = [...new Set([...Object.keys(yearDaysMap), ...Object.keys(yearData), ...Object.keys(tripsByCrew)])]
    .sort((a, b) => (yearDaysMap[b] || 0) - (yearDaysMap[a] || 0));

  // Avg days/week for the year (exclude current week)
  const yearCompletedWeeks = Object.entries(grouped)
    .filter(([wk]) => wk.slice(0, 4) === effectiveSummaryYear && wk !== currentMondayId);
  const avgDaysPerWeek = yearCompletedWeeks.length > 0
    ? (yearCompletedWeeks.reduce((s, [, cm]) => s + uniqueDays(cm), 0) / yearCompletedWeeks.length)
    : null;

  // Avg $/week — only weeks where every crew entry is paid (exclude current week)
  const fullyPaidWeeks = yearCompletedWeeks.filter(([wk, crewMap]) => {
    const wd = weeksMap[wk] || {};
    return Object.keys(crewMap).every(cid => crewWeekPay(wd[cid], crewMap[cid].days.map(d => d.id)).status === 'paid');
  });
  const avgAmtPerWeek = fullyPaidWeeks.length > 0
    ? fullyPaidWeeks.reduce((s, [wk]) => {
        const wd = weeksMap[wk] || {};
        return s + tripPaidIn(wk) + Object.entries(wd).filter(([k]) => k !== 'id').reduce((a, [, v]) => {
          const { paid, amount } = parsePayEntry(v);
          return a + (paid ? amount : 0);
        }, 0);
      }, 0) / fullyPaidWeeks.length
    : null;

  // Days off / weekend work for the year. A day off is any elapsed day with no work
  // logged (marked off or left empty), counted from the first logged day onward.
  // Today only counts once it has an entry.
  const ymdStr = d => { const pad = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const todayStr  = ymdStr(new Date());
  const dayById   = {};
  days.forEach(d => { dayById[d.id] = d; });
  const firstLogged = days.map(d => d.id).sort()[0];
  let offTotal = 0, offWeekdays = 0, weekendWorked = 0;
  if (firstLogged) {
    const from = [`${effectiveSummaryYear}-01-01`, firstLogged].sort()[1];
    const to   = [`${effectiveSummaryYear}-12-31`, todayStr].sort()[0];
    for (const d = new Date(from + 'T12:00:00'); ymdStr(d) <= to; d.setDate(d.getDate() + 1)) {
      const id = ymdStr(d);
      const entry = dayById[id];
      if (id === todayStr && !entry) continue;
      const weekend = d.getDay() === 0 || d.getDay() === 6;
      // A trip-only day isn't a day off, but it isn't weekend work either
      const notOff  = entry && !entry.isOff;
      if (!notOff) { offTotal++; if (!weekend) offWeekdays++; }
      else if (weekend && dayEntries(entry).length > 0) weekendWorked++;
    }
  }

  const hasAnyData = days.filter(d => !d.isOff).length > 0 || weeks.length > 0;
  if (!hasAnyData) {
    return (
      <div style={{ background: T.card, border: `1px solid ${T.cardBorder}`, borderRadius: 12, padding: '24px 16px', textAlign: 'center', color: T.muted, fontSize: 13 }}>
        No work days logged yet
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>

      {/* ── Yearly earnings summary ── */}
      {availableYears.length > 0 && (
        <div style={{ background: T.card, border: `1px solid ${T.cardBorder}`, borderRadius: 14, overflow: 'hidden' }}>
          {/* Year tabs */}
          <div style={{ padding: '10px 16px', borderBottom: `1px solid ${T.cardBorder}`, display: 'flex', gap: 6, overflowX: 'auto' }}>
            {availableYears.map(y => (
              <button
                key={y}
                onClick={() => setSummaryYear(y)}
                style={{
                  padding: '5px 14px', borderRadius: 20, fontSize: 13, fontWeight: 600, flexShrink: 0,
                  background: effectiveSummaryYear === y ? T.olive : T.subtle,
                  color: effectiveSummaryYear === y ? '#fff' : T.muted,
                  transition: 'background 0.15s',
                }}
              >{y}</button>
            ))}
          </div>

          {/* Crew breakdown */}
          {allYearCrewIds.length === 0 ? (
            <div style={{ padding: '14px 16px', fontSize: 13, color: T.muted }}>
              No work days logged for {effectiveSummaryYear} yet.
            </div>
          ) : (
            allYearCrewIds.map(crewId => {
              const crew   = crews.find(c => c.id === crewId);
              const amount = (yearData[crewId] || 0) + (tripPayByCrew[crewId] || 0);
              const dc     = yearDaysMap[crewId] || 0;
              const trips  = tripsByCrew[crewId] || 0;
              return (
                <div key={crewId} style={{ padding: '10px 16px', borderBottom: `1px solid ${T.cardBorder}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {crew?.color && <div style={{ width: 8, height: 8, borderRadius: '50%', background: crew.color }} />}
                    <span style={{ fontSize: 14, color: T.text }}>{crew?.name || 'No crew'}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 12, color: T.muted }}>
                      {dc} day{dc !== 1 ? 's' : ''}
                      {trips > 0 && <span style={{ color: TRIP_COLOR }}> · {trips} trip{trips !== 1 ? 's' : ''}</span>}
                    </span>
                    <span style={{ fontSize: 15, fontWeight: 700, color: amount > 0 ? T.khaki : T.muted, minWidth: 40, textAlign: 'right' }}>{fmt(amount)}</span>
                  </div>
                </div>
              );
            })
          )}

          {/* Total row */}
          <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: T.subtle + '55' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: T.text }}>Total {effectiveSummaryYear}</span>
              <span style={{ fontSize: 12, color: T.muted }}>{totalYearDays} days</span>
            </div>
            <span style={{ fontSize: 19, fontWeight: 800, color: T.khaki }}>{fmt(yearTotal)}</span>
          </div>

          {/* Averages row */}
          {(avgDaysPerWeek !== null || avgAmtPerWeek !== null) && (
            <div style={{ padding: '10px 16px', display: 'flex', gap: 10, borderTop: `1px solid ${T.cardBorder}` }}>
              {avgDaysPerWeek !== null && (
                <div style={{ flex: 1, background: T.subtle, borderRadius: 10, padding: '8px 12px' }}>
                  <div style={{ fontSize: 11, color: T.muted, marginBottom: 2 }}>Avg days / week</div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: T.text }}>{avgDaysPerWeek.toFixed(1)}</div>
                  <div style={{ fontSize: 11, color: T.muted, marginTop: 1 }}>{yearCompletedWeeks.length} wk{yearCompletedWeeks.length !== 1 ? 's' : ''}</div>
                </div>
              )}
              {avgAmtPerWeek !== null && (
                <div style={{ flex: 1, background: T.subtle, borderRadius: 10, padding: '8px 12px' }}>
                  <div style={{ fontSize: 11, color: T.muted, marginBottom: 2 }}>Avg $ / week</div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: T.khaki }}>{fmt(avgAmtPerWeek)}</div>
                  <div style={{ fontSize: 11, color: T.muted, marginTop: 1 }}>{fullyPaidWeeks.length} paid wk{fullyPaidWeeks.length !== 1 ? 's' : ''}</div>
                </div>
              )}
            </div>
          )}

          {/* Days off / weekend work row */}
          {firstLogged && (
            <div style={{ padding: '0 16px 10px', display: 'flex', gap: 10, borderTop: avgDaysPerWeek !== null || avgAmtPerWeek !== null ? 'none' : `1px solid ${T.cardBorder}`, paddingTop: avgDaysPerWeek !== null || avgAmtPerWeek !== null ? 0 : 10 }}>
              <div style={{ flex: 1, background: T.subtle, borderRadius: 10, padding: '8px 12px' }}>
                <div style={{ fontSize: 11, color: T.muted, marginBottom: 2 }}>Days off</div>
                <div style={{ fontSize: 17, fontWeight: 700, color: T.text }}>{offTotal}</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 1 }}>{offWeekdays} on weekdays</div>
              </div>
              <div style={{ flex: 1, background: T.subtle, borderRadius: 10, padding: '8px 12px' }}>
                <div style={{ fontSize: 11, color: T.muted, marginBottom: 2 }}>Weekend work</div>
                <div style={{ fontSize: 17, fontWeight: 700, color: T.text }}>{weekendWorked}</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 1 }}>day{weekendWorked !== 1 ? 's' : ''} on Sat/Sun</div>
              </div>
            </div>
          )}
          {yearTrips.length > 0 && (
            <div style={{ padding: '0 16px 10px' }}>
              <div style={{ background: T.subtle, borderRadius: 10, padding: '8px 12px', border: `1px dashed ${TRIP_COLOR}66` }}>
                <div style={{ fontSize: 11, color: T.muted, marginBottom: 2 }}>Trip only</div>
                <div style={{ fontSize: 17, fontWeight: 700, color: TRIP_COLOR }}>{yearTrips.length} day{yearTrips.length !== 1 ? 's' : ''}</div>
                <div style={{ fontSize: 11, color: T.muted, marginTop: 1 }}>
                  {tripsPaid.length} paid · {tripsUnpaid} not paid{tripsOpen ? ` · ${tripsOpen} not settled` : ''}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Weekly rows: compact list, tap a week for details ── */}
      {sortedWeekIds.length > 0 && (
        <div style={{ background: T.card, border: `1px solid ${T.cardBorder}`, borderRadius: 14, overflow: 'hidden' }}>
          {sortedWeekIds.map((mondayId, i) => {
            const crewEntries = grouped[mondayId] || {};
            const weekTrips   = tripsByWeek[mondayId] || [];
            const tripsOpenWk = weekTrips.filter(t => !t.status).length;
            const weekDoc     = weeksMap[mondayId] || {};
            const isOpen      = openWeeks.has(mondayId);

            let totalW = 0, totalD = 0, totalDays = 0, paidAmt = 0, paidCount = 0;
            const crewIds = Object.keys(crewEntries);
            Object.values(crewEntries).forEach(st => { totalW += st.windows; totalD += st.doors; });
            totalDays = uniqueDays(crewEntries);
            let anyPaid = false;
            crewIds.forEach(cid => {
              const pay = crewWeekPay(weekDoc[cid], crewEntries[cid].days.map(d => d.id));
              if (pay.status === 'paid') paidCount++;
              if (pay.paid) { anyPaid = true; paidAmt += pay.amount; }
            });
            paidAmt += tripPaidIn(mondayId);
            const status = !crewIds.length ? (tripsOpenWk ? 'unpaid' : 'paid')
              : paidCount === crewIds.length ? 'paid' : anyPaid ? 'partial' : 'unpaid';
            const statusColor = status === 'paid' ? T.green : status === 'partial' ? T.khaki : '#C9625B'; // muted red

            return (
              <div key={mondayId} style={{ borderTop: i ? `1px solid ${T.cardBorder}` : 'none' }}>
                <button
                  onClick={() => toggleWeek(mondayId)}
                  aria-expanded={isOpen}
                  style={{ width: '100%', padding: '11px 16px', display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', background: isOpen ? T.subtle + '55' : 'transparent' }}
                >
                  <div style={{ display: 'flex', gap: 3, flexShrink: 0 }}>
                    {[...new Set([...crewIds, ...weekTrips.map(t => t.crewId || '__none__')])].map(cid => {
                      const c = crews.find(x => x.id === cid);
                      return <div key={cid} style={{ width: 7, height: 7, borderRadius: '50%', background: c?.color || T.muted }} />;
                    })}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>
                      {formatWeekRange(mondayId)}
                      {mondayId === currentMondayId && <span style={{ fontSize: 11, color: T.khaki, fontWeight: 500, marginLeft: 6 }}>this week</span>}
                    </div>
                    <div style={{ fontSize: 12, color: T.muted, marginTop: 2 }}>
                      <b style={{ color: T.text, fontSize: 13 }}>{totalDays} day{totalDays !== 1 ? 's' : ''}</b> · {totalW} win · {totalD} door{totalD === 1 ? '' : 's'}
                      {weekTrips.length > 0 && <span style={{ color: TRIP_COLOR }}> · {weekTrips.length} trip only</span>}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: paidAmt > 0 ? T.khaki : T.muted }}>{fmt(paidAmt)}</div>
                    <div style={{ fontSize: 11, color: statusColor, marginTop: 1 }}>
                      {!crewIds.length ? (tripsOpenWk ? 'Trip not settled' : 'Settled ✓')
                        : status === 'paid' ? 'Paid ✓' : status === 'partial' ? 'Partially paid' : 'Unpaid'}
                      {crewIds.length > 0 && tripsOpenWk > 0 && <span style={{ color: T.khaki }}> · trip open</span>}
                    </div>
                  </div>
                  <span style={{ fontSize: 12, color: T.muted, transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s', flexShrink: 0 }}>›</span>
                </button>
                {isOpen && (
                  <div style={{ borderTop: `1px solid ${T.cardBorder}`, background: T.bg + '55' }}>
                    {Object.entries(crewEntries).map(([crewId, stats]) => (
                      <WeekCrewRow
                        key={crewId}
                        mondayId={mondayId}
                        crewId={crewId}
                        stats={stats}
                        rawEntry={weekDoc[crewId]}
                        crews={crews}
                        onSetPayment={onSetPayment}
                      />
                    ))}
                    {weekTrips.map(t => (
                      <TripRow key={t.id} trip={t} crews={crews} onSetTripPay={onSetTripPay} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
