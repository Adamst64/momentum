import React, { useState, useRef } from 'react';
import { T } from '../../theme';
import { useSwipe, animateSlide } from '../../hooks/useSwipe';
import { getMondayId, isDayPaid, dayEntries, TRIP_COLOR } from '../../utils/workUtils';

const MONTH_FULL = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DAY_LABELS = ['Mo','Tu','We','Th','Fr','Sa','Su'];

function mondayOffset(year, month) {
  return (new Date(year, month - 1, 1).getDay() + 6) % 7;
}

function pad(n) { return String(n).padStart(2, '0'); }

export default function WorkCalendar({ days, weeks, crews, onSelectDay }) {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const [year,     setYear]     = useState(now.getFullYear());
  const [month,    setMonth]    = useState(now.getMonth() + 1);
  const [selected, setSelected] = useState(null);
  const gridRef = useRef(null);

  const prevMonth = () => { animateSlide(gridRef.current, 'prev'); if (month === 1) { setMonth(12); setYear(y => y - 1); } else setMonth(m => m - 1); };
  const nextMonth = () => { animateSlide(gridRef.current, 'next'); if (month === 12) { setMonth(1); setYear(y => y + 1); } else setMonth(m => m + 1); };
  const swipeRef = useSwipe(nextMonth, prevMonth);

  const offset      = mondayOffset(year, month);
  const daysInMonth = new Date(year, month, 0).getDate();

  const dayMap = {};
  days.forEach(d => { dayMap[d.id] = d; });

  const crewColorMap = {};
  (crews || []).forEach(c => { crewColorMap[c.id] = c.color; });

  const weeksMap = {};
  (weeks || []).forEach(w => { weeksMap[w.id] = w; });

  const cells = [
    ...Array(offset).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const handleSelect = (day) => {
    const ds = `${year}-${pad(month)}-${pad(day)}`;
    setSelected(ds);
    onSelectDay(ds);
  };

  return (
    <div ref={swipeRef} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <button onClick={prevMonth} style={{ color: T.muted, fontSize: 24, padding: '4px 10px', lineHeight: 1 }}>‹</button>
        <span style={{ fontSize: 15, fontWeight: 700, color: T.text }}>{MONTH_FULL[month - 1]} {year}</span>
        <button onClick={nextMonth} style={{ color: T.muted, fontSize: 24, padding: '4px 10px', lineHeight: 1 }}>›</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
        {DAY_LABELS.map(d => (
          <div key={d} style={{ textAlign: 'center', fontSize: 11, color: T.muted, fontWeight: 600, paddingBottom: 6 }}>{d}</div>
        ))}
      </div>

      <div style={{ overflow: 'hidden' }}>
      <div ref={gridRef} style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}>
        {cells.map((day, i) => {
          if (!day) return <div key={i} />;
          const ds        = `${year}-${pad(month)}-${pad(day)}`;
          const entry     = dayMap[ds];
          const isToday   = ds === todayStr;
          const isSel     = ds === selected;
          const isOff     = entry?.isOff;
          const isTrip    = !isOff && !!entry?.isTrip;
          const isLead    = dayEntries(entry).some(e => e.isCrewLead);
          const crewColor = entry?.crewId ? crewColorMap[entry.crewId] : null;
          const color2    = entry?.second?.crewId ? crewColorMap[entry.second.crewId] : null;
          const totalW    = (entry?.windows || 0) + (entry?.second?.windows || 0);
          const totalD    = (entry?.doors || 0) + (entry?.second?.doors || 0);
          const hasEntry  = !!entry;

          const isWorkDay = dayEntries(entry).some(e => e.crewId);
          let isPaid = false;
          if (isWorkDay) {
            const mondayId = getMondayId(ds);
            const weekDoc  = weeksMap[mondayId] || {};
            // Split day: paid only once every crew that day is paid for this day
            // (a day added after the week was paid stays red until it's paid too)
            isPaid = dayEntries(entry).every(e => !e.crewId || isDayPaid(weekDoc[e.crewId], ds));
          }

          const bg = isOff
            ? T.red + '22'
            : crewColor && color2
              ? `linear-gradient(135deg, ${crewColor}33 50%, ${color2}33 50%)`
              : crewColor
              ? crewColor + '28'
              : hasEntry ? T.olive + '18' : 'transparent';

          const borderColor = isTrip && !isWorkDay
            ? TRIP_COLOR
            : isToday && !isWorkDay
            ? T.khaki + '88'
            : isWorkDay
              ? (isPaid ? T.green : T.red)
              : isOff
                ? T.red + '55'
                : hasEntry ? T.olive + '33' : 'transparent';

          const borderWidth = isWorkDay ? 2 : 1;
          // Trip only (nothing installed): dashed orange, unless a second crew made it a work day
          const borderStyle = isTrip && !isWorkDay ? 'dashed' : 'solid';
          // Selection ring uses box-shadow so it sits outside the status border
          const selRing = isSel ? `0 0 0 2px ${T.khaki}` : 'none';

          const numColor = isToday
            ? T.khaki
            : isOff
              ? T.red
              : crewColor || (hasEntry ? T.oliveLight : T.text);

          return (
            <button
              key={i}
              onClick={() => handleSelect(day)}
              style={{ minHeight: 52, padding: '5px 2px 4px', borderRadius: 8, textAlign: 'center', position: 'relative', background: bg, border: `${borderWidth}px ${borderStyle} ${borderColor}`, boxShadow: selRing }}
            >
              {/* Crew leader indicator */}
              {isLead && (
                <div style={{ position: 'absolute', top: 3, right: 4, width: 5, height: 5, borderRadius: '50%', background: T.green }} />
              )}
              <div style={{ fontSize: 13, lineHeight: 1, color: numColor, fontWeight: isToday || hasEntry ? 700 : 400 }}>
                {day}
              </div>
              {hasEntry && !isOff && (
                <div style={{ fontSize: 8, color: crewColor || T.muted, marginTop: 3, lineHeight: 1.3, opacity: 0.9 }}>
                  {[totalW > 0 && `${totalW}w`, totalD > 0 && `${totalD}dr`].filter(Boolean).join(' ')}
                </div>
              )}
              {isTrip && (
                <div style={{ fontSize: 8, color: TRIP_COLOR, marginTop: 1, lineHeight: 1.3, fontWeight: 700 }}>trip</div>
              )}
              {isOff && (
                <div style={{ fontSize: 8, color: T.red, marginTop: 3, lineHeight: 1.3, opacity: 0.8 }}>off</div>
              )}
            </button>
          );
        })}
      </div>
      </div>

      {/* Status legend */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', paddingTop: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: T.green }} />
          <span style={{ fontSize: 11, color: T.muted }}>Crew leader</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: 'transparent', border: `2px solid ${T.green}` }} />
          <span style={{ fontSize: 11, color: T.muted }}>Paid</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: 'transparent', border: `2px solid ${T.red}` }} />
          <span style={{ fontSize: 11, color: T.muted }}>Unpaid</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: T.red + '44', border: `1px solid ${T.red + '55'}` }} />
          <span style={{ fontSize: 11, color: T.muted }}>Day off</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, border: `1.5px dashed ${TRIP_COLOR}` }} />
          <span style={{ fontSize: 11, color: T.muted }}>Trip only</span>
        </div>
      </div>

      {/* Crew color legend */}
      {(crews || []).length > 0 && (
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', paddingTop: 2 }}>
          {(crews || []).map(c => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <div style={{ width: 10, height: 10, borderRadius: 3, background: c.color }} />
              <span style={{ fontSize: 11, color: T.muted }}>{c.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
