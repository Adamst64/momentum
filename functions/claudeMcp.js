// Claude connector: a small read-only MCP server (Streamable HTTP, JSON replies) so
// Claude can look up what's in your Investing tab whenever you ask it about investing.
//   POST …/claudeMcp/<key>   (add that URL as a custom connector in Claude), or
//   POST …/claudeMcp with the key in an Authorization: Bearer <key> header
// Keys live in mcpKeys/{key} = { uid } (server only); users/{uid}.mcpKey remembers the
// current one so a new key replaces it. The numbers come from the app's own math
// (src/utils/investing.js, bundled into lib/ when deploying), so Claude sees exactly
// what the app shows.
const crypto = require('crypto');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { getFirestore } = require('firebase-admin/firestore');
const inv = require('./lib/investing-shared.cjs');
const { refreshPrices } = require('./investing');

exports.createMcpKey = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Must be signed in');
  const db = getFirestore();
  const userRef = db.collection('users').doc(uid);
  const old = (await userRef.get()).data()?.mcpKey;
  const key = crypto.randomBytes(24).toString('base64url');
  const batch = db.batch();
  if (old) batch.delete(db.collection('mcpKeys').doc(old));
  batch.set(db.collection('mcpKeys').doc(key), { uid, createdAt: new Date().toISOString() });
  batch.set(userRef, { mcpKey: key }, { merge: true });
  await batch.commit();
  return { key };
});

// ── Your data ───────────────────────────────────────────────────────────────

async function load(db, uid) {
  const col = name => db.collection('users').doc(uid).collection(name).get().then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  const [txs, assetDocs, accounts, lists, alerts, eventAlerts] = await Promise.all([
    col('invTransactions'), col('invAssets'), col('invAccounts'), col('invWatchLists'), col('invAlerts'), col('invEventAlerts'),
  ]);
  const assets = Object.fromEntries(assetDocs.filter(a => a.id !== inv.CASH_ID).map(a => [a.id, a]));
  return { txs, assets, accounts: accounts.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), lists, alerts, eventAlerts };
}

// Fresh quotes for what you hold (or the given symbols), the same update the app's
// pull-down does, so answers use current prices. Best effort: old prices if it fails.
async function freshen(db, uid, symbols) {
  if (!symbols.length) return null;
  try { await refreshPrices(db, { auth: { uid }, data: { symbols: symbols.slice(0, 40) } }); return new Date().toISOString(); }
  catch (e) { console.warn('claudeMcp price refresh failed:', e.message); return null; }
}

const r2 = n => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 100) / 100);
const r4 = n => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 1e4) / 1e4);
const pctOf = n => (n === null || n === undefined ? null : Math.round(n * 1e4) / 100); // 0.0123 → 1.23 (%)

function position(p, total) {
  const ext = p.ext ? { session: p.ext.label, price: r4(p.ext.price), change_per_share: r4(p.ext.change), change_pct: pctOf(p.ext.pct) } : null;
  return {
    symbol: p.symbol, name: p.name || null,
    shares: r4(p.qty), avg_cost: r4(p.avgCost), cost_basis: r2(p.cost),
    price_regular: r4(p.price), price_now: r4(p.ext ? p.ext.price : p.price), extended_hours: ext,
    value: r2(p.value),
    unrealized_gain: r2(p.unrealized), unrealized_gain_pct: pctOf(p.unrealizedPct),
    today_gain: r2(p.dayChange), today_gain_pct: pctOf(p.dayChangePct), stock_move_today_pct: pctOf(p.dayPct),
    portfolio_share_pct: total > 0 && p.value ? Math.round((p.value / total) * 1000) / 10 : null,
    realized_gain: r2(p.realized), dividends: r2(p.dividends), first_bought: p.firstDate || null,
    price_source: p.source, price_updated: p.priceUpdatedAt || null,
  };
}

async function getPortfolio(db, uid, args) {
  let d = await load(db, uid);
  let refreshed = null;
  if (args.refresh_prices !== false) {
    const held = Object.values(inv.replay(d.txs).holdings).filter(x => x.qty > 1e-9).map(x => x.symbol)
      .filter(s => (d.assets[s]?.source || 'manual') === 'finnhub');
    refreshed = await freshen(db, uid, held);
    if (refreshed) d = await load(db, uid);
  }
  const p = inv.computePortfolio(d.txs, d.assets);
  const groups = inv.accountGroups(d.txs, d.assets, d.accounts);
  const dc = inv.dayContext();
  return {
    as_of: new Date().toISOString(), prices_refreshed: !!refreshed,
    market: { today_label: dc.word, pre_market_now: dc.pre },
    totals: {
      value: r2(p.value), holdings_value: r2(p.holdingsValue), cash_outside_funds: r2(p.cash),
      net_deposits: r2(p.netDeposits), total_gain: r2(p.totalGain),
      total_gain_pct: p.netDeposits > 0 ? pctOf(p.totalGain / p.netDeposits) : null,
      today_gain: r2(p.dayChange), extended_hours: p.ext ? { session: p.ext.label, change: r2(p.ext.change) } : null,
      realized_gain: r2(p.realized), dividends: r2(p.dividends), interest: r2(p.interest),
    },
    holdings: p.holdings.map(h => position(h, p.value)),
    accounts: groups.map(g => ({
      account: g.name, value: r2(g.value), today_gain: r2(g.dayChange),
      extended_hours: g.ext ? { session: g.ext.label, change: r2(g.ext.change) } : null,
      realized_gain: r2(g.realized), dividends: r2(g.dividends),
      core_fund: d.accounts.find(a => a.id === g.id)?.coreFund || null,
      positions: g.positions.map(x => position(x, g.value)),
    })),
    sold_positions: inv.soldPositions(p.closed.filter(c => c.lastExit), d.assets).map(s => ({
      symbol: s.symbol, shares_sold: r4(s.qty), sold_on: s.date || s.lastExit?.date || null, avg_sell: r4(s.avgSell),
      proceeds: r2(s.proceeds), realized_gain: r2(s.realized), price_now: r4(s.price), since_sold_pct: pctOf(s.sinceSell),
    })),
    notes: 'Gains in dollars; *_pct fields are percents (1.5 = 1.5%). today_gain counts shares bought today from their purchase price. price_now is the pre-market / after-hours price while that session is live.',
  };
}

function getTransactions(d, args) {
  const sym = String(args.symbol || '').trim().toUpperCase();
  const acct = Object.fromEntries(d.accounts.map(a => [a.id, a.name]));
  const rows = inv.sortTx(d.txs).filter(t => !sym || t.symbol === sym).reverse().slice(0, Math.min(Number(args.limit) || 50, 500));
  return {
    count: rows.length,
    transactions: rows.map(t => ({
      date: t.date, type: t.type, symbol: t.symbol || null, shares: t.quantity ?? null, price: t.price ?? null,
      amount: t.amount ?? (t.quantity && t.price ? r2(t.quantity * t.price) : null), fee: t.fee || null,
      account: acct[t.account] || (t.account ? 'Deleted account' : null), note: t.note || null,
      entered_at: t.createdAt || null,
    })),
  };
}

async function getWatchlists(db, uid, args) {
  let d = await load(db, uid);
  const watched = Object.values(d.assets).filter(a => a.watch);
  if (args.refresh_prices !== false) {
    const refreshed = await freshen(db, uid, watched.filter(a => a.source === 'finnhub').map(a => a.id));
    if (refreshed) d = await load(db, uid);
  }
  const held = new Set(inv.computePortfolio(d.txs, d.assets).holdings.map(h => h.symbol));
  const row = (a, listId) => {
    const now = inv.currentPrice(a);
    const p0 = listId ? inv.listAddedPrice(a, listId) : null; // adjusted for splits since
    const ext = inv.extendedPrice(a);
    return {
      symbol: a.id, name: a.name || null, price_now: r4(now),
      today_pct: a.price && a.prevClose && inv.movedToday(a) ? pctOf((a.price - a.prevClose) / a.prevClose) : null,
      extended_hours: ext ? { session: ext.label, price: r4(ext.price), change_pct: pctOf(ext.pct) } : null,
      added_on: listId ? a.listAdded?.[listId] || null : null, price_when_added: r4(p0),
      since_added_pct: p0 && now ? pctOf(now / p0 - 1) : null, you_own_it: held.has(a.id),
    };
  };
  const named = d.lists.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(l => ({
    list: l.name, stocks: watched.filter(a => (a.lists || []).includes(l.id)).map(a => row(a, l.id)),
  }));
  const loose = watched.filter(a => !(a.lists || []).some(id => d.lists.some(l => l.id === id)));
  return { as_of: new Date().toISOString(), lists: [...named, ...(loose.length ? [{ list: 'Not in a list', stocks: loose.map(a => row(a, null)) }] : [])] };
}

function getStockDetails(d, args) {
  const sym = String(args.symbol || '').trim().toUpperCase();
  const a = d.assets[sym];
  if (!a) return { symbol: sym, found: false, note: 'Not in the Investing tab (not held, sold or watched).' };
  const today = new Date().toISOString().slice(0, 10);
  return {
    symbol: sym, name: a.name || null, price_now: r4(inv.currentPrice(a)), price_updated: a.priceUpdatedAt || null,
    your_price_target: a.priceTarget || null, analyst_target_mean: a.analyst?.targetMean || null,
    target_portfolio_share_pct: a.targetPct ?? null,
    chart_marks: (a.marks || []).map(m => ({ date: m.date, label: m.label, note: m.note || null })),
    price_alerts: d.alerts.filter(x => x.symbol === sym).map(x => ({ direction: x.direction, target: x.target, enabled: x.enabled !== false, triggered_at: x.triggeredAt || null })),
    event_reminders: d.eventAlerts.filter(x => x.symbol === sym && x.date >= today).map(x => ({ date: x.date, label: x.label, kind: x.kind })),
    next_earnings: a.nextEarnings || null,
    splits: (a.autoEvents || []).filter(e => /Stock split/i.test(e.label || '')).map(e => ({ date: e.date, split: e.label.replace(/^Stock split\s*/i, '') })),
    added_to_lists: Object.entries(a.listAdded || {}).map(([id, date]) => ({ list: d.lists.find(l => l.id === id)?.name || null, date,
      price_when_added_raw: a.listAddedPrice?.[id] ?? null, price_when_added_split_adjusted: r4(inv.listAddedPrice(a, id)) })),
    trades: inv.tradeDetails(d.txs, sym, inv.currentPrice(a)).map(t => ({
      date: t.date, type: t.type, shares: t.quantity, price: t.price, realized_gain: r2(t.realized ?? null), value_now: r2(t.valueNow ?? null),
    })),
  };
}

// ── MCP (JSON-RPC over HTTP) ────────────────────────────────────────────────

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const TOOLS = [
  {
    name: 'get_portfolio',
    title: 'Momentum portfolio',
    description: "Adam's current holdings from his Momentum app's Investing tab: every position (shares, average cost, current price incl. pre-market/after-hours, value, total and today's gain), per-account breakdown, totals, and sold positions. Prices are refreshed live first. Use this whenever Adam asks about his portfolio, holdings, positions, gains, or whether to buy/sell/add.",
    inputSchema: { type: 'object', properties: { refresh_prices: { type: 'boolean', description: 'Fetch live quotes before answering (default true)' } } },
    annotations: READ_ONLY,
  },
  {
    name: 'get_transactions',
    title: 'Momentum transactions',
    description: "Adam's investing transactions (buys, sells, dividends, deposits, withdrawals) from Momentum, newest first. Optionally for one symbol.",
    inputSchema: { type: 'object', properties: { symbol: { type: 'string', description: 'Ticker, e.g. MU' }, limit: { type: 'integer', description: 'Max rows (default 50)' } } },
    annotations: READ_ONLY,
  },
  {
    name: 'get_watchlists',
    title: 'Momentum watchlists',
    description: "Adam's watchlists from Momentum: each list's stocks with current price, today's move, the date and price when he added it, and the change since.",
    inputSchema: { type: 'object', properties: { refresh_prices: { type: 'boolean', description: 'Fetch live quotes first (default true)' } } },
    annotations: READ_ONLY,
  },
  {
    name: 'get_stock_details',
    title: 'Momentum notes on a stock',
    description: "What Adam has in Momentum for one ticker: his chart marks and notes, price target, price alerts, event reminders, next earnings, and every buy/sell with its result.",
    inputSchema: { type: 'object', properties: { symbol: { type: 'string', description: 'Ticker, e.g. RCAT' } }, required: ['symbol'] },
    annotations: READ_ONLY,
  },
];

async function callTool(db, uid, name, args = {}) {
  if (name === 'get_portfolio') return getPortfolio(db, uid, args);
  if (name === 'get_watchlists') return getWatchlists(db, uid, args);
  const d = await load(db, uid);
  if (name === 'get_transactions') return getTransactions(d, args);
  if (name === 'get_stock_details') return getStockDetails(d, args);
  throw Object.assign(new Error(`Unknown tool: ${name}`), { rpc: -32602 });
}

async function handle(db, uid, msg) {
  const { id, method, params = {} } = msg || {};
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request');
  if (id === undefined) return null; // a notification (e.g. notifications/initialized): nothing to answer
  if (method === 'initialize') {
    return ok({
      protocolVersion: params.protocolVersion || '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'momentum-investing', title: 'Momentum Investing', version: '1.0.0' },
      instructions: "Read-only access to Adam's Momentum app Investing tab. Call get_portfolio before answering questions about his holdings, gains, or buy/sell decisions.",
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') return ok({ tools: TOOLS });
  if (method === 'tools/call') {
    try {
      const out = await callTool(db, uid, params.name, params.arguments || {});
      return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out, isError: false });
    } catch (e) {
      if (e.rpc) return fail(e.rpc, e.message);
      console.error('claudeMcp tool failed:', e);
      return ok({ content: [{ type: 'text', text: `Could not read Momentum data: ${e.message}` }], isError: true });
    }
  }
  if (method === 'resources/list') return ok({ resources: [] });
  if (method === 'prompts/list') return ok({ prompts: [] });
  return fail(-32601, `Method not found: ${method}`);
}

exports.claudeMcp = onRequest({ timeoutSeconds: 120 }, async (req, res) => {
  // The key: in the URL (…/claudeMcp/<key>), or sent as a request header
  // (Authorization: Bearer <key>, or X-Api-Key) so the URL itself holds no secret
  // Forgiving about how it's pasted: "Bearer key", "Bearer: key", just the key, spaces
  const clean = v => String(v || '').replace(/^\s*Bearer\s*:?\s*/i, '').replace(/^\/+|\/+$/g, '').replace(/\s+/g, '');
  const fromPath = String(req.path || '').split('/').filter(Boolean).find(seg => !seg.startsWith('.')) || '';
  const key = clean(fromPath) || clean(req.get?.('authorization')) || clean(req.get?.('x-api-key')) || clean(req.query.key);
  if (req.method !== 'POST') return res.status(405).set('Allow', 'POST').send('Momentum MCP: POST JSON-RPC here.');
  if (!key) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing key. Make the Claude link in Momentum settings.' } });
  const db = getFirestore();
  const found = await db.collection('mcpKeys').doc(key).get();
  if (!found.exists) console.warn(`claudeMcp: unknown key ${key.slice(0, 4)}… (${key.length} chars, from ${fromPath ? 'URL' : 'header'})`);
  if (!found.exists) return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'This Claude link is no longer valid. Make a new one in Momentum settings.' } });
  const uid = found.data().uid;
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => handle(db, uid, m)))).filter(Boolean);
    return out.length ? res.json(out) : res.status(202).end();
  }
  const out = await handle(db, uid, body);
  if (!out) return res.status(202).end();
  found.ref.update({ usedAt: new Date().toISOString() }).catch(() => {});
  return res.json(out);
});
