import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { getApp } from 'firebase/app';
import { db } from '../firebase';
import { T } from '../theme';

// Settings → Claude: a private link that lets Claude read the Investing tab (holdings,
// gains, transactions, watchlists, chart marks) whenever you ask it about investing.
// Read-only; see functions/claudeMcp.js
const ENDPOINT = `https://us-central1-${import.meta.env.VITE_FIREBASE_PROJECT_ID}.cloudfunctions.net/claudeMcp`;

export default function ClaudeConnect({ userId }) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !userId || key) return;
    getDoc(doc(db, 'users', userId)).then(s => setKey(s.data()?.mcpKey || null)).catch(() => {});
  }, [open, userId, key]);

  const makeKey = async () => {
    setBusy(true); setMsg(null);
    try { setKey((await httpsCallable(getFunctions(getApp()), 'createMcpKey')({})).data.key); setCopied(false); }
    catch (e) { setMsg(e.message || 'Could not create the link. Try again.'); }
    finally { setBusy(false); }
  };
  const link = key ? `${ENDPOINT}/${key}` : '';
  const copy = async () => {
    setMsg(null);
    try { await navigator.clipboard.writeText(link); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = link; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, link.length);
      const ok = document.execCommand('copy');
      ta.remove();
      if (!ok) { setMsg('Could not copy. Press and hold the link to copy it.'); return; }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const step = (n, text) => (
    <div style={{ display: 'flex', gap: 10, fontSize: 13, color: T.text, lineHeight: 1.45 }}>
      <span style={{ width: 20, height: 20, borderRadius: 10, background: '#2A3A1A', color: T.khaki, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{n}</span>
      <span>{text}</span>
    </div>
  );

  return (
    <div>
      <button onClick={() => setOpen(o => !o)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', textAlign: 'left' }}>
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontSize: 15, color: T.text }}>Claude: knows your portfolio</span>
          <span style={{ display: 'block', fontSize: 12, color: T.muted, marginTop: 2 }}>Ask Claude about your holdings and it looks them up</span>
        </span>
        <span style={{ color: T.muted, fontSize: 16, transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>›</span>
      </button>
      {open && (
        <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 13, color: T.muted, lineHeight: 1.45 }}>
            Claude gets read-only access to your Investing tab: holdings, average costs, gains (live prices), transactions, watchlists and your chart marks. It can't change anything.
          </div>
          {!key ? (
            <button onClick={makeKey} disabled={busy} style={{ padding: 12, borderRadius: 12, background: T.olive, color: '#fff', fontSize: 15, fontWeight: 600 }}>
              {busy ? 'Making your link…' : 'Make my Claude link'}
            </button>
          ) : (
            <>
              <div style={{ fontSize: 12, color: T.muted }}>Your connector link (keep it private: anyone with it can see your portfolio):</div>
              <div style={{ fontSize: 11, color: T.text, background: T.bg, border: `1px solid ${T.cardBorder}`, borderRadius: 10, padding: '8px 10px', wordBreak: 'break-all', userSelect: 'all', WebkitUserSelect: 'all' }}>{link}</div>
              <button onClick={copy} style={{ padding: 11, borderRadius: 12, background: copied ? T.green : T.olive, color: '#fff', fontSize: 14, fontWeight: 600, transition: 'background 0.2s' }}>
                {copied ? '✓ Link copied' : 'Copy Claude link'}
              </button>

              <div style={{ fontSize: 13, fontWeight: 700, color: T.text, marginTop: 4 }}>Add it to Claude (once)</div>
              {step(1, <>On claude.ai (computer or phone browser) open <b>Settings → Connectors</b>.</>)}
              {step(2, <>Tap <b>Add custom connector</b>. Name: <b>Momentum</b>. URL: paste the link. Tap <b>Add</b>.</>)}
              {step(3, <>It then works in the Claude app on your phone too. In a chat, make sure <b>Momentum</b> is on in the tools menu (the sliders / + button).</>)}
              {step(4, <>Ask things like <b>"how's my portfolio today?"</b> or <b>"should I add to MU?"</b>. Claude reads your current holdings first.</>)}

              <button onClick={makeKey} disabled={busy} style={{ alignSelf: 'flex-start', fontSize: 12, color: T.muted, padding: '4px 0' }}>
                {busy ? 'Making…' : 'Make a new link (the old one stops working)'}
              </button>
            </>
          )}
          {msg && <div style={{ fontSize: 12, color: T.red }}>{msg}</div>}
        </div>
      )}
    </div>
  );
}
