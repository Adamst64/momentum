import React, { useState, useRef, useEffect, useId, useContext, createContext } from 'react';
import { T, gainColor } from './theme';
import { formatDateYear } from '../../utils/dateUtils';
import { money, pct } from '../../utils/investing';
import { SERIES, OTHER_COLOR, noSelect } from './ui';

export const DIV_COLOR = '#BF5AF2';
export const NOTE_COLOR = '#FFD60A'; // your own marks on a chart

// ── Portfolio value over time (single series, touch/hover crosshair) ────────

// onScrub(point | null): when given, the parent shows the touched value (in a
// headline) and the chart drops its own readout row.
// refs: horizontal dashed lines [{ value, label, color }] (avg cost, target…),
// markers: vertical lines [{ date, label }] at the first point on/after date.
// trades: buy/sell dots [{ id, date, price, type }] drawn at the trade price;
// a tap (not a drag) on or next to one calls onTradeTap(id), elsewhere onTradeTap(null).
// onRange({ from, to } | null): two fingers on the chart select the period between them.
// Intraday charts: pre-market, the regular session and after hours of each day
// are separate stretches; scrubbing lights up the one under your finger
const ET_HOUR = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' });
// 'pre' | 'post' | 'overnight' | null for a point (older points only say ext: true, so the hour decides)
export function extSession(p) {
  if (!p?.ext) return null;
  if (p.ext === 'pre' || p.ext === 'post' || p.ext === 'overnight') return p.ext;
  const h = p.t ? Number(ET_HOUR.format(new Date(p.t * 1000))) : 12;
  return h >= 20 || h < 4 ? 'overnight' : h >= 12 ? 'post' : 'pre';
}

export function ValueChart({ points, hide, onScrub, onRange, refs = [], markers = [], trades = [], selectedTrade = null, onTradeTap, emptyText, zeroSplit = false }) {
  const [hover, setHoverState] = useState(null);
  // As wide as the space it's in (a laptop's wider column too); 340 until measured
  const [W, setW] = useState(340);
  const wrap = useRef(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w > 0) setW(Math.max(280, w)); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length >= 2]); // eslint-disable-line react-hooks/exhaustive-deps
  const gradId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const setHover = i => { setHoverState(i); if (onScrub) onScrub(i === null ? null : points[i]); };
  const [range, setRangeState] = useState(null); // [fromIndex, toIndex]
  const setRange = r => {
    setRangeState(r);
    if (onRange) onRange(r ? { from: points[r[0]], to: points[r[1]] } : null);
  };
  const ref = useRef(null);
  const downAt = useRef(null);
  const fingers = useRef(new Map()); // pointerId → clientX
  const pinching = useRef(false);
  // One finger: 'pending' until it moves sideways (scrub) or vertically (left to
  // the page: scroll / pull to refresh), or rests 200 ms (scrub in place)
  const gesture = useRef(null); // { mode, x0, y0, timer }

  // A second finger on the chart is ours: stop Safari from treating it as a
  // text selection or zoom (needs a non-passive native listener)
  const hasChart = points.length >= 2;
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    // Once a sideways scrub (or a hold) has started, the chart keeps the finger
    // until it lifts: drifting down keeps moving the line instead of handing the
    // gesture to the page (scroll / pull to refresh). While still undecided, a
    // mostly-sideways move is claimed too, so the page can't grab it first.
    let start = null;
    const onStart = e => {
      if (e.touches.length > 1) { e.preventDefault(); return; }
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = e => {
      if (e.touches.length > 1 || pinching.current) { e.preventDefault(); return; }
      const g = gesture.current;
      if (g?.mode === 'scrub') { e.preventDefault(); return; }
      if (g?.mode === 'pending' && start) {
        const dx = Math.abs(e.touches[0].clientX - start.x), dy = Math.abs(e.touches[0].clientY - start.y);
        if (dx >= dy && dx > 2) e.preventDefault();
      }
    };
    el.addEventListener('touchstart', onStart, { passive: false });
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => { el.removeEventListener('touchstart', onStart); el.removeEventListener('touchmove', onMove); };
  }, [hasChart]);
  if (points.length < 2) {
    return (
      <div style={{ fontSize: 13, color: T.muted, textAlign: 'center', padding: '24px 8px', lineHeight: 1.5 }}>
        {emptyText || 'The chart fills in as days pass. A value is saved after each market close, and whenever prices update while the market is open.'}
      </div>
    );
  }

  const H = 260, PAD = 4;
  const vals = points.map(p => p.value);
  const refVals = refs.filter(r => r.value > 0).map(r => r.value);
  // Trades inside the chart's dates, each placed on its day (or the next point)
  const lastDate = points[points.length - 1].date;
  const tradeDots = trades
    .filter(t => t.date >= points[0].date && t.date <= lastDate && t.price > 0)
    // A dot tied to one intraday step (atT: that point's time) sits on that step, not the day's first
    .map(t => ({ ...t, i: t.atT ? points.findIndex(p => p.t === t.atT) : points.findIndex(p => p.date >= t.date) }))
    .filter(t => t.i >= 0);
  const tradeVals = tradeDots.map(t => t.price);
  // Scale to the prices (and trades) themselves, so the line's moves are readable.
  // A reference line (avg cost, analyst target…) joins the scale only when it's near
  // the prices; one far away is pinned to the top or bottom edge with an arrow.
  const dLo = Math.min(...vals, ...tradeVals), dHi = Math.max(...vals, ...tradeVals);
  const dSpan = dHi - dLo || Math.abs(dHi) * 0.02 || 1;
  const near = v => v >= dLo - dSpan * 0.35 && v <= dHi + dSpan * 0.35;
  const nearRefs = refVals.filter(near);
  // Room at the top / bottom for the pinned labels so they don't sit on the line
  const farUp = refVals.filter(v => !near(v) && v > dHi).length, farDown = refVals.filter(v => !near(v) && v < dLo).length;
  const min = Math.min(dLo, ...nearRefs) - dSpan * (0.06 + farDown * 0.12), max = Math.max(dHi, ...nearRefs) + dSpan * (0.06 + farUp * 0.12);
  const span = max - min || 1;
  const edgeCount = { top: 0, bottom: 0 };
  const x = i => PAD + (i / (points.length - 1)) * (W - PAD * 2);
  const y = v => PAD + (1 - (v - min) / span) * (H - PAD * 2);
  // An event's dot: above the price, stacking upward; below it when there's no room
  const eventY = t => {
    const above = y(t.price) - 12 - (t.stack || 0) * 13;
    return above >= 18 ? above : Math.min(H - 8, y(t.price) + 12 + (t.stack || 0) * 13);
  };
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const up = vals[vals.length - 1] >= vals[0];
  const color = up ? T.green : T.red;
  // zeroSplit (returns): the line is green above 0 and red below it
  const zeroY = zeroSplit && min < 0 && max > 0 ? y(0) : null;
  const stroke = zeroY !== null ? `url(#zs${gradId})` : zeroSplit ? (min >= 0 ? T.green : T.red) : color;
  const colorAt = v => (zeroSplit ? (v >= 0 ? T.green : T.red) : color);
  // Intraday: which stretch (day + pre-market / regular / after hours) each point is in.
  // While scrubbing, the stretch under the finger stays bright and the rest dims.
  const sess = points.map(extSession);
  const hasExt = sess.some(Boolean);
  const block = [];
  points.forEach((p, i) => {
    const same = i > 0 && !p.prev && !points[i - 1].prev && p.date === points[i - 1].date && sess[i] === sess[i - 1];
    block.push(i === 0 ? 0 : same ? block[i - 1] : block[i - 1] + 1);
  });
  const runs = [];
  if (hasExt && hover !== null) {
    for (let i = 1; i < points.length; i++) {
      const on = block[i] === block[hover];
      const seg = `L${x(i).toFixed(1)},${y(points[i].value).toFixed(1)}`;
      if (runs.length && runs[runs.length - 1].on === on) runs[runs.length - 1].d += seg;
      else runs.push({ on, d: `M${x(i - 1).toFixed(1)},${y(points[i - 1].value).toFixed(1)}${seg}` });
    }
  }

  // Screen ↔ chart coordinates (the SVG keeps its aspect ratio, centered)
  const toChartX = clientX => {
    const r = ref.current.getBoundingClientRect();
    const scale = Math.min(r.width / W, r.height / H);
    return (clientX - r.left - (r.width - W * scale) / 2) / scale;
  };
  const indexAt = clientX => {
    const i = Math.round(((toChartX(clientX) - PAD) / (W - PAD * 2)) * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  };
  const pick = clientX => setHover(indexAt(clientX));
  const updateRange = () => {
    const [a, b] = [...fingers.current.values()].slice(0, 2).map(indexAt).sort((m, n) => m - n);
    if (a !== b) setRange([a, b]);
  };
  const endGesture = () => {
    if (gesture.current?.timer) clearTimeout(gesture.current.timer);
    gesture.current = null;
  };
  const startScrub = (el, pointerId, clientX) => {
    if (!gesture.current) return;
    clearTimeout(gesture.current.timer);
    gesture.current.mode = 'scrub';
    try { el.setPointerCapture(pointerId); } catch { /* not supported */ }
    pick(clientX);
  };
  const onDown = e => {
    fingers.current.set(e.pointerId, e.clientX);
    if (fingers.current.size >= 2) {
      endGesture();
      pinching.current = true;
      downAt.current = null; // a pinch is never a tap
      setHover(null);
      updateRange();
      return;
    }
    downAt.current = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'mouse') { pick(e.clientX); return; }
    const el = e.currentTarget, id = e.pointerId, cx = e.clientX;
    gesture.current = { mode: 'pending', x0: e.clientX, y0: e.clientY, timer: setTimeout(() => startScrub(el, id, cx), 200) };
  };
  const onMove = e => {
    if (fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, e.clientX);
    if (fingers.current.size >= 2) { updateRange(); return; }
    if (pinching.current) return;
    const g = gesture.current;
    if (!g) { if (e.pointerType === 'mouse') pick(e.clientX); return; }
    if (g.mode === 'pending') {
      const dx = Math.abs(e.clientX - g.x0), dy = Math.abs(e.clientY - g.y0);
      if (dx > 5 && dx >= dy * 0.8) startScrub(e.currentTarget, e.pointerId, e.clientX); // a little diagonal is fine
      else if (dy > 6) { endGesture(); downAt.current = null; } // vertical: the page scrolls / pulls
      return;
    }
    if (g.mode === 'scrub') pick(e.clientX);
  };
  const onUp = e => {
    endGesture();
    fingers.current.delete(e.pointerId);
    if (pinching.current) {
      // Lifting either finger ends the selection (like Robinhood)
      if (fingers.current.size < 2) setRange(null);
      if (fingers.current.size === 0) { pinching.current = false; setHover(null); }
      return;
    }
    const d = downAt.current;
    downAt.current = null;
    if (onTradeTap && d && Math.abs(e.clientX - d.x) < 8 && Math.abs(e.clientY - d.y) < 8) {
      const cx = toChartX(e.clientX);
      // Height matters too, so stacked events on one day can each be picked
      const r = ref.current.getBoundingClientRect();
      const scale = Math.min(r.width / W, r.height / H);
      const cy = (e.clientY - r.top - (r.height - H * scale) / 2) / scale;
      const dotY = t => (t.type === 'event' ? eventY(t) : y(t.price));
      const near = tradeDots
        .map(t => ({ t, dx: Math.abs(x(t.i) - cx), dist: Math.hypot(x(t.i) - cx, (dotY(t) - cy) * 0.6) }))
        .filter(o => o.dx <= 14)
        .sort((a, b) => a.dist - b.dist)[0];
      onTradeTap(near ? near.t.id : null);
    }
    if (e.pointerType !== 'mouse') setHover(null);
  };

  const hp = hover !== null ? points[hover] : null;

  // Year marks along the bottom for charts spanning 2+ years (at most ~6 labels)
  const yearTicks = [];
  const firstYear = Number(points[0].date.slice(0, 4)), lastYear = Number(points[points.length - 1].date.slice(0, 4));
  if (lastYear - firstYear >= 2) {
    const step = Math.ceil((lastYear - firstYear) / 6);
    for (let i = 1; i < points.length; i++) {
      const yr = Number(points[i].date.slice(0, 4));
      if (yr !== Number(points[i - 1].date.slice(0, 4)) && (yr - firstYear) % step === 0) yearTicks.push({ year: yr, i });
    }
  }
  return (
    <div ref={wrap} style={{ position: 'relative', ...noSelect }}>
      {!onScrub && <div style={{ height: 34, fontSize: 12, color: T.muted }}>
        {hp ? (
          <>
            <div style={{ color: T.text, fontSize: 15, fontWeight: 700 }}>{money(hp.value, hide)}</div>
            <div>{hp.label || formatDateYear(hp.date)}</div>
          </>
        ) : (
          <div style={{ paddingTop: 8 }}>Touch the chart to see values</div>
        )}
      </div>}
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        // pan-y: vertical swipes stay with the page (scroll, pull to refresh);
        // sideways drags and two fingers are handled here
        style={{ width: '100%', height: H, display: 'block', touchAction: 'pan-y' }}
        onPointerMove={onMove}
        onPointerDown={onDown}
        onPointerLeave={() => { if (!fingers.current.size) setHover(null); }}
        onPointerUp={onUp}
        onPointerCancel={e => { endGesture(); fingers.current.delete(e.pointerId); pinching.current = fingers.current.size > 0 && pinching.current; setRange(null); setHover(null); }}
        role="img"
        aria-label={`Portfolio value from ${money(vals[0], hide)} to ${money(vals[vals.length - 1], hide)}`}
      >
        {refs.filter(r => r.value > 0).map(r => {
          if (!near(r.value)) {
            // Off the chart: a label at the edge, pointing where it is (stacked when several)
            const above = r.value > max;
            const n = above ? edgeCount.top++ : edgeCount.bottom++;
            const yy = above ? 9 + n * 11 : H - 3 - n * 11;
            return (
              <text key={r.label} x={W - 2} y={yy} textAnchor="end" fontSize="9" fill={r.color} opacity={0.9}>
                {above ? '↑' : '↓'} {r.label} {hide ? '' : money(r.value)}
              </text>
            );
          }
          return (
            <g key={r.label}>
              <line x1={0} x2={W} y1={y(r.value)} y2={y(r.value)} stroke={r.color} strokeWidth={1} strokeDasharray="4 3" opacity={0.8} />
              <text x={W - 2} y={y(r.value) + (y(r.value) < 14 ? 10 : -3)} textAnchor="end" fontSize="9" fill={r.color}>
                {r.label} {hide ? '' : money(r.value)}
              </text>
            </g>
          );
        })}
        {markers.map(m => {
          const i = points.findIndex(p => p.date >= m.date);
          if (i < 0) return null;
          return (
            <g key={m.label + m.date}>
              <line x1={x(i)} x2={x(i)} y1={0} y2={H} stroke={T.khaki} strokeWidth={1} opacity={0.7} />
              <text x={x(i) + (x(i) > W - 40 ? -3 : 3)} y={10} textAnchor={x(i) > W - 40 ? 'end' : 'start'} fontSize="9" fill={T.khaki}>{m.label}</text>
            </g>
          );
        })}
        {yearTicks.map(t => (
          <g key={t.year}>
            <line x1={x(t.i)} x2={x(t.i)} y1={H - 12} y2={H} stroke={T.muted} strokeWidth={0.5} opacity={0.5} />
            <text x={x(t.i) + 2} y={H - 3} fontSize="8" fill={T.muted}>{t.year}</text>
          </g>
        ))}
        {zeroY !== null && (
          <defs>
            <linearGradient id={`zs${gradId}`} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={0} y2={H}>
              <stop offset={zeroY / H} stopColor={T.green} />
              <stop offset={zeroY / H} stopColor={T.red} />
            </linearGradient>
          </defs>
        )}
        {runs.length
          ? runs.map((r, k) => <path key={k} d={r.d} fill="none" stroke={stroke} strokeWidth={2} opacity={r.on ? 1 : 0.3} strokeLinejoin="round" strokeLinecap="round" />)
          : <path d={line} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
        {tradeDots.map(t => {
          const buy = t.type === 'buy';
          const sel = selectedTrade === t.id;
          const cx = x(t.i), cy = y(t.price);
          if (t.type === 'event') {
            // An event: a faint line through the day and a lettered dot above the price
            const ey = eventY(t);
            return (
              <g key={t.id} style={{ pointerEvents: 'none' }}>
                <line x1={cx} x2={cx} y1={ey} y2={H} stroke={t.color} strokeWidth={0.8} strokeDasharray="2 3" opacity={0.5} />
                {sel && <circle cx={cx} cy={ey} r={8.5} fill="none" stroke={T.text} strokeWidth={1.5} />}
                <circle cx={cx} cy={ey} r={5.5} fill={t.color} stroke={T.card} strokeWidth={1.2} />
                <text x={cx} y={ey + 2.5} textAnchor="middle" fontSize="7" fontWeight="800" fill="#000">{t.letter}</text>
              </g>
            );
          }
          if (t.type === 'note') {
            // Your own mark: a thin line through the day and a ★ on the price
            return (
              <g key={t.id} style={{ pointerEvents: 'none' }}>
                <line x1={cx} x2={cx} y1={14} y2={H} stroke={NOTE_COLOR} strokeWidth={1} strokeDasharray="2 3" opacity={0.6} />
                {sel && <circle cx={cx} cy={cy} r={9} fill="none" stroke={T.text} strokeWidth={1.5} />}
                <circle cx={cx} cy={cy} r={6} fill={NOTE_COLOR} stroke={T.card} strokeWidth={1.5} />
                <text x={cx} y={cy + 2.7} textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#000">★</text>
              </g>
            );
          }
          // B buy (green), S sell (orange), D dividend reinvested (purple)
          const mark = t.reinvest ? { fill: DIV_COLOR, letter: 'D' } : buy ? { fill: '#30D158', letter: 'B' } : { fill: '#FF9F0A', letter: 'S' };
          return (
            <g key={t.id} style={{ pointerEvents: 'none' }}>
              {sel && <circle cx={cx} cy={cy} r={9} fill="none" stroke={T.text} strokeWidth={1.5} />}
              <circle cx={cx} cy={cy} r={6} fill={mark.fill} stroke={T.card} strokeWidth={1.5} />
              <text x={cx} y={cy + 2.6} textAnchor="middle" fontSize="7" fontWeight="800" fill="#000">{mark.letter}</text>
            </g>
          );
        })}
        {range && (() => {
          // Two-finger period: shaded span, a line and date pill at each end
          const [a, b] = range;
          const pa = points[a], pb = points[b];
          const up2 = pb.value >= pa.value;
          const c2 = up2 ? T.green : T.red;
          const la = pa.label || formatDateYear(pa.date), lb = pb.label || formatDateYear(pb.date);
          const wa = la.length * 5.2 + 10, wb = lb.length * 5.2 + 10;
          const xa = Math.max(0, Math.min(x(a) - wa, W - wa - wb));
          const xb = Math.min(W - wb, Math.max(x(b), xa + wa + 2));
          return (
            <>
              <rect x={x(a)} y={14} width={x(b) - x(a)} height={H - 14} fill={c2} opacity={0.12} />
              {[a, b].map(i => (
                <g key={i}>
                  <line x1={x(i)} x2={x(i)} y1={14} y2={H} stroke={T.muted} strokeWidth={1} strokeDasharray="3 3" />
                  <circle cx={x(i)} cy={y(points[i].value)} r={4.5} fill={c2} stroke={T.card} strokeWidth={2} />
                </g>
              ))}
              <rect x={xa} y={0} width={wa} height={13} rx={6.5} fill={T.subtle} />
              <text x={xa + wa / 2} y={9.5} textAnchor="middle" fontSize="9" fontWeight="700" fill={T.text}>{la}</text>
              <rect x={xb} y={0} width={wb} height={13} rx={6.5} fill={T.subtle} />
              <text x={xb + wb / 2} y={9.5} textAnchor="middle" fontSize="9" fontWeight="700" fill={T.text}>{lb}</text>
            </>
          );
        })()}
        {hover !== null && !range && (() => {
          // Date pill at the top of the crosshair, flipped to stay inside the chart
          const sx = sess[hover];
          const label = `${hp.label || formatDateYear(hp.date)}${sx === 'pre' ? ' · Pre-market' : sx === 'post' ? ' · After hours' : sx === 'overnight' ? ' · Overnight' : ''}`;
          const w = label.length * 5.2 + 10;
          const px = Math.min(Math.max(x(hover) - w / 2, 0), W - w);
          return (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={14} y2={H} stroke={T.muted} strokeWidth={1} strokeDasharray="3 3" />
              <circle cx={x(hover)} cy={y(hp.value)} r={4.5} fill={colorAt(hp.value)} stroke={T.card} strokeWidth={2} />
              <rect x={px} y={0} width={w} height={13} rx={6.5} fill={T.subtle} />
              <text x={px + w / 2} y={9.5} textAnchor="middle" fontSize="9" fontWeight="700" fill={T.text}>{label}</text>
            </>
          );
        })()}
      </svg>
    </div>
  );
}

// ── Day sparkline (like Robinhood's watchlist) ───────────────────────────────

// Where sparklines get today's prices (InvestingTab provides hook.priceHistory)
export const SparkContext = createContext(null);

// Today's moves for one stock, pre-market and after hours included: green if it's
// up from yesterday's close (the dotted line), red if down. Loads once it's on screen.
export function Sparkline({ symbol, width = 64, height = 30 }) {
  const priceHistory = useContext(SparkContext);
  const box = useRef(null);
  const [seen, setSeen] = useState(false);
  const [pts, setPts] = useState(null);
  useEffect(() => {
    const el = box.current;
    if (!el || seen) return undefined;
    if (!('IntersectionObserver' in window)) { setSeen(true); return undefined; }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) setSeen(true); }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  useEffect(() => {
    if (!seen || !priceHistory || !symbol) return undefined;
    let live = true;
    priceHistory(symbol, 'i1d').then(p => live && setPts(p)).catch(() => live && setPts([]));
    return () => { live = false; };
  }, [seen, symbol, priceHistory]);

  const line = (pts || []).filter(p => !p.prev);
  const base = pts?.[0]?.prev ? pts[0].value : line[0]?.value;
  let body = null;
  if (line.length >= 2 && base) {
    const vals = [...line.map(p => p.value), base];
    const lo = Math.min(...vals), hi = Math.max(...vals), sp = hi - lo || hi * 0.01 || 1;
    const P = 2;
    const x = i => P + (i / (line.length - 1)) * (width - P * 2);
    const y = v => P + (1 - (v - lo) / sp) * (height - P * 2);
    const d = line.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
    const c = line[line.length - 1].value >= base ? T.green : T.red;
    body = (
      <>
        <line x1={0} x2={width} y1={y(base)} y2={y(base)} stroke={T.muted} strokeWidth={1} strokeDasharray="1.5 2.5" opacity={0.7} />
        <path d={d} fill="none" stroke={c} strokeWidth={1.3} strokeLinejoin="round" strokeLinecap="round" />
      </>
    );
  }
  return (
    <svg ref={box} width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ flexShrink: 0, display: 'block' }} aria-hidden="true">
      {body}
    </svg>
  );
}

// ── Allocation donut + optional targets ─────────────────────────────────────

// Colors follow the holding (first-purchase order), so they don't shuffle as values move
export function allocationSlices(portfolio, assets) {
  const byFirst = [...portfolio.holdings].sort((a, b) => (a.firstDate || '').localeCompare(b.firstDate || ''));
  const colorOf = Object.fromEntries(byFirst.map((h, i) => [h.symbol, SERIES[i] || OTHER_COLOR]));
  // Share of what you hold (money market funds like FDRXX are holdings too)
  const total = portfolio.holdings.reduce((a, h) => a + Math.max(0, h.value || 0), 0) || 1;

  const slices = portfolio.holdings.map(h => ({
    key: h.symbol, label: h.symbol, value: h.value || 0, color: colorOf[h.symbol],
    target: assets[h.symbol]?.targetPct ?? null,
  }));
  // More holdings than colors: the smallest fold into "Other"
  const named = slices.filter(s => s.color !== OTHER_COLOR);
  const other = slices.filter(s => s.color === OTHER_COLOR);
  const out = [...named];
  if (other.length) out.push({ key: 'other', label: `Other (${other.length})`, value: other.reduce((a, s) => a + s.value, 0), color: OTHER_COLOR, target: null });
  return out.map(s => ({ ...s, pct: s.value / total }));
}

export function AllocationDonut({ slices }) {
  const R = 46, SW = 14, C = 60, CIRC = 2 * Math.PI * R;
  const [hover, setHover] = useState(null);
  const gap = slices.length > 1 ? 2 : 0; // 2px surface gap between segments
  let offset = 0;
  const hs = hover !== null ? slices[hover] : null;

  return (
    <svg width={132} height={132} viewBox="0 0 120 120" role="img" aria-label="Allocation">
      <g transform={`rotate(-90 ${C} ${C})`}>
        {slices.map((s, i) => {
          const len = Math.max(0, s.pct * CIRC - gap);
          const el = (
            <circle
              key={s.key}
              cx={C} cy={C} r={R} fill="none"
              stroke={s.color} strokeWidth={hover === i ? SW + 3 : SW}
              strokeDasharray={`${len} ${CIRC - len}`}
              strokeDashoffset={-offset}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
              style={{ cursor: 'pointer', transition: 'stroke-width 0.15s' }}
            />
          );
          offset += s.pct * CIRC;
          return el;
        })}
      </g>
      <text x={C} y={hs ? C - 6 : C} textAnchor="middle" dominantBaseline="central" fill={T.text} fontSize="13" fontWeight="700">
        {hs ? hs.label : `${slices.length}`}
      </text>
      <text x={C} y={hs ? C + 10 : C + 14} textAnchor="middle" dominantBaseline="central" fill={T.muted} fontSize="10">
        {hs ? `${(hs.pct * 100).toFixed(1)}%` : slices.length === 1 ? 'asset' : 'assets'}
      </text>
    </svg>
  );
}

export function AllocationLegend({ slices, onEditTarget }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {slices.map(s => {
        const drift = s.target !== null && s.target !== undefined ? s.pct * 100 - s.target : null;
        return (
          <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flexShrink: 0 }} />
            <span style={{ color: T.text, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
            <span style={{ color: T.text, fontVariantNumeric: 'tabular-nums' }}>{(s.pct * 100).toFixed(1)}%</span>
            {s.key !== 'other' && (
              <button
                onClick={() => onEditTarget(s.key)}
                style={{
                  minWidth: 74, textAlign: 'right', fontSize: 11,
                  color: drift === null ? T.muted : Math.abs(drift) < 2 ? T.muted : drift > 0 ? '#FF9F0A' : T.khaki,
                }}
              >
                {drift === null ? 'set target' : `${s.target}% · ${drift > 0 ? '+' : ''}${drift.toFixed(1)}`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Monthly: deposited vs invested (two thin bars per month) ────────────────

export function MonthlyFlows({ months, hide }) {
  const rows = months.slice(0, 12);
  if (!rows.length) return <div style={{ fontSize: 13, color: T.muted }}>No activity yet.</div>;
  const max = Math.max(1, ...rows.flatMap(m => [Math.abs(m.deposited), Math.abs(m.invested)]));
  const bar = (v, color) => (
    <div style={{ height: 6, borderRadius: 3, background: color, width: `${Math.max(2, (Math.abs(v) / max) * 100)}%`, opacity: v < 0 ? 0.45 : 1 }} />
  );
  const label = m => new Date(m + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 14, fontSize: 11, color: T.muted }}>
        <span><span style={{ display: 'inline-block', width: 10, height: 6, borderRadius: 3, background: SERIES[0], marginRight: 5 }} />Deposited</span>
        <span><span style={{ display: 'inline-block', width: 10, height: 6, borderRadius: 3, background: SERIES[1], marginRight: 5 }} />Invested</span>
      </div>
      {rows.map(m => {
        const rate = m.deposited > 0 ? m.invested / m.deposited : null;
        return (
          <div key={m.month} style={{ display: 'grid', gridTemplateColumns: '52px 1fr auto', gap: 10, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: T.muted }}>{label(m.month)}</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {bar(m.deposited, SERIES[0])}
              {bar(m.invested, SERIES[1])}
            </div>
            <div style={{ textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
              <div style={{ color: T.text }}>{money(m.deposited, hide)}</div>
              <div style={{ color: T.muted }}>
                {money(m.invested, hide)}{rate !== null && !hide ? ` · ${Math.round(rate * 100)}%` : ''}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Best / worst holdings by unrealized return ──────────────────────────────

// Held positions are ranked by their gain so far, fully sold ones by the gain
// they locked in (what you sold for vs. what you paid), tagged "sold".
export function Performers({ holdings, sold = [], hide, onOpen }) {
  const ranked = [
    ...holdings.filter(h => h.unrealizedPct !== null).map(h => ({ symbol: h.symbol, pct: h.unrealizedPct, gain: h.unrealized })),
    ...sold.filter(s => s.realizedPct !== null).map(s => ({ symbol: s.symbol, pct: s.realizedPct, gain: s.realized, sold: true })),
  ].sort((a, b) => b.pct - a.pct);
  if (ranked.length < 2) return <div style={{ fontSize: 13, color: T.muted }}>Needs at least two priced holdings.</div>;
  const best = ranked.slice(0, Math.min(3, Math.ceil(ranked.length / 2)));
  const worst = ranked.slice(-Math.min(3, Math.floor(ranked.length / 2))).reverse();
  const row = h => (
    <button key={h.symbol} onClick={() => onOpen(h.symbol)} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', width: '100%' }}>
      <span style={{ fontSize: 14, color: T.text, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
        {h.symbol}
        {h.sold && <span style={{ fontSize: 10, fontWeight: 600, color: T.muted, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 6, padding: '1px 5px' }}>sold</span>}
      </span>
      <span style={{ fontSize: 13, color: gainColor(h.gain) }}>
        {pct(h.pct)} {!hide && <span style={{ color: T.muted }}>· {money(h.gain)}</span>}
      </span>
    </button>
  );
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 10 }}>
      <div>
        <div style={{ fontSize: 11, color: T.green, marginBottom: 2 }}>▲ Top</div>
        {best.map(row)}
      </div>
      <div>
        <div style={{ fontSize: 11, color: T.red, marginBottom: 2 }}>▼ Bottom</div>
        {worst.map(row)}
      </div>
    </div>
  );
}
