import { toDateStr, addDays } from './dateUtils';
import { priceDate as currentSession, easternDate, earlyClose, isMarketDay } from './marketCalendar';

// Transactions (users/{uid}/invTransactions):
//   deposit / withdraw: { type, date, amount, note? }      — salary in, cash out
// Every transaction may carry account: an invAccounts id ('' / missing = no account).
// Paying for a buy from a fund (e.g. FDRXX) is saved as two linked transactions
// sharing linkId: a sell of the fund, then the buy — so the math stays plain.
// There's no "free cash" in the app anymore: money sits in funds (FDRXX, VMFXX…).
// Adding money is a fromCash:false buy of a fund (deposit:true), withdrawing a
// toCash:false sell of one; old deposit/withdraw/interest rows still count.
//   buy / sell:         { type, date, symbol, quantity, price, fee?, fromCash?, toCash?, deposit?, account?, linkId? }
//                       fromCash: false on a buy = shares already owned before using the app
//                       toCash: false on a sell = the money left the account (withdrawn)
//                       (or moved in from elsewhere): cash isn't touched and the cost counts
//                       as money brought in, like a deposit of shares
//   dividend:           { type, date, symbol, amount }       — paid into cash
//   interest:           { type, date, amount }               — earned on cash itself (e.g. Vanguard's
//                                                              VMFXX settlement fund, which stays at $1/share)
// Deposits/withdrawals (and already-owned buys) are external money, so they never count as return.
// Buys/sells/dividends/interest move money between cash and holdings and do count.

export const CASH_ID = 'cash'; // old invAssets doc for a cash target %, ignored
export const BENCHMARK = 'SPY'; // S&P 500 ETF; its price is saved with each daily snapshot

// Pre-market / after-hours price saved on an invAssets doc (extPrice, extTime),
// compared with the last regular-session price. Which session it is comes from
// the trade's own time (pre-market 4:00–9:30, after hours from the close to 8 PM ET),
// and it only shows while nothing newer has happened: a pre-market price is gone
// once that day's session opens, an after-hours one once the next session opens.
// So this morning's pre-market price never shows as "Pre-market" after the close.
// Null during the regular session and when older than 4 days.
// Since Dec 6, 2026 US stocks also trade overnight (Nasdaq and NYSE Arca, 9 PM–4 AM ET,
// Sunday night through Friday morning). Sessions by ET time: overnight 8 PM–4 AM,
// pre-market 4:00–9:30, regular, after hours from the close to 8 PM.
// t: { date, minutes } from easternDate
export function sessionOf(t) {
  const close = earlyClose(t.date) ? 13 * 60 : 16 * 60;
  if (t.minutes >= 20 * 60 || t.minutes < 4 * 60) return 'overnight';
  if (t.minutes < 9 * 60 + 30) return 'pre';
  return t.minutes >= close ? 'post' : null;
}
export const SESSION_LABEL = { pre: 'Pre-market', post: 'After hours', overnight: 'Overnight' };

export function extendedPrice(a, now = new Date()) {
  if (!a?.extPrice || !a.price || !a.extTime) return null;
  const at = new Date(a.extTime);
  if (now - at > 4 * 864e5 || at > now) return null;
  const OPEN = 9 * 60 + 30;
  const t = easternDate(at);
  const session = sessionOf(t);
  if (!session) return null;
  const n = easternDate(now);
  // Pre-market: same day, before the open. After hours: no session has opened since that day.
  // Pre-market stays current past 9:30 until today's first regular price has come in,
  // so the move carries straight on into "today" instead of dropping to 0 for a moment
  // After hours / overnight: until the next regular session opens (the last session
  // then is the same as when the trade happened)
  const current = session === 'pre'
    ? n.date === t.date && (n.minutes < OPEN || (!!a.priceDate && a.priceDate < n.date))
    : currentSession(now) === currentSession(at);
  if (!current) return null;
  return {
    price: a.extPrice,
    session,
    label: SESSION_LABEL[session],
    change: a.extPrice - a.price,
    pct: (a.extPrice - a.price) / a.price,
    time: a.extTime,
  };
}

// This morning's pre-market move (vs yesterday's close), still known after the
// open from the last pre-market price; null when there was none today
export function premarketMove(a, now = new Date()) {
  const price = a?.prePrice ?? a?.extPrice, time = a?.preTime ?? a?.extTime;
  if (!price || !time || !a.price) return null;
  const OPEN = 9 * 60 + 30;
  const t = easternDate(new Date(time)), n = easternDate(now);
  if (t.date !== n.date || sessionOf(t) !== 'pre') return null; // not an overnight trade
  const base = n.minutes < OPEN ? a.price : movedToday(a) ? a.prevClose : a.price;
  return base ? (price - base) / base : null;
}

// Share splits after a date, from the stock's calendar events ("Stock split 3-for-1",
// see functions/investing.js fetchAutoEvents): what to divide an older price by so it
// compares with today's. 1 when there were none.
export function splitFactorSince(a, date) {
  let f = 1;
  for (const e of a?.autoEvents || []) {
    const m = /Stock split ([\d.]+)-for-([\d.]+)/i.exec(e.label || '');
    if (m && e.date > date && Number(m[1]) > 0 && Number(m[2]) > 0) f *= Number(m[1]) / Number(m[2]);
  }
  return f;
}

// The price when a stock was added to a watch list, adjusted for splits since then
export function listAddedPrice(a, listId) {
  const p0 = a?.listAddedPrice?.[listId];
  if (!p0) return null;
  return p0 / splitFactorSince(a, a.listAdded?.[listId] || '0000');
}

export function sortTx(txs) {
  return [...txs].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''));
}

export const acctOf = t => t.account || '';

// Money in/out rows from before money lived in funds (old deposits, withdrawals,
// interest and the "Cleared leftover cash" adjustment). They stay in the data so
// the math balances — removing them would bring the old cash back — but the app
// never shows them. A dividend's linked "paid out" row is not one of them.
export const isLegacyCash = t => (t.type === 'deposit' || t.type === 'withdraw' || t.type === 'interest') && !t.linkId;

// Replays every transaction in date order. Average-cost method: a sell removes
// cost at the current average, so the average itself doesn't change on sells.
// byAccount: positions are per account + symbol (the same stock in two accounts
// is two positions, each with its own average cost); otherwise per symbol.
// Cash is always tracked per account too (cashBy, minCashBy).
export function replay(txs, { byAccount = false } = {}) {
  let cash = 0, netDeposits = 0, minCash = 0, interest = 0;
  const cashBy = {}, minCashBy = {};
  const h = {};
  const hold = sym => {
    const k = byAccount ? `${curAcct}|${sym}` : sym;
    return (h[k] = h[k] || { key: k, symbol: sym, account: byAccount ? curAcct : null, qty: 0, cost: 0, realized: 0, soldBasis: 0, dividends: 0, firstDate: null, lot: null, lastExit: null,
      today: { boughtQty: 0, boughtCost: 0, soldQty: 0, soldProceeds: 0 } });
  };
  let curAcct = '';
  const addCash = n => { cash += n; cashBy[curAcct] = (cashBy[curAcct] || 0) + n; };
  // lot: the current position since it last opened from zero (cost basis in, sells out).
  // lastExit: that lot's summary once it's fully sold — for the "Sold" list.
  const problems = [];
  // Trades in the current session: today's change counts shares bought today from
  // their price, not from yesterday's close (see priced)
  const session = currentSession();

  for (const t of sortTx(txs)) {
    curAcct = acctOf(t);
    if (t.type === 'deposit')  { addCash(t.amount); netDeposits += t.amount; }
    if (t.type === 'withdraw') { addCash(-t.amount); netDeposits -= t.amount; }
    if (t.type === 'dividend') { addCash(t.amount); hold(t.symbol).dividends += t.amount; }
    if (t.type === 'interest') { addCash(t.amount); interest += t.amount; }
    if (t.type === 'buy') {
      const x = hold(t.symbol);
      const total = t.quantity * t.price + (t.fee || 0);
      if (t.fromCash === false) netDeposits += total;
      else addCash(-total);
      if (x.qty < 1e-9) x.lot = { start: t.date, cost: 0, sold: 0, proceeds: 0, realized: 0 };
      x.lot.cost += total;
      if (t.date >= session) { x.today.boughtQty += t.quantity; x.today.boughtCost += total; }
      x.qty += t.quantity;
      x.cost += total;
      x.firstDate = x.firstDate || t.date;
    }
    if (t.type === 'sell') {
      const x = hold(t.symbol);
      if (t.quantity > x.qty + 1e-9) problems.push({ tx: t, msg: `Sells more ${t.symbol} than held${byAccount && curAcct ? ' in that account' : ''} on ${t.date}` });
      const avg = x.qty > 0 ? x.cost / x.qty : 0;
      const sold = Math.min(t.quantity, x.qty);
      const proceeds = t.quantity * t.price - (t.fee || 0);
      if (t.toCash === false) netDeposits -= proceeds;
      else addCash(proceeds);
      if (t.date >= session) { x.today.soldQty += sold; x.today.soldProceeds += proceeds; }
      x.realized += sold * (t.price - avg) - (t.fee || 0);
      x.soldBasis += avg * sold;
      if (x.lot) {
        x.lot.sold += sold;
        x.lot.proceeds += sold * t.price - (t.fee || 0);
        x.lot.realized += sold * (t.price - avg) - (t.fee || 0);
      }
      x.cost -= avg * sold;
      x.qty -= sold;
      if (x.qty < 1e-9) {
        x.qty = 0; x.cost = 0;
        if (x.lot && x.lot.sold > 0) {
          x.lastExit = {
            date: t.date,          // when the last shares went
            bought: x.lot.start,
            qty: x.lot.sold,
            avgSell: x.lot.proceeds / x.lot.sold, // net of fees, per share
            proceeds: x.lot.proceeds,
            cost: x.lot.cost,
            realized: x.lot.realized,
          };
        }
        x.lot = null;
      }
    }
    minCash = Math.min(minCash, cash);
    minCashBy[curAcct] = Math.min(minCashBy[curAcct] ?? 0, cashBy[curAcct] || 0);
  }
  return { cash, cashBy, netDeposits, minCash, minCashBy, interest, holdings: h, problems };
}

// Current-price fields for one replayed holding or position
// A price from before the current trading day (a mutual fund whose NAV only posts
// in the evening) hasn't moved today yet: its day change counts as zero, not as
// the previous day's move.
export const movedToday = a => !a.priceDate || a.priceDate >= currentSession();

// The price right now: the pre-market / after-hours trade while that session is
// live, else the regular price. Values, gains and totals use it; price / dayPct stay
// the regular session's (the extended move is shown on its own as ext).
export const currentPrice = a => extendedPrice(a)?.price ?? a?.price ?? null;

function priced(x, assets) {
  const a = assets[x.symbol] || {};
  const price = a.price ?? null;
  const prevClose = movedToday(a) ? a.prevClose ?? null : price;
  const ext = extendedPrice(a);
  const now = ext ? ext.price : price;
  const value = now !== null ? x.qty * now : null;
  const unrealized = value !== null ? value - x.cost : null;
  // Today's change (regular session): what's held now at today's price, minus what was
  // held at the last close, minus what today's buys cost, plus what today's sells
  // brought in. Shares bought at 11:30 gain only from their price, not from the open.
  const td = x.today || { boughtQty: 0, boughtCost: 0, soldQty: 0, soldProceeds: 0 };
  const qtyPrev = Math.max(0, x.qty - td.boughtQty + td.soldQty);
  const dayBase = qtyPrev * (prevClose || 0) + td.boughtCost;
  const dayChange = price !== null && prevClose ? x.qty * price - qtyPrev * prevClose - td.boughtCost + td.soldProceeds : null;
  return {
    ...x,
    name: a.name || null,
    source: a.source || 'manual',
    price, prevClose, priceUpdatedAt: a.priceUpdatedAt || null, priceDate: a.priceDate || null,
    avgCost: x.qty > 0 ? x.cost / x.qty : null,
    value, unrealized,
    unrealizedPct: unrealized !== null && x.cost > 0 ? unrealized / x.cost : null,
    dayPct: price && prevClose ? (price - prevClose) / prevClose : null, // the stock's own move
    dayChange, // your money's move today
    dayChangePct: dayChange !== null && dayBase > 0 ? dayChange / dayBase : null,
    qtyPrev,
    ext,
  };
}

// What "today's change" means right now. Before the open on a trading day (and on
// weekends/holidays) the latest change is from the last session, so it's labeled
// with that day ("Fri"), not "today"; pre: the pre-market is the live move.
export function dayContext(now = new Date()) {
  const et = easternDate(now);
  const session = currentSession(now);
  const word = session === et.date ? 'today'
    : new Date(session + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' });
  // Pre-market from 4:00 (before that it's still the overnight session after the last close)
  const pre = isMarketDay(et.date) && et.minutes >= 4 * 60 && et.minutes < 9 * 60 + 30;
  return { word, pre };
}

// Open positions grouped by account, in your account order; '' (no account) last.
// Each: { id, name, positions, sold, cash, value, dayChange } where value = positions + cash
// (cash only exists from older entries now) and sold = positions fully sold in that account.
export function accountGroups(txs, assets, accounts = []) {
  const r = replay(txs, { byAccount: true });
  const positions = Object.values(r.holdings).filter(x => x.qty > 0).map(x => priced(x, assets));
  const closed = Object.values(r.holdings).filter(x => x.qty === 0 && x.lastExit).map(x => priced(x, assets));
  const ids = new Set([...positions.map(p => p.account), ...closed.map(p => p.account), ...Object.keys(r.cashBy).filter(k => Math.abs(r.cashBy[k]) > 0.005)]);
  const order = [...accounts.map(a => a.id), ''];
  return [...ids]
    .sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999))
    .map(id => {
      const ps = positions.filter(p => p.account === id).sort((a, b) => (b.value || 0) - (a.value || 0));
      const cash = r.cashBy[id] || 0;
      return {
        id, name: id ? accounts.find(a => a.id === id)?.name || 'Deleted account' : 'No account',
        positions: ps, cash,
        sold: soldPositions(closed.filter(p => p.account === id), assets),
        // Gains for the whole account: every position it ever held, open or sold
        realized: Object.values(r.holdings).filter(x => x.account === id).reduce((t, x) => t + x.realized, 0),
        soldBasis: Object.values(r.holdings).filter(x => x.account === id).reduce((t, x) => t + x.soldBasis, 0),
        dividends: Object.values(r.holdings).filter(x => x.account === id).reduce((t, x) => t + x.dividends, 0),
        value: cash + ps.reduce((t, p) => t + (p.value || 0), 0),
        // Open positions plus ones sold out today (their sale is part of today's move)
        dayChange: [...ps, ...closed.filter(p => p.account === id)].reduce((t, p) => t + (p.dayChange || 0), 0),
        // Pre-market / after-hours move of what's held (stocks and ETFs; funds don't trade then)
        ext: (() => {
          const withExt = ps.filter(p => p.ext);
          if (!withExt.length) return null;
          const change = withExt.reduce((t, p) => t + p.qty * p.ext.change, 0);
          const base = withExt.reduce((t, p) => t + p.qty * p.price, 0);
          return { label: withExt[0].ext.label, session: withExt[0].ext.session, change, pct: base ? change / base : null };
        })(),
      };
    });
}

// Shares of each symbol held in one account right now (for "sell all" and fund pickers)
export function accountHoldings(txs, account) {
  const r = replay(txs, { byAccount: true });
  return Object.values(r.holdings).filter(x => x.account === (account || '') && x.qty > 1e-9);
}

// Full picture with current prices. assets: { [symbol]: { price, prevClose, name, ... } }
export function computePortfolio(txs, assets) {
  const { cash, netDeposits, interest, holdings } = replay(txs);
  let holdingsValue = 0, dayChange = 0, realized = 0, dividends = 0;
  let extChange = 0, extLabel = null;

  const rows = Object.values(holdings).map(x => {
    const row = priced(x, assets);
    realized += x.realized;
    dividends += x.dividends;
    dayChange += row.dayChange || 0; // sold out today counts too
    if (x.qty > 0 && row.value !== null) {
      holdingsValue += row.value;
      if (row.ext) { extChange += x.qty * row.ext.change; extLabel = row.ext.label; }
    }
    return row;
  });

  const open = rows.filter(r => r.qty > 0).sort((a, b) => (b.value || 0) - (a.value || 0));
  const value = cash + holdingsValue;
  return {
    cash, netDeposits, holdingsValue, value, dayChange, realized, dividends, interest,
    // Pre-market / after-hours move on top of the last close (already in value)
    ext: extLabel ? { label: extLabel, change: extChange } : null,
    totalGain: value - netDeposits,
    holdings: open,
    closed: rows.filter(r => r.qty === 0),
  };
}

// Every buy and sell of one symbol, in date order, with what each one did:
// buys get today's value of those shares; sells get the realized gain at the
// average cost back then (the same average-cost method as replay).
// Each buy and sell of one symbol with what it meant. A buy saved together with a
// dividend (reinvested) is flagged reinvest, so charts mark it D instead of B.
export function tradeDetails(txs, symbol, priceNow = null) {
  let qty = 0, cost = 0;
  const divLinks = new Set(txs.filter(t => t.type === 'dividend' && t.linkId).map(t => t.linkId));
  return sortTx(txs.filter(t => t.symbol === symbol && (t.type === 'buy' || t.type === 'sell'))).map(t => {
    const fee = t.fee || 0;
    if (t.type === 'buy') {
      const total = t.quantity * t.price + fee;
      qty += t.quantity; cost += total;
      const valueNow = priceNow ? t.quantity * priceNow : null;
      return {
        ...t, total, valueNow, reinvest: !!t.linkId && divLinks.has(t.linkId),
        gain: valueNow !== null ? valueNow - total : null,
        gainPct: valueNow !== null && total > 0 ? valueNow / total - 1 : null,
      };
    }
    const avg = qty > 0 ? cost / qty : 0;
    const sold = Math.min(t.quantity, qty);
    const proceeds = t.quantity * t.price - fee;
    const basis = avg * sold;
    const realized = sold * (t.price - avg) - fee;
    cost -= basis; qty -= sold;
    if (qty < 1e-9) { qty = 0; cost = 0; }
    return {
      ...t, proceeds, basis, avgCost: avg, realized,
      realizedPct: basis > 0 ? realized / basis : null,
      closedOut: qty === 0,
      sinceSell: priceNow && t.price ? priceNow / t.price - 1 : null,
    };
  });
}

// Fully sold positions with how the price moved since. "If held" is what the
// sold shares would be worth now versus what you got for them: positive means
// the price kept rising after you sold, negative means selling saved you that.
export function soldPositions(closed, assets) {
  return closed
    .filter(c => c.lastExit)
    .map(c => {
      const e = c.lastExit;
      const price = currentPrice(assets[c.symbol]);
      const sinceSell = price !== null && e.avgSell > 0 ? price / e.avgSell - 1 : null;
      return {
        symbol: c.symbol, name: c.name, ...e, price,
        realizedPct: e.cost > 0 ? e.realized / e.cost : null,
        sinceSell,
        ifHeld: price !== null ? e.qty * price - e.proceeds : null,
        dividends: c.dividends,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

// What the transaction form needs to edit a saved transaction: which rows it
// replaces (both halves of a linked pair) and the form's starting values.
// null for older money-in/out rows, which the form no longer creates.
export function txEditInit(tx, txs) {
  const pair = tx.linkId ? txs.filter(t => t.linkId === tx.linkId) : [tx];
  const ids = pair.map(t => t.id);
  const base = { date: tx.date, account: tx.account || '' };
  // The fund half of a buy/sell pair is marked fundLeg (older pairs: the $1 one,
  // else the sell — a buy paid from a fund is the common case)
  const fundLeg = pair.length > 1 && !pair.some(t => t.type === 'dividend')
    ? pair.find(t => t.fundLeg) || pair.find(t => Math.abs(t.price - 1) < 0.005) || pair.find(t => t.type === 'sell')
    : null;
  const trade = pair.find(t => t.type === 'dividend') || pair.find(t => t !== fundLeg) || tx;
  const other = pair.find(t => t !== trade) || null;
  if (trade.type === 'dividend') {
    const pay = !other ? null : other.type === 'withdraw' ? 'out' : other.symbol === trade.symbol ? 'reinvest' : `fund:${other.symbol}`;
    return { ids, init: { ...base, type: 'dividend', symbol: trade.symbol, amount: trade.amount, pay, flowPrice: other?.price, fund: other?.symbol } };
  }
  if ((trade.type === 'buy' || trade.type === 'sell') && trade.deposit) {
    return { ids, init: { ...base, type: trade.type === 'buy' ? 'deposit' : 'withdraw', amount: Math.round(trade.quantity * trade.price * 100) / 100, pay: `fund:${trade.symbol}`, fund: trade.symbol, flowPrice: trade.price } };
  }
  if (trade.type === 'buy' || trade.type === 'sell') {
    const pay = other ? `fund:${other.symbol}` : trade.type === 'buy' && trade.fromCash === false ? 'owned' : trade.type === 'sell' && trade.toCash === false ? 'out' : null;
    return { ids, init: { ...base, type: trade.type, symbol: trade.symbol, qty: trade.quantity, price: trade.price, fee: trade.fee, pay, fund: other?.symbol, flowPrice: other?.price } };
  }
  return null;
}

// Rebuilds the portfolio's value for every market day from the first
// transaction to endDate: replays the transactions (same rules as replay) and
// values what was held each day at that day's close.
//   histories: { SYMBOL: [{ date, value }] } daily closes (and BENCHMARK for spy)
//   marketDays: sorted 'YYYY-MM-DD' dates the market was open
// A symbol with no close yet on a day uses its last trade price, then today's
// price (manual assets). Returns [{ date, value, netDeposits, spy }].
export function buildValueHistory(txs, histories, assets, marketDays) {
  const sorted = sortTx(txs);
  if (!sorted.length) return [];
  const first = sorted[0].date;
  const days = marketDays.filter(d => d >= first);
  const qty = {}, lastTrade = {}, cursor = {};
  let cash = 0, netDeposits = 0, ti = 0;
  const closeOn = (sym, d) => {
    const h = histories[sym];
    if (!h || !h.length) return null;
    let i = cursor[sym] ?? -1;
    while (i + 1 < h.length && h[i + 1].date <= d) i++;
    cursor[sym] = i;
    return i >= 0 ? h[i].value : null;
  };
  const out = [];
  for (const d of days) {
    for (; ti < sorted.length && sorted[ti].date <= d; ti++) {
      const t = sorted[ti];
      if (t.type === 'deposit')  { cash += t.amount; netDeposits += t.amount; }
      if (t.type === 'withdraw') { cash -= t.amount; netDeposits -= t.amount; }
      if (t.type === 'dividend' || t.type === 'interest') cash += t.amount;
      if (t.type === 'buy') {
        const total = t.quantity * t.price + (t.fee || 0);
        if (t.fromCash === false) netDeposits += total; else cash -= total;
        qty[t.symbol] = (qty[t.symbol] || 0) + t.quantity;
        lastTrade[t.symbol] = t.price;
      }
      if (t.type === 'sell') {
        const proceeds = t.quantity * t.price - (t.fee || 0);
        if (t.toCash === false) netDeposits -= proceeds; else cash += proceeds;
        qty[t.symbol] = (qty[t.symbol] || 0) - t.quantity;
        lastTrade[t.symbol] = t.price;
      }
    }
    let value = cash;
    for (const [sym, q] of Object.entries(qty)) {
      if (q <= 1e-9) continue;
      const px = closeOn(sym, d) ?? lastTrade[sym] ?? assets[sym]?.price ?? 0;
      value += q * px;
    }
    out.push({ date: d, value, netDeposits, spy: closeOn(BENCHMARK, d) });
  }
  return out;
}

// Checks a new/edited transaction against the rest before saving
// tx can be one transaction or several saved together (a buy paid from a fund).
// Checked per account: selling more than that account holds, or its cash going negative.
export function validateTx(txs, tx) {
  const added = Array.isArray(tx) ? tx : [tx];
  const before = replay(txs, { byAccount: true });
  const after  = replay([...txs, ...added], { byAccount: true });
  const errors = after.problems.filter(p => added.includes(p.tx)).map(p => p.msg);
  const acct = acctOf(added[added.length - 1]);
  const minAfter = after.minCashBy[acct] ?? 0, minBefore = before.minCashBy[acct] ?? 0;
  const cashShort = minAfter < -0.005 && minAfter < minBefore - 0.005;
  return { errors, cashShort, cashAfter: after.cashBy[acct] || 0 };
}

export const PERIODS = [
  { key: '1D',  label: '1D',  start: t => addDays(t, -1) },
  { key: '1W',  label: '1W',  start: t => addDays(t, -7) },
  { key: '1M',  label: '1M',  start: t => shiftMonths(t, -1) },
  { key: '3M',  label: '3M',  start: t => shiftMonths(t, -3) },
  { key: 'YTD', label: 'YTD', start: t => `${Number(t.slice(0, 4)) - 1}-12-31` },
  { key: '1Y',  label: '1Y',  start: t => shiftMonths(t, -12) },
  { key: 'ALL', label: 'All', start: null },
];

function shiftMonths(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setMonth(d.getMonth() + n);
  return toDateStr(d);
}

const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);

// Modified Dietz return: gain excluding deposits/withdrawals, divided by the
// average money at work. Needs the portfolio value at the period start, from a
// saved daily snapshot — or zero when the period starts before the first trade.
export function periodReturn(txs, snapshots, currentValue, periodKey, today = toDateStr(new Date())) {
  const sorted = sortTx(txs);
  if (!sorted.length) return null;
  const first = sorted[0].date;
  const p = PERIODS.find(x => x.key === periodKey);
  let start = p.start ? p.start(today) : addDays(first, -1);

  let startValue;
  if (start < first) {
    start = addDays(first, -1);
    startValue = 0;
  } else {
    const snap = [...snapshots].filter(s => s.date <= start).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!snap) {
      const firstSnap = [...snapshots].sort((a, b) => a.date.localeCompare(b.date))[0];
      return { unavailable: true, trackingSince: firstSnap?.date || null };
    }
    startValue = snap.value;
  }

  const span = Math.max(1, daysBetween(start, today));
  let flows = 0, weighted = 0;
  for (const t of sorted) {
    if (t.date <= start || t.date > today) continue;
    const f = externalFlow(t);
    if (!f) continue;
    flows += f;
    weighted += f * (daysBetween(t.date, today) / span);
  }
  const gain  = currentValue - startValue - flows;
  const basis = startValue + weighted;
  return { gain, pct: basis > 0 ? gain / basis : null, start, startValue };
}

// Money coming in from outside (+) or leaving (−); zero for everything else
export function externalFlow(t) {
  if (t.type === 'deposit')  return t.amount;
  if (t.type === 'withdraw') return -t.amount;
  if (t.type === 'buy' && t.fromCash === false) return t.quantity * t.price + (t.fee || 0);
  if (t.type === 'sell' && t.toCash === false) return -(t.quantity * t.price - (t.fee || 0));
  return 0;
}

// Per month: money deposited (net of withdrawals), net invested in assets, dividends
export function monthlyFlows(txs) {
  const m = {};
  for (const t of txs) {
    const k = t.date.slice(0, 7);
    const x = (m[k] = m[k] || { month: k, deposited: 0, invested: 0, dividends: 0 });
    x.deposited += externalFlow(t);
    if (t.type === 'buy')      x.invested  += t.quantity * t.price + (t.fee || 0);
    if (t.type === 'sell')     x.invested  -= t.quantity * t.price - (t.fee || 0);
    if (t.type === 'dividend' || t.type === 'interest') x.dividends += t.amount;
  }
  return Object.values(m).sort((a, b) => b.month.localeCompare(a.month));
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (n, hide = false) => (hide ? '••••' : n === null || n === undefined ? '—' : usd.format(n));
export const signedMoney = (n, hide = false) => (hide ? '••••' : n === null ? '—' : (n > 0 ? '+' : '') + usd.format(n));
export const pct = (r) => (r === null || r === undefined ? '—' : `${r > 0 ? '+' : ''}${(r * 100).toFixed(2)}%`);
export const qtyFmt = (q) => Number(q.toFixed(6)).toLocaleString('en-US', { maximumFractionDigits: 6 });

// Interest on cash over the last 12 months, and that as a rough yield on today's cash
export function cashInterestYear(txs, cash, today = toDateStr(new Date())) {
  const from = shiftMonths(today, -12);
  const total = txs.filter(t => t.type === 'interest' && t.date > from).reduce((a, t) => a + t.amount, 0);
  return { total, approxYield: cash > 0 && total > 0 ? total / cash : null };
}

// S&P 500 (SPY) price change over the same window as periodReturn, or null
// until a snapshot with a saved SPY price exists at the period start
export function benchmarkReturn(snapshots, start, spyNow) {
  if (!start || !spyNow) return null;
  const snap = [...snapshots].filter(s => s.date <= start && s.spy).sort((a, b) => b.date.localeCompare(a.date))[0];
  return snap ? spyNow / snap.spy - 1 : null;
}

// Holdings value grouped by industry; ETFs and anything without a profile share a bucket
export function sectorBreakdown(holdings, assets) {
  const by = {};
  let total = 0;
  for (const h of holdings) {
    if (!h.value) continue;
    const sector = assets[h.symbol]?.industry || 'ETFs & other';
    by[sector] = (by[sector] || 0) + h.value;
    total += h.value;
  }
  return Object.entries(by)
    .map(([sector, value]) => ({ sector, value, pct: total ? value / total : 0 }))
    .sort((a, b) => b.value - a.value);
}
