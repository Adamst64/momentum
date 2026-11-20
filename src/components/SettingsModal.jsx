import React, { useState } from 'react';
import { useSubBarBlock } from './TabBar';
import ReactDOM from 'react-dom';
import { collection, getDocs, getDoc, doc, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { T } from '../theme';
import { todayStr } from '../utils/dateUtils';
import { TAB_DEFS } from './BottomNav';
import { registerPushToken } from '../utils/pushNotifications';
import { RESET_CATEGORIES, resetData } from '../utils/resetData';
import { useBackHandler } from '../hooks/useBackHandler';
import { FULL_PAGE } from '../utils/pageStyle';
import SiriSetup from './SiriSetup';
import ClaudeConnect from './ClaudeConnect';


export default function SettingsModal({ user, onChangePassword, onSignOut, onClose, routines, tasks, shoppingLists, features, onUnlockFeature, tabOrder, setTabOrder, showWork, notes, personalLists, dailyReview, onSaveDailyReview, userId }) {
  useSubBarBlock(); // the sub-bar of the page underneath doesn't show over this
  useBackHandler(true, onClose);
  const [pwOpen, setPwOpen]         = useState(false);
  const [currentPw, setCurrentPw]   = useState('');
  const [newPw, setNewPw]           = useState('');
  const [confirmPw, setConfirmPw]   = useState('');
  const [pwStatus, setPwStatus]     = useState(null);
  const [pwLoading, setPwLoading]   = useState(false);

  const [featureCode, setFeatureCode]     = useState('');
  const [featureStatus, setFeatureStatus] = useState(null);

  const handleFeatureCode = async () => {
    const code = featureCode.trim().toUpperCase();
    if (code === 'RBA') {
      await onUnlockFeature('workTab');
      setFeatureCode('');
      setFeatureStatus({ ok: true, msg: 'Work tab unlocked!' });
    } else {
      setFeatureStatus({ ok: false, msg: 'Invalid code' });
    }
  };

  const [reviewTime, setReviewTime]     = useState(dailyReview?.time || '21:00');
  const [reviewStatus, setReviewStatus] = useState(null);
  const reviewOn = !!dailyReview?.enabled;

  const saveReview = async (enabled, time) => {
    setReviewStatus(null);
    try {
      if (enabled) {
        const ok = await registerPushToken(userId);
        if (!ok) {
          setReviewStatus({ ok: false, msg: 'Allow notifications for Momentum first (iPhone Settings → Notifications).' });
          return;
        }
      }
      await onSaveDailyReview({
        enabled, time,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      setReviewStatus({ ok: true, msg: enabled ? `Reminder set for ${time}` : 'Reminder off' });
    } catch (e) {
      setReviewStatus({ ok: false, msg: e.message || 'Could not save' });
    }
  };

  const [resetOpen, setResetOpen]       = useState(false);
  const [resetKeys, setResetKeys]       = useState([]);
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetBusy, setResetBusy]       = useState(false);
  const [resetStatus, setResetStatus]   = useState(null);
  const resetReady   = resetKeys.length > 0 && resetConfirm.trim().toUpperCase() === 'RESET' && !resetBusy;

  const handleReset = async () => {
    if (!resetReady) return;
    setResetBusy(true);
    setResetStatus(null);
    try {
      await resetData(userId, resetKeys);
      setResetStatus({ ok: true, msg: 'Done. Progress was reset.' });
      setResetKeys([]);
      setResetConfirm('');
    } catch (e) {
      setResetStatus({ ok: false, msg: e.message || 'Something went wrong. Try again.' });
    } finally {
      setResetBusy(false);
    }
  };

  const handleChangePassword = async () => {
    if (newPw !== confirmPw) { setPwStatus({ ok: false, msg: "New passwords don't match" }); return; }
    if (newPw.length < 6)   { setPwStatus({ ok: false, msg: 'Password must be at least 6 characters' }); return; }
    setPwLoading(true);
    setPwStatus(null);
    try {
      await onChangePassword(currentPw, newPw);
      setPwStatus({ ok: true, msg: 'Password updated' });
      setCurrentPw(''); setNewPw(''); setConfirmPw('');
    } catch (e) {
      const msg = (e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential')
        ? 'Current password is incorrect' : e.message;
      setPwStatus({ ok: false, msg });
    } finally {
      setPwLoading(false);
    }
  };

  // Everything stored under your account, plus the shared shopping lists you're in.
  // Keep this list in step with the collections the hooks use.
  const USER_COLLECTIONS = [
    'routines', 'commitments', 'tasks', 'notes', 'personalLists', 'shopping', 'birthdays',
    'workDays', 'workWeeks', 'workCrews', 'workMembers',
    'budgetAccounts', 'budgetTxs', 'budgetCategories',
    'invTransactions', 'invAssets', 'invAccounts', 'invWatchLists', 'invAlerts', 'invSnapshots',
  ];
  const [exportState, setExportState] = useState(null); // null | 'busy' | 'done' | error message
  const handleExport = async () => {
    if (exportState === 'busy') return;
    setExportState('busy');
    try {
      const rows = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const uid = userId || user?.uid;
      const data = { exportedAt: new Date().toISOString(), version: 4, account: user?.email || null };
      const profile = await getDoc(doc(db, 'users', uid));
      if (profile.exists()) {
        const { fcmTokens, ...rest } = profile.data(); // device push tokens aren't yours to keep
        data.profile = rest;
      }
      await Promise.all(USER_COLLECTIONS.map(async name => {
        data[name] = rows(await getDocs(collection(db, 'users', uid, name)));
      }));
      const lists = await getDocs(query(collection(db, 'lists'), where('members', 'array-contains', uid)));
      data.sharedLists = await Promise.all(lists.docs.map(async l => {
        const [items, tags, inventory] = await Promise.all(['items', 'tags', 'inventory'].map(sub => getDocs(collection(db, 'lists', l.id, sub)).catch(() => null)));
        return { id: l.id, ...l.data(), items: items ? rows(items) : [], tags: tags ? rows(tags) : [], inventory: inventory ? rows(inventory) : [] };
      }));

      const name = `momentum-${todayStr()}.json`;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      // On iPhone the share sheet lets you "Save to Files"; elsewhere it downloads
      const file = typeof File !== 'undefined' ? new File([blob], name, { type: 'application/json' }) : null;
      if (file && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); setExportState('done'); return; }
        catch (e) { if (e?.name === 'AbortError') { setExportState(null); return; } }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setExportState('done');
    } catch (e) {
      setExportState(e.message || 'Export failed. Try again.');
    }
  };

  return ReactDOM.createPortal(
    <div onClick={onClose} style={{ position: 'fixed', left: 0, right: 0, top: 'var(--vv-top, 0px)', height: 'var(--vv-height, 100%)', zIndex: 200, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'flex-end' }}>
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', background: T.card,
          borderRadius: '20px 20px 0 0',
          padding: '20px 0 calc(20px + env(safe-area-inset-bottom))',
          maxHeight: 'calc(var(--vv-height, 100dvh) * 0.88)', overflowY: 'auto', ...FULL_PAGE }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 20px 20px' }}>
          <span style={{ fontSize: 17, fontWeight: 700, color: T.text }}>Settings</span>
        </div>

        <Group>
          <Row
            label="Change Password"
            onTap={() => { setPwOpen(o => !o); setPwStatus(null); }}
            arrow
            arrowOpen={pwOpen}
          />
          {pwOpen && (
            <div style={{ padding: '12px 16px 4px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <PwInput placeholder="Current password" value={currentPw} onChange={setCurrentPw} />
              <PwInput placeholder="New password"     value={newPw}     onChange={setNewPw} />
              <PwInput placeholder="Confirm new password" value={confirmPw} onChange={setConfirmPw} />
              {pwStatus && (
                <div style={{ fontSize: 13, color: pwStatus.ok ? T.green : T.red, paddingLeft: 2 }}>{pwStatus.msg}</div>
              )}
              <button
                onClick={handleChangePassword}
                disabled={pwLoading || !currentPw || !newPw || !confirmPw}
                style={{
                  padding: 12, borderRadius: 10, marginTop: 2,
                  background: (currentPw && newPw && confirmPw) ? T.olive : T.subtle,
                  color: '#fff', fontSize: 14, fontWeight: 600, transition: 'background 0.15s',
                }}
              >
                {pwLoading ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          )}
        </Group>

        <Group>
          <SiriSetup userId={userId} />
        </Group>

        <Group>
          <ClaudeConnect userId={userId} />
        </Group>

        <Group>
          <Row
            label="Export all my data"
            detail={exportState === 'busy' ? 'Preparing…' : exportState === 'done' ? 'Saved ✓' : 'JSON file'}
            onTap={handleExport}
          />
          <div style={{ padding: '8px 16px 12px', fontSize: 12, color: exportState && exportState !== 'busy' && exportState !== 'done' ? T.red : T.muted, lineHeight: 1.45 }}>
            {exportState && exportState !== 'busy' && exportState !== 'done'
              ? exportState
              : 'Everything: routines, tasks, notes, lists, birthdays, work, budget and investing. On iPhone choose "Save to Files". The database is also backed up automatically every day.'}
          </div>
        </Group>

        <Group>
          <div style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontSize: 15, color: T.text }}>Evening review reminder</div>
                <div style={{ fontSize: 12, color: T.muted, marginTop: 2 }}>A nudge to look back on your day</div>
              </div>
              <button
                onClick={() => saveReview(!reviewOn, reviewTime)}
                aria-label="Toggle evening review reminder"
                style={{ width: 44, height: 26, borderRadius: 13, background: reviewOn ? T.olive : T.subtle, position: 'relative', flexShrink: 0 }}
              >
                <span style={{ position: 'absolute', top: 3, left: reviewOn ? 21 : 3, width: 20, height: 20, borderRadius: '50%', background: '#fff', transition: 'left 0.2s' }} />
              </button>
            </div>
            {reviewOn && (
              <input
                type="time"
                value={reviewTime}
                onChange={e => setReviewTime(e.target.value)}
                onBlur={() => reviewTime && reviewTime !== dailyReview?.time && saveReview(true, reviewTime)}
                style={{ background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, padding: '9px 12px', color: T.text, fontSize: 15, outline: 'none', colorScheme: 'dark' }}
              />
            )}
            {reviewStatus && (
              <div style={{ fontSize: 13, color: reviewStatus.ok ? T.green : T.red }}>{reviewStatus.msg}</div>
            )}
          </div>
        </Group>

        {tabOrder && (
          <Group>
            <div style={{ padding: '12px 16px 4px', fontSize: 12, color: T.muted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              Tab Order
            </div>
            {tabOrder.filter(id => id !== 'work' || showWork).map((id, i, arr) => (
              <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '11px 16px', borderBottom: `1px solid ${T.cardBorder}` }}>
                <span style={{ fontSize: 15, color: T.text }}>
                  {TAB_DEFS[id]?.label}
                  {arr.length > 5 && i >= 4 && <span style={{ fontSize: 11, color: T.muted, marginLeft: 8 }}>in More</span>}
                </span>
                <div style={{ display: 'flex', gap: 2 }}>
                  <button
                    disabled={i === 0}
                    onClick={() => {
                      const visible = tabOrder.filter(t => t !== 'work' || showWork);
                      const neighbor = visible[i - 1];
                      const newOrder = [...tabOrder];
                      const a = newOrder.indexOf(id), b = newOrder.indexOf(neighbor);
                      [newOrder[a], newOrder[b]] = [newOrder[b], newOrder[a]];
                      setTabOrder(newOrder);
                    }}
                    style={{ width: 32, height: 32, borderRadius: 8, background: i === 0 ? 'transparent' : T.subtle, color: i === 0 ? T.cardBorder : T.muted, fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >↑</button>
                  <button
                    disabled={i === arr.length - 1}
                    onClick={() => {
                      const visible = tabOrder.filter(t => t !== 'work' || showWork);
                      const neighbor = visible[i + 1];
                      const newOrder = [...tabOrder];
                      const a = newOrder.indexOf(id), b = newOrder.indexOf(neighbor);
                      [newOrder[a], newOrder[b]] = [newOrder[b], newOrder[a]];
                      setTabOrder(newOrder);
                    }}
                    style={{ width: 32, height: 32, borderRadius: 8, background: i === arr.length - 1 ? 'transparent' : T.subtle, color: i === arr.length - 1 ? T.cardBorder : T.muted, fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >↓</button>
                </div>
              </div>
            ))}
            <div style={{ height: 4 }} />
          </Group>
        )}

        <Group>
          {features?.workTab ? (
            <div style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 15, color: T.text }}>Work tab</span>
              <span style={{ fontSize: 13, color: T.green, fontWeight: 600 }}>Active ✓</span>
            </div>
          ) : (
            <div style={{ padding: '14px 16px' }}>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>Feature code</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={featureCode}
                  onChange={e => { setFeatureCode(e.target.value); setFeatureStatus(null); }}
                  onKeyDown={e => e.key === 'Enter' && handleFeatureCode()}
                  placeholder="Enter code…"
                  autoCapitalize="characters"
                  style={{ flex: 1, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, padding: '11px 14px', color: T.text, fontSize: 15, outline: 'none', colorScheme: 'dark' }}
                />
                <button
                  onClick={handleFeatureCode}
                  style={{ padding: '11px 16px', borderRadius: 10, background: T.olive, color: '#fff', fontSize: 14, fontWeight: 600 }}
                >Apply</button>
              </div>
              {featureStatus && (
                <div style={{ fontSize: 13, color: featureStatus.ok ? T.green : T.red, marginTop: 8 }}>{featureStatus.msg}</div>
              )}
            </div>
          )}
        </Group>

        <Group>
          <Row
            label="Reset progress"
            onTap={() => { setResetOpen(o => !o); setResetStatus(null); }}
            arrow
            arrowOpen={resetOpen}
          />
          {resetOpen && (
            <div style={{ padding: '12px 16px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.45 }}>
                Choose what progress to clear. Your routines, commitments and tasks stay. This can't be undone, so use <b style={{ color: T.text }}>Export all my data</b> above first if you might want it back.
              </div>
              {RESET_CATEGORIES.map(c => {
                const on = resetKeys.includes(c.key);
                return (
                  <button
                    key={c.key}
                    onClick={() => setResetKeys(k => on ? k.filter(x => x !== c.key) : [...k, c.key])}
                    style={{ display: 'flex', gap: 12, alignItems: 'flex-start', textAlign: 'left', padding: '4px 0' }}
                  >
                    <span style={{
                      width: 20, height: 20, borderRadius: 5, flexShrink: 0, marginTop: 1,
                      border: `1.5px solid ${on ? T.red : T.subtle}`, background: on ? '#3A1C1C' : 'transparent',
                      color: T.red, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>{on ? '✓' : ''}</span>
                    <span>
                      <span style={{ display: 'block', fontSize: 15, color: T.text }}>{c.label}</span>
                      <span style={{ display: 'block', fontSize: 12, color: T.muted, marginTop: 2 }}>{c.hint}</span>
                    </span>
                  </button>
                );
              })}
              {resetKeys.length > 0 && (
                <input
                  value={resetConfirm}
                  onChange={e => setResetConfirm(e.target.value)}
                  placeholder="Type RESET to confirm"
                  autoCapitalize="characters"
                  style={{ background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, padding: '11px 14px', color: T.text, fontSize: 15, outline: 'none' }}
                />
              )}
              {resetStatus && (
                <div style={{ fontSize: 13, color: resetStatus.ok ? T.green : T.red }}>{resetStatus.msg}</div>
              )}
              <button
                onClick={handleReset}
                disabled={!resetReady}
                style={{
                  padding: 12, borderRadius: 10, fontSize: 14, fontWeight: 600,
                  background: resetReady ? T.red : T.subtle, color: '#fff',
                }}
              >
                {resetBusy ? 'Resetting…' : resetKeys.length ? `Reset ${resetKeys.length} selected` : 'Select what to reset'}
              </button>
            </div>
          )}
        </Group>

        <div style={{ padding: '0 16px' }}>
          <button
            onClick={onSignOut}
            style={{
              width: '100%', padding: 13, borderRadius: 12,
              border: `1px solid ${T.cardBorder}`,
              color: T.red, fontSize: 15, fontWeight: 500, background: 'transparent',
            }}
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function Group({ children }) {
  return (
    <div style={{
      margin: '0 16px 12px', background: '#252527',
      borderRadius: 12, overflow: 'hidden', border: `1px solid ${T.cardBorder}`,
    }}>
      {children}
    </div>
  );
}

function Row({ label, detail, onTap, arrow, arrowOpen }) {
  return (
    <button
      onClick={onTap}
      style={{
        width: '100%', padding: '14px 16px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        borderBottom: `1px solid ${T.cardBorder}`,
        color: T.text, fontSize: 15, background: 'transparent', textAlign: 'left',
      }}
    >
      <span>{label}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {detail && <span style={{ fontSize: 12, color: T.muted }}>{detail}</span>}
        {arrow && (
          <span style={{
            color: T.muted, fontSize: 16,
            transform: arrowOpen ? 'rotate(90deg)' : 'none',
            transition: 'transform 0.2s', display: 'inline-block',
          }}>›</span>
        )}
      </span>
    </button>
  );
}

function PwInput({ placeholder, value, onChange }) {
  return (
    <input
      type="password"
      placeholder={placeholder}
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{
        width: '100%', boxSizing: 'border-box',
        padding: '11px 14px', borderRadius: 10,
        background: T.bg, border: `1px solid ${T.cardBorder}`,
        color: T.text, fontSize: 15, outline: 'none', colorScheme: 'dark',
      }}
    />
  );
}

