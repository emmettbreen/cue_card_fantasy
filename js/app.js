// Cue Card Fantasy: the whole site UI. Hash routes:
//   #home            your matchups and the form to start one
//   #m/<id>/<tab>    one matchup: draft, lineup, scores, cast (Cast Change, long-term only)
import { openStore } from './store.js?v=4';
import {
  SLOTS, SLOT_KEYS, slotLabel, TOTAL_PICKS, draftOpen, ROSTER_SIZE, pickerFor, buildSeason, isLocked, openEpisodes,
  matchupEpisodes, effectiveLineup, validateLineup, scoreLineup, scoreStarter, expectedPoints, summarize,
} from './game.js?v=4';

let store, season;
const S = {
  user: null, list: null, md: null, mid: null,
  authMode: 'signin', authErr: '', authNote: '',
  mtype: 'long', formErr: '',
  sel: null, exp: null, lu: null, luEp: null, luDirty: false,
  scoreEp: null, piece: null, open: {}, castSide: 'me',
  give: [], get: [], claimFor: null, busy: false,
};

/* ---------- small helpers ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f1 = x => (Math.round(x * 10) / 10).toFixed(1);
const day = iso => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const localTime = iso => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const lockTime = ep => new Date(ep.starts_at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const COLORS = ['#c8102e', '#1d4ed8', '#0f7a3d', '#b45309', '#7c3aed', '#0e7490', '#be185d', '#4d7c0f'];
const colorOf = name => COLORS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const av = name => `<span class="av" style="background:${colorOf(name)}" aria-hidden="true">${esc(String(name)[0]?.toUpperCase() || '?')}</span>`;
const toast = t => { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 3200); };
const nameOf = (md, id) => md.profiles[id] || 'Opponent';
const otherId = m => (m.created_by === S.user.id ? m.opponent : m.created_by);
const castSub = c => season.isAnchor(c) ? 'Update anchor' : season.isNewHire(c) ? 'New hire' : 'Cast member';
const newTag = c => season.isNewHire(c) ? ' <span class="tag new">New hire</span>' : '';
const kindBadge = m => `<span class="badge ${m.kind}">${m.kind === 'long' ? 'Long term' : 'Short term'}</span>`;

const ICON = {
  cold_open: '<svg viewBox="0 0 32 26" aria-hidden="true"><rect x="1" y="1" width="30" height="2.6" rx="1" fill="currentColor"/><path d="M2 3.6h11.5C13.5 11 11 19 6 25H2z" fill="currentColor"/><path d="M30 3.6H18.5C18.5 11 21 19 26 25h4z" fill="currentColor"/></svg>',
  commercial: '<svg viewBox="0 0 32 26" aria-hidden="true"><path d="M2 7.2 27.5 1.5l.9 4-25.5 5.7z" fill="currentColor"/><path d="M7 6 9.2 9.6M13 4.6l2.2 3.6M19 3.3l2.2 3.6M25 2l2.2 3.6" stroke="var(--stage)" stroke-width="2"/><rect x="2.5" y="11.5" width="27" height="13.5" rx="1.5" fill="currentColor"/><text x="16" y="20.4" text-anchor="middle" font-family="Figtree,sans-serif" font-weight="900" font-size="6" fill="#17121c">TAKE 2</text></svg>',
  weekend_update: '<svg viewBox="0 0 32 26" aria-hidden="true"><circle cx="10" cy="5.4" r="3.3" fill="currentColor"/><circle cx="22" cy="5.4" r="3.3" fill="currentColor"/><path d="M4.4 15c0-4.2 2.6-5.8 5.6-5.8s5.6 1.6 5.6 5.8zM16.4 15c0-4.2 2.6-5.8 5.6-5.8s5.6 1.6 5.6 5.8z" fill="currentColor"/><path d="M1.5 15.5h29l-2.4 9.5H3.9z" fill="currentColor"/><path d="M5.5 18.6h21" stroke="var(--stage)" stroke-width="1.4"/></svg>',
};
const pos = (k, big) => {
  const n = slotLabel(k);
  return `<span class="pi ${k === 'live_sketch' ? 'live' : ''} ${big ? 'big' : ''}" role="img" aria-label="${n}" title="${n}">${k === 'live_sketch' ? 'LIVE' : ICON[k]}</span>`;
};

/* ---------- data ---------- */
// Records what the site is waiting on, so a stuck page can say where it got stuck.
function stage(msg) { window.__stage = msg; const b = $('boot'); if (b) b.textContent = msg; }
async function refreshSeason() { const d = await store.loadSeason(); season = buildSeason(d.episodes, d.sketches); }
async function refreshList() { S.list = await store.listMatchups(); }
async function refreshMatchup(id) { S.md = await store.loadMatchup(id); S.mid = id; }

// Runs a game action, shows its error if it fails, then reloads what changed.
async function run(fn, okMsg) {
  if (S.busy) return;
  S.busy = true; document.body.classList.add('spin');
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    if (S.mid) await refreshMatchup(S.mid);
    await refreshList();
    return r ?? true;
  } catch (e) {
    toast(e.message || String(e));
    return false;
  } finally {
    S.busy = false; document.body.classList.remove('spin');
    render();
  }
}

/* ---------- auth ---------- */
function authView() {
  const up = S.authMode === 'signup';
  return `<div class="auth"><h1>${up ? 'Create your account' : 'Sign in'}</h1>
  <p class="sub">Draft sketch comedy cast members, set a lineup each Saturday and play your friends head to head.</p>
  ${store.mode === 'demo' ? `<p class="note demo" style="margin:0 0 16px"><b>Demo mode.</b> Accounts and games are saved only in this browser. Make up any email address.</p>` : ''}
  <section class="panel"><form class="form" id="authf">
   ${up ? `<label>Username<input type="text" id="a-user" autocomplete="username" required minlength="3" maxlength="20" pattern="[A-Za-z0-9_]{3,20}" placeholder="letters, numbers, _"></label>` : ''}
   <label>Email<input type="email" id="a-email" autocomplete="email" required></label>
   <label>Password<input type="password" id="a-pass" autocomplete="${up ? 'new-password' : 'current-password'}" required minlength="6"></label>
   ${S.authErr ? `<p class="err" role="alert">${esc(S.authErr)}</p>` : ''}
   ${S.authNote ? `<p class="note" role="status">${esc(S.authNote)}</p>` : ''}
   <button class="btn" type="submit">${up ? 'Create account' : 'Sign in'}</button>
   <p class="mut" style="margin:0">${up ? 'Already have an account?' : 'New here?'} <button type="button" class="btn ghost" data-act="authmode">${up ? 'Sign in instead' : 'Create an account'}</button></p>
  </form></section></div>`;
}
async function submitAuth() {
  const email = $('a-email').value.trim(), password = $('a-pass').value;
  S.authErr = ''; S.authNote = '';
  try {
    if (S.authMode === 'signup') {
      const r = await store.signUp({ email, password, username: $('a-user').value.trim() });
      if (r.needsConfirm) { S.authNote = 'Check your email for a confirmation link, then come back and sign in.'; S.authMode = 'signin'; render(); return; }
    } else await store.signIn({ email, password });
    S.user = await store.currentUser();
    await refreshList();
    S.loadErr = '';
  } catch (e) { if (S.user) S.loadErr = e.message; else S.authErr = e.message; }
  render();
}

/* ---------- home ---------- */
function cardFor(m) {
  const opp = S.list.profiles[otherId(m)] || 'Opponent';
  const lineups = S.list.lineups.filter(l => l.matchup_id === m.id);
  const sm = summarize(season, m, lineups, S.user.id);
  const eps = sm.eps, first = eps[0], last = eps[eps.length - 1];
  const span = m.kind === 'long' ? `${m.weeks} weeks · ${day(first.air_date)} to ${day(last.air_date)}` : `One show · ${day(first.air_date)} · Host: ${esc(first.host)}`;
  const incoming = m.status === 'invited' && m.opponent === S.user.id;
  let status = '', meta = '', right = '', acts = '', link = true;
  if (m.status === 'declined' || m.status === 'canceled') { status = `<span class="badge done">${m.status === 'declined' ? 'Declined' : 'Canceled'}</span>`; meta = m.status === 'declined' ? `${esc(opp)} declined.` : 'Invite canceled.'; link = false; }
  else if (sm.expired) { status = '<span class="badge done">Expired</span>'; meta = m.status === 'invited' ? 'The first show started before the invite was accepted.' : 'The first show started before the draft finished.'; link = m.status !== 'invited'; }
  else if (incoming) { status = '<span class="badge live">Invite</span>'; meta = `${esc(opp)} challenged you. The draft opens once you accept.`; acts = `<div class="acts"><button class="btn" data-inv="${m.id}" data-yes="1">Accept</button><button class="btn ghost" data-inv="${m.id}">Decline</button></div>`; link = false; }
  else if (m.status === 'invited') { status = '<span class="badge done">Invite sent</span>'; meta = `The draft opens once ${esc(opp)} accepts.`; acts = `<div class="acts"><button class="btn ghost" data-cancel="${m.id}">Cancel invite</button></div>`; link = false; }
  else if (m.status === 'drafting' && !draftOpen(m)) {
    const inviter = m.created_by === S.user.id;
    status = `<span class="badge live">${m.draft_starts_at ? 'Draft scheduled' : inviter ? 'Start the draft' : 'Accepted'}</span>`;
    meta = m.draft_starts_at ? `The draft opens ${localTime(m.draft_starts_at)}.` : inviter ? `${esc(opp)} accepted. Start the draft now or schedule it.` : `Waiting for ${esc(opp)} to start the draft.`;
  } else if (m.status === 'drafting') {
    const n = S.list.picks.filter(p => p.matchup_id === m.id).length;
    const second = m.first_pick === m.created_by ? m.opponent : m.created_by;
    const mine = pickerFor(n, m.first_pick, second) === S.user.id;
    status = `<span class="badge live">${mine ? 'Your pick' : 'Drafting'}</span>`;
    meta = `Snake draft, 6 cast each · pick ${n + 1} of ${TOTAL_PICKS}. ${mine ? 'You are on the clock.' : `Waiting for ${esc(opp)}.`}`;
  } else if (sm.finished) {
    status = '<span class="badge done">Final</span>';
    const r = sm.record;
    if (m.kind === 'short') { const w = sm.weeks[0]; meta = w.mine === w.theirs ? `Tied ${w.mine} to ${w.theirs}.` : `${w.mine > w.theirs ? 'You' : esc(opp)} won ${Math.max(w.mine, w.theirs)} to ${Math.min(w.mine, w.theirs)}.`; right = `${w.mine}–${w.theirs}`; }
    else { meta = `${r.w > r.l ? 'You won the matchup' : r.w < r.l ? `${esc(opp)} won the matchup` : 'The matchup ended level'} · ${r.pf} points to ${r.pa}`; right = `${r.w}–${r.l}${r.t ? '–' + r.t : ''}`; }
  } else {
    const nx = sm.next;
    if (m.kind === 'short') meta = sm.weeks[0].aired ? '' : 'Set your lineup before the show.';
    else {
      meta = (nx ? `Week ${nx.index + 1} of ${m.weeks} is next, ${day(nx.ep.air_date)}` : 'Waiting for results') +
        (sm.scored.length ? ' · ' + sm.scored.slice(-2).map(w => `Week ${w.index + 1}: you ${w.mine}, ${esc(opp)} ${w.theirs}`).join(' · ') : '');
      right = sm.scored.length ? `${sm.record.w}–${sm.record.l}${sm.record.t ? '–' + sm.record.t : ''}` : '';
    }
  }
  const inner = `<div><div class="row" style="gap:8px;margin-bottom:6px">${av(opp)}<h3>You vs ${esc(opp)}</h3>${kindBadge(m)} ${status}</div>
    <div class="meta">${span}</div>${meta ? `<div class="meta">${meta}</div>` : ''}${acts ? `<div style="margin-top:10px">${acts}</div>` : ''}</div>
    <div class="st8">${right}${link ? ' <span class="car" style="color:var(--mut)">›</span>' : ''}</div>`;
  return link ? `<a class="mcard go" href="#m/${m.id}">${inner}</a>` : `<div class="mcard">${inner}</div>`;
}

function home() {
  const open = openEpisodes(season);
  const ms = S.list.matchups;
  const rank = m => {
    const sm = summarize(season, m, [], S.user.id);
    if (m.status === 'invited' && m.opponent === S.user.id && !sm.expired) return 0;
    if (m.status === 'drafting' && !sm.expired) return 1;
    if (m.status === 'active' && !summarize(season, m, S.list.lineups.filter(l => l.matchup_id === m.id), S.user.id).finished) return 2;
    if (m.status === 'invited' && !sm.expired) return 3;
    return 4;
  };
  const groups = [[0, 'Waiting on you'], [1, 'Drafting'], [2, 'In progress'], [3, 'Invites sent'], [4, 'Finished']];
  const sorted = ms.map(m => [rank(m), m]);
  const list = ms.length ? groups.map(([g, l]) => {
    const items = sorted.filter(([r]) => r === g).map(([, m]) => cardFor(m));
    return items.length ? `<h2 class="sectlab">${l}</h2>${items.join('')}` : '';
  }).join('') : `<div class="empty"><b>No matchups yet.</b><br>Challenge a friend with the form${store.mode === 'demo' ? ', or play <b>demo_rival</b> to try it out' : ''}.</div>`;

  const maxWeeks = S.formFirst ? season.episodes.filter(e => e.episode_number >= (season.byId[S.formFirst]?.episode_number || 0)).length : open.length;
  return `<h1>Your matchups</h1><p class="sub">Head to head only. Open a matchup to see its draft, lineup and scores.</p>
  ${store.mode === 'demo' ? demoPanel() : ''}
  <div class="grid"><section class="mcards">${list}</section>
  <section class="panel"><h2>Start a matchup</h2>${open.length ? `<form class="form" id="newm">
   <label>Opponent's username<input type="text" id="m-opp" required placeholder="${store.mode === 'demo' ? 'demo_rival' : 'their username'}" value="${store.mode === 'demo' ? 'demo_rival' : ''}" autocomplete="off"></label>
   <div><b style="font-size:14px">Length</b><div class="seg" style="margin-top:6px">${[['short', 'Short term'], ['long', 'Long term']].map(([v, l]) => `<button type="button" data-mtype="${v}" aria-pressed="${S.mtype === v}">${l}</button>`).join('')}</div>
   <p class="mut" style="font-size:13px;margin:6px 0 0">${S.mtype === 'short' ? 'A draft, then one head-to-head show. Most points wins.' : 'A draft, then the same cast every week for as long as you choose, up to the rest of the season. Free agents and trades are allowed.'}</p></div>
   <label>${S.mtype === 'long' ? 'First show' : 'Show'}<select id="m-start">${open.map(e => `<option value="${e.episode_id}" ${S.formFirst === e.episode_id ? 'selected' : ''}>${day(e.air_date)} · Host: ${esc(e.host)}</option>`).join('')}</select></label>
   ${S.mtype === 'long' ? `<label>Number of weeks<select id="m-weeks">${Array.from({ length: Math.max(0, maxWeeks - 1) }, (_, i) => i + 2).map(w => `<option value="${w}" ${w === Math.min(4, maxWeeks) ? 'selected' : ''}>${w}</option>`).join('')}<option value="0">Rest of season (${maxWeeks} shows)</option></select></label>` : ''}
   ${S.formErr ? `<p class="err" role="alert">${esc(S.formErr)}</p>` : ''}
   <button class="btn" type="submit">Send invite</button>
   <p class="mut" style="font-size:13px;margin:0">Once they accept, you start the draft or schedule it. It has to finish before the first show starts.</p></form>` : '<p>The season is over. New matchups open next season.</p>'}</section></div>
  <details class="panel"><summary>How it works</summary><ul class="rules">
   <li>Every matchup is you against one friend. Start one at any point in the season.</li>
   <li>Short term: a draft, then one Saturday show. Whoever scores more wins.</li>
   <li>Long term: a draft, then you keep the same cast for the length you pick (2 weeks up to the rest of the season). Each week is its own head-to-head result.</li>
   <li>Once your friend accepts, you start the draft right away or schedule it for later. The draft is cast only, a snake draft of 6 cast members each. A coin flip decides who picks first.</li>
   <li>Each week, cast 4 of your 6 and give each one a multiplier: Cold Open, Commercial, Live Sketch or Weekend Update. Each multiplier is used once. The other 2 wait Behind the Curtain and score nothing.</li>
   <li>A starter earns 1 point for every sketch they appear in, and 2 points instead of 1 for each sketch of their assigned type. The monologue and goodnights are not sketches.</li>
   <li>Lineups lock when the live show starts at 11:29 PM ET. If you don't change your lineup, last week's carries over.</li>
   <li>In long-term matchups you can pick up free agents and trade with your opponent. Moves take effect right away and count from the next show that hasn't locked.</li></ul></details>`;
}
function demoPanel() {
  const next = season.episodes.find(e => !season.airedSet.has(e.episode_id));
  return `<section class="note demo" style="margin:0 0 20px"><div class="row" style="justify-content:space-between">
   <div><b>Demo mode.</b> Everything is saved in this browser only. Play <b>demo_rival</b>, who accepts invites and drafts instantly, or make a second account to play yourself.
   ${next ? `Shows 1 to ${season.aired.length} have aired. Simulating airs show ${next.episode_number} (${day(next.air_date)}) with made-up results.` : 'The whole season has aired.'}</div>
   <div class="row">${next ? '<button class="btn" data-act="simulate">Simulate next show</button>' : ''}<button class="btn ghost" data-act="resetdemo">Reset demo</button></div></div></section>`;
}

/* ---------- matchup shell ---------- */
const TABS = [['draft', 'Draft'], ['lineup', 'Lineup'], ['scores', 'Scores'], ['cast', 'Cast Change']];
function defaultTab(m, sm) {
  if (m.status === 'drafting' || m.status === 'invited') return 'draft';
  return sm.finished || (sm.scored.length && !sm.next) ? 'scores' : 'lineup';
}
function matchupView(tab) {
  const { matchup: m } = S.md;
  const opp = nameOf(S.md, otherId(m));
  const sm = summarize(season, m, S.md.lineups, S.user.id);
  if (!TABS.some(([k]) => k === tab) || (tab === 'cast' && m.kind !== 'long')) tab = defaultTab(m, sm);
  const head = `<a class="back" href="#home">‹ All matchups</a><div class="row" style="gap:10px;margin:6px 0 4px">${av(opp)}<h1 style="margin:0">You vs ${esc(opp)}</h1>${kindBadge(m)}</div>
   <nav class="subtabs">${TABS.filter(([k]) => k !== 'cast' || m.kind === 'long').map(([k, l]) => `<a href="#m/${m.id}/${k}" ${k === tab ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;
  let body;
  if (m.status === 'invited') body = `<section class="panel"><h2>Waiting for ${m.opponent === S.user.id ? 'you' : esc(opp)} to accept</h2><p>${m.opponent === S.user.id ? `${esc(opp)} challenged you.` : 'The draft opens once the invite is accepted.'}</p>${m.opponent === S.user.id ? `<div class="row"><button class="btn" data-inv="${m.id}" data-yes="1">Accept</button><button class="btn ghost" data-inv="${m.id}">Decline</button></div>` : ''}</section>`;
  else if (m.status === 'declined' || m.status === 'canceled') body = `<section class="panel"><h2>This matchup didn't happen</h2><p>The invite was ${m.status}.</p></section>`;
  else body = { draft, lineup, scores, cast: castChange }[tab](sm, opp);
  return { html: head + body, tab };
}

/* ---------- Draft ---------- */
function draftStart(sm, opp) {
  const m = S.md.matchup, inviter = m.created_by === S.user.id;
  const deadline = new Date(sm.eps[0].starts_at);
  const pad = n => String(n).padStart(2, '0');
  const asInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const soon = new Date(Date.now() + 60 * 60 * 1000); soon.setMinutes(0, 0, 0);
  const when = m.draft_starts_at ? `<p>The draft opens <b>${localTime(m.draft_starts_at)}</b>. A coin flip decided the order: <b>${m.first_pick === S.user.id ? 'you pick' : esc(opp) + ' picks'} first</b>.</p>` : '';
  if (!inviter) return `<section class="panel"><h2>${m.draft_starts_at ? 'Draft scheduled' : 'Waiting for the draft to start'}</h2>${when || `<p>${esc(opp)} will start the draft or schedule a time for it. This page updates on its own.</p>`}<p class="mut">The draft has to finish before the first show starts, ${lockTime(sm.eps[0])}.</p></section>`;
  return `<section class="panel" style="max-width:640px"><h2>${m.draft_starts_at ? 'Draft scheduled' : 'Start the draft'}</h2>${when || `<p>${esc(opp)} accepted. Start the draft now, or pick a time and you'll both draft then. A coin flip decides who picks first.</p>`}
   <div class="form">
    <button class="btn" data-act="draftnow">Start the draft now</button>
    <label>${m.draft_starts_at ? 'Or move it to' : 'Or schedule it for'}<input type="datetime-local" id="draft-at" value="${asInput(m.draft_starts_at && new Date(m.draft_starts_at) < deadline ? new Date(m.draft_starts_at) : soon < deadline ? soon : new Date())}" max="${asInput(deadline)}"></label>
    <button class="btn ghost" data-act="draftat">${m.draft_starts_at ? 'Reschedule' : 'Schedule the draft'}</button>
    <p class="mut" style="font-size:13px;margin:0">Times are in your time zone. The draft has to finish before the first show starts, ${lockTime(sm.eps[0])}.</p>
   </div></section>`;
}
function draft(sm, opp) {
  const { matchup: m, picks } = S.md;
  if (m.status === 'drafting' && !draftOpen(m)) return draftStart(sm, opp);
  const second = m.first_pick === m.created_by ? m.opponent : m.created_by;
  const n = picks.length, done = n >= TOTAL_PICKS;
  const up = done ? null : pickerFor(n, m.first_pick, second);
  const mine = up === S.user.id;
  const taken = new Set(picks.map(p => p.cast_name));
  const pool = season.cast.filter(c => !taken.has(c)).sort((a, b) => season.stats[b].total - season.stats[a].total);
  const cells = [];
  for (let r = 0; r < ROSTER_SIZE; r++) {
    cells.push(`<div class="rd">R${r + 1}</div>`);
    for (const who of [m.first_pick, second]) {
      const k = [2 * r, 2 * r + 1].find(i => pickerFor(i, m.first_pick, second) === who);
      const p = picks[k];
      cells.push(p ? `<div class="pk ${who === S.user.id ? 'me' : 'them'}"><b>${esc(p.cast_name)}</b><em>#${k + 1}</em></div>` : k === n ? `<div class="pk now">On the clock</div>` : `<div class="pk"><em>#${k + 1}</em></div>`);
    }
  }
  return `<p class="sub">Cast only, snake draft, 6 each · Order set by coin flip · ${done ? 'Draft complete' : `Pick ${n + 1} of ${TOTAL_PICKS} · Round ${Math.floor(n / 2) + 1}`}${sm.expired ? ' · <b class="bad">The first show started before the draft finished, so this matchup is void.</b>' : ''}</p>
  <div class="grid"><section class="panel"><h2>Board</h2><div class="board" style="grid-template-columns:52px repeat(2,minmax(0,1fr))"><div></div>${[m.first_pick, second].map((u, i) => `<div class="hd">${u === S.user.id ? 'You' : esc(opp)}<br><span class="mut" style="font-weight:500">${i ? 'Second pick' : 'First pick'}</span></div>`).join('')}${cells.join('')}</div></section>
  <section class="panel"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${done ? 'All picks in' : mine ? 'You’re up' : esc(opp) + ' is picking'}</h2>${done ? '' : `<span class="mut" style="font-size:13px">Draft closes ${lockTime(sm.eps[0].ep || sm.eps[0])}</span>`}</div>
  <p class="mut" style="margin:6px 0 10px">${done ? '' : mine ? 'Available cast, sorted by season average sketches per show.' : 'This page updates on its own when they pick.'}</p>
  <div class="avail">${done ? `<p>Both rosters are full. Head to <a href="#m/${m.id}/lineup">your lineup</a>.</p>` : pool.map(c => `<div class="ar"><div class="grow"><b>${esc(c)}</b>${newTag(c)}<div class="mut" style="font-size:13px">${castSub(c)} · ${f1(season.stats[c].total)} sketches per show</div></div><button class="btn" data-dp="${esc(c)}" ${mine && !sm.expired ? '' : 'disabled'}>Draft</button></div>`).join('')}</div></section></div>`;
}

/* ---------- Lineup ---------- */
function myRoster() { return S.md.rosters.filter(r => r.user_id === S.user.id).sort((a, b) => String(a.added_at).localeCompare(String(b.added_at))).map(r => r.cast_name); }
function lineupEpisode(sm) {
  if (S.luEp && sm.eps.some(e => e.episode_id === S.luEp)) return S.luEp;
  return (sm.next || sm.weeks[sm.weeks.length - 1]).ep.episode_id;
}
function expCalc(c, k) {
  const l = slotLabel(k), s = season.stats[c] || { total: 0, [k]: 0 }, a = s[k], o = s.total - a;
  return `<div class="ec"><div class="row" style="justify-content:space-between"><b>Expected points for ${esc(c)} with ${l} multiplier</b><span class="mut" style="font-size:13px">Tap the points again to close</span></div><table class="calc"><thead><tr><th>Category</th><th class="r">Points each</th><th class="r">Season avg</th><th class="r">Expected</th></tr></thead><tbody>
   <tr><td>Sketches in ${l}</td><td class="r num">2</td><td class="r num">${f1(a)}</td><td class="r num">${f1(2 * a)}</td></tr><tr><td>Other sketches</td><td class="r num">1</td><td class="r num">${f1(o)}</td><td class="r num">${f1(o)}</td></tr>
   <tr class="tt"><td colspan="3">Total</td><td class="r num">${f1(expectedPoints(season, c, k))}</td></tr></tbody></table></div>`;
}
function lineup(sm) {
  const m = S.md.matchup;
  if (m.status !== 'active') return `<section class="panel"><h2>Lineup opens after the draft</h2><p><a href="#m/${m.id}/draft">Go to the draft</a></p></section>`;
  const eid = lineupEpisode(sm), ep = season.byId[eid], wk = sm.weeks.find(w => w.ep.episode_id === eid);
  const locked = isLocked(season, eid);
  const roster = myRoster();
  const saved = effectiveLineup(season, S.md.lineups, S.user.id, eid);
  if (!S.lu || S.luEp !== eid) { S.luEp = eid; S.lu = { ...saved }; S.luDirty = false; }
  const lu = locked ? saved : S.lu;
  const on = SLOT_KEYS.map(k => lu[k]);
  const bench = locked ? [] : roster.filter(c => !on.includes(c));
  const chip = c => `<div class="chip"><span><b>${esc(c)}</b><small>${castSub(c)}</small></span>${locked ? '' : '<span class="swap" aria-hidden="true">⇅</span>'}</div>`;
  const list = [...new Set([...roster, ...(locked ? on : [])])];
  const mx = SLOT_KEYS.map(k => Math.max(...list.map(c => season.stats[c]?.[k] || 0))), mt = Math.max(...list.map(c => season.stats[c]?.total || 0));
  const weekPicker = m.kind === 'long' ? `<div class="wk" role="group" aria-label="Choose a week">${sm.weeks.map(w => `<button data-luep="${w.ep.episode_id}" aria-pressed="${w.ep.episode_id === eid}">Week ${w.index + 1}<small>${day(w.ep.air_date)}${w.locked ? ' · locked' : ''}</small></button>`).join('')}</div>` : '';
  return `${weekPicker}<p class="sub"><b>${m.kind === 'long' ? `Week ${wk.index + 1} lineup` : 'Lineup'}.</b> ${day(ep.air_date)} · Host: ${esc(ep.host)} · ${locked ? 'Locked when the show went live.' : `Locks ${lockTime(ep)}. Tap a name, then another, to swap.`}</p>
  <div class="grid half"><section><div class="stage"><div class="row" style="justify-content:space-between;margin:0 0 12px;position:relative"><h2 style="margin:0">Casting</h2>${S.luDirty && !locked ? '<span class="dirty">Unsaved changes</span>' : ''}</div><div class="spot"><div class="row" style="justify-content:space-between;margin-bottom:10px;position:relative"><h3 class="lab">Casted</h3><span style="color:#b9b0c4;font-size:13px">4 of your 6, one per multiplier</span></div>
   <div class="colh"><span>Sketch Multiplier</span><span>Cast Selection</span><span style="text-align:right">Expected Points</span></div>
   <div class="slots">${SLOTS.map(({ key: k, label: l }) => { const c = lu[k]; return `<div class="slot full"><div class="sl"><span>${l}</span>${pos(k)}</div><div class="bub ${S.sel === k ? 'sel' : ''}"><button class="chipb" data-slot="${k}" aria-label="Swap ${l}: ${esc(c)}">${chip(c)}</button><button class="exp num ${S.exp === k ? 'on' : ''}" data-exp="${k}" aria-expanded="${S.exp === k}" aria-label="How ${l} expected points are calculated">${f1(expectedPoints(season, c, k))}<span class="car">${S.exp === k ? '▴' : '▾'}</span></button></div></div>${S.exp === k ? expCalc(c, k) : ''}`; }).join('')}</div>
   <div class="exptot"><span>Expected total</span><b class="num">${f1(SLOT_KEYS.reduce((a, k) => a + expectedPoints(season, lu[k], k), 0))}</b></div></div>
   ${locked ? '' : `<div class="curtain"><h3 class="lab">Behind the Curtain</h3><div class="bench">${bench.map(c => `<button class="chipb ${S.sel === c ? 'sel' : ''}" data-bench="${esc(c)}" aria-label="Bench: ${esc(c)}">${chip(c)}</button>`).join('')}</div></div>`}</div></section>
  <aside class="panel"><h2>Season Averages</h2><p class="mut" style="margin:-6px 0 10px;font-size:14px">Average sketches per show in each category, plus the total, through show ${season.aired.length} of the season.</p>
   <div class="scroll"><table class="calc avg"><thead><tr><th>Cast</th>${SLOTS.map(s => `<th class="r">${s.label}</th>`).join('')}<th class="r">Total</th></tr></thead><tbody>
   ${list.sort((a, b) => (season.stats[b]?.total || 0) - (season.stats[a]?.total || 0)).map(c => { const s = season.stats[c] || {}; return `<tr><td class="nm2"><b>${esc(c).replace(' ', '<br>')}</b></td>${SLOT_KEYS.map((k, i) => `<td class="r num ${(s[k] || 0) === mx[i] ? 'hot' : ''}">${f1(s[k] || 0)}</td>`).join('')}<td class="r num ${(s.total || 0) === mt ? 'hot' : ''}"><b>${f1(s.total || 0)}</b></td></tr>`; }).join('')}</tbody></table></div>
   <p class="mut" style="font-size:13px">Highlighted cells are the highest on your roster in each column. Expected Points counts every average sketch once, then once more for the sketches matching the starter's multiplier.</p>
   ${locked ? '' : `<div class="row"><button class="btn" data-act="save" ${S.luDirty ? '' : 'disabled'}>Save lineup</button><button class="btn ghost" data-act="lreset" ${S.luDirty ? '' : 'disabled'}>Undo changes</button></div>`}</aside></div>`;
}
const isSlot = x => SLOT_KEYS.includes(x);
function place(b) {
  const a = S.sel; S.sel = null; if (a === b) return;
  const lu = S.lu, ia = isSlot(a) ? lu[a] : a, ib = isSlot(b) ? lu[b] : b;
  if (isSlot(a) && isSlot(b)) { lu[a] = ib; lu[b] = ia; } else if (isSlot(a)) lu[a] = ib; else if (isSlot(b)) lu[b] = ia; else return;
  S.luDirty = true;
}

/* ---------- Scores ---------- */
function scores(sm, opp) {
  const m = S.md.matchup;
  const airedWeeks = sm.weeks.filter(w => w.aired);
  if (m.status !== 'active' || !airedWeeks.length) {
    const first = sm.weeks.find(w => !w.aired);
    return `<section class="panel"><h2>No scores yet</h2><p>${m.status !== 'active' ? 'Scores start once the draft is done and the first show airs.' : `Scores appear here once the show airs${first ? ` on ${day(first.ep.air_date)}` : ''}.`}</p></section>`;
  }
  if (!S.scoreEp || !airedWeeks.some(w => w.ep.episode_id === S.scoreEp)) S.scoreEp = airedWeeks[airedWeeks.length - 1].ep.episode_id;
  const eid = S.scoreEp, ep = season.byId[eid], wk = sm.weeks.find(w => w.ep.episode_id === eid);
  const myLu = effectiveLineup(season, S.md.lineups, S.user.id, eid), thLu = effectiveLineup(season, S.md.lineups, otherId(m), eid);
  const me = scoreLineup(season, eid, myLu), th = scoreLineup(season, eid, thLu);
  let a = 0, b = 0; const cum = me.bySketch.map((x, i) => [a += x.tot, b += th.bySketch[i].tot]);
  const sel = S.piece != null && S.piece < me.bySketch.length ? S.piece : null;
  const mx = Math.max(1, ...me.bySketch.map(x => x.tot), ...th.bySketch.map(x => x.tot));
  const list = items => `<div class="scroll"><table class="calc"><thead><tr><th>Cast</th><th class="r">Points</th></tr></thead><tbody>${items.length ? items.map(x => `<tr><td><span class="row" style="gap:8px">${pos(x.slot)}<b>${esc(x.cast)}</b></span></td><td class="r num">${x.pts}</td></tr>`).join('') : '<tr><td colspan="2" class="mut">No starters in this sketch.</td></tr>'}<tr class="tt"><td>Total</td><td class="r num">${items.reduce((s, x) => s + x.pts, 0)}</td></tr></tbody></table></div>`;
  const side = S.castSide === 'them' ? th : me;
  const starters = side.starters.map(st => { const k = st.slot, l = slotLabel(k); return `<div class="st"><button class="sth" data-st="${k}" aria-expanded="${!!S.open[k]}"><div class="row">${pos(k, 1)}<span><b>${esc(st.cast)}</b><div class="mut" style="font-size:13px">2 points per ${SLOTS.find(s => s.key === k).lower}, 1 per other sketch</div></span></div><span class="row" style="flex-wrap:nowrap"><b class="num" style="font-size:22px">${st.points}</b><span class="mut">${S.open[k] ? '▾' : '▸'}</span></span></button>
   ${S.open[k] ? `<table class="calc"><thead><tr><th>Category</th><th class="r">Points each</th><th class="r">#</th><th class="r">Total</th></tr></thead><tbody><tr><td>Sketches in ${l}</td><td class="r num">2</td><td class="r num">${st.doubled}</td><td class="r num">${st.doubled * 2}</td></tr><tr><td>Other sketches</td><td class="r num">1</td><td class="r num">${st.singles}</td><td class="r num">${st.singles}</td></tr><tr class="tt"><td colspan="3">Total</td><td class="r num">${st.points}</td></tr></tbody></table><p class="mut" style="font-size:13px;margin:6px 0 0">Appeared in: ${st.rows.length ? st.rows.map(x => esc(x.sketch.name) + (x.pts > 1 ? ' (2x)' : '')).join(', ') : 'no sketches'}</p>` : ''}</div>`; }).join('');
  const rec = sm.record;
  const standings = m.kind === 'long' ? `<section class="panel" style="margin-bottom:20px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Week by week</h2><b class="num" style="font-size:20px">You ${rec.w}–${rec.l}${rec.t ? '–' + rec.t : ''}</b></div>
   <div class="scroll"><table class="calc"><thead><tr><th>Week</th><th>Show</th><th class="r">You</th><th class="r">${esc(opp)}</th><th class="r">Result</th></tr></thead><tbody>${sm.weeks.map(w => `<tr><td>Week ${w.index + 1}</td><td>${day(w.ep.air_date)} · ${esc(w.ep.host)}</td>${w.mine != null ? `<td class="r num">${w.mine}</td><td class="r num">${w.theirs}</td><td class="r">${w.mine > w.theirs ? '<span class="res-w">W</span>' : w.mine < w.theirs ? '<span class="res-l">L</span>' : '<span class="res-t">T</span>'}</td>` : `<td class="r mut" colspan="3">${w.locked ? 'Waiting for results' : 'Upcoming'}</td>`}</tr>`).join('')}</tbody></table></div></section>` : '';
  const weekPicker = m.kind === 'long' && airedWeeks.length > 1 ? `<div class="wk" role="group" aria-label="Choose a week">${airedWeeks.map(w => `<button data-scep="${w.ep.episode_id}" aria-pressed="${w.ep.episode_id === eid}">Week ${w.index + 1}<small>${day(w.ep.air_date)} · ${w.mine}–${w.theirs}</small></button>`).join('')}</div>` : '';
  const won = me.total > th.total ? 'You won' : me.total < th.total ? `${esc(opp)} won` : 'Tied';
  return `${standings}${weekPicker}<div style="margin-bottom:16px"><h2 style="font-size:24px;margin:0">${m.kind === 'long' ? `Week ${wk.index + 1}` : 'Final'}: You vs ${esc(opp)}</h2><p class="sub" style="margin:0">Show ${ep.episode_number} · ${day(ep.air_date)} · Host: ${esc(ep.host)} · ${won} ${Math.max(me.total, th.total)} to ${Math.min(me.total, th.total)}</p></div>
  <section class="panel" style="margin-bottom:20px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Scores by Sketch</h2><span class="row" style="font-size:13px;font-weight:600"><span class="key" style="background:var(--me)"></span>You <span class="key" style="background:var(--opp)"></span>${esc(opp)}</span></div>
   <div class="fig"><svg id="race" role="img" aria-label="Running score sketch by sketch"></svg></div>
   <div class="ro">${me.bySketch.map((x, i) => `<button class="pc ${sel === i ? 'on' : ''}" data-piece="${i}" aria-expanded="${sel === i}" title="${esc(x.sketch.name)}" style="flex:1 1 0"><span class="dv" aria-label="${esc(x.sketch.name)}: you ${x.tot}, ${esc(opp)} ${th.bySketch[i].tot}"><span class="up"><em>${x.tot ? '+' + x.tot : ''}</em><i style="height:${(x.tot / mx * 72).toFixed(1)}%"></i></span><span class="dn"><i style="height:${(th.bySketch[i].tot / mx * 72).toFixed(1)}%"></i><em>${th.bySketch[i].tot ? '+' + th.bySketch[i].tot : ''}</em></span></span></button>`).join('')}</div>
   ${sel != null ? `<div class="drop"><div class="row" style="justify-content:space-between"><h3 style="margin:0">${esc(me.bySketch[sel].sketch.name)} <span class="mut" style="font-weight:500">· ${slotLabel(me.bySketch[sel].sketch.type)}</span></h3><b class="num">You +${me.bySketch[sel].tot} · ${esc(opp)} +${th.bySketch[sel].tot} · Score ${cum[sel][0]}–${cum[sel][1]}</b></div>
   <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin-top:10px"><div><b style="color:var(--me)">You</b>${list(me.bySketch[sel].items)}</div><div><b style="color:var(--opp)">${esc(opp)}</b>${list(th.bySketch[sel].items)}</div></div></div>` : '<p class="mut" style="font-size:13px;margin:8px 0 0">Each bar lines up with its sketch on the chart above. Tap a bar to see who scored.</p>'}</section>
  <section class="panel"><div class="row" style="justify-content:space-between;margin-bottom:8px"><h2 style="margin:0">Scores by Cast</h2><div class="seg">${[['me', 'You'], ['them', esc(opp)]].map(([v, l]) => `<button data-side="${v}" aria-pressed="${S.castSide === v}">${l}</button>`).join('')}</div></div>${starters}<div class="sttot"><b>Total</b><b class="num">${side.total}</b></div></section>`;
}
let raceRO = null;
function race() {
  const s = $('race'); if (!s || !S.md || !S.scoreEp) return;
  const m = S.md.matchup, eid = S.scoreEp;
  const me = scoreLineup(season, eid, effectiveLineup(season, S.md.lineups, S.user.id, eid)).bySketch;
  const th = scoreLineup(season, eid, effectiveLineup(season, S.md.lineups, otherId(m), eid)).bySketch;
  const W = s.clientWidth, H = s.clientHeight, L = 34, R = W < 520 ? 40 : 56, T = 14, B = 26, t = me.length;
  if (!t || W < L + R + 20 || H < T + B + 20) return;
  const ser = [me, th].map(bb => { let c = 0; return bb.map((x, i) => [i + 1, c += x.tot]); });
  const ym = Math.max(10, Math.ceil(Math.max(...ser.flat().map(p => p[1])) / 5) * 5);
  const X = v => L + v / t * (W - L - R), Y = v => T + (1 - v / ym) * (H - T - B);
  const path = pts => `M${X(0)},${Y(0)}` + pts.map(p => `H${X(p[0])}V${Y(p[1])}`).join('');
  let g = '';
  for (let v = 0; v <= ym; v += 5) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" fill="var(--mut)" font-size="12">${v}</text>`;
  for (let i = 1; i < t; i++) g += `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${H - B}" stroke="var(--line)" stroke-dasharray="3 3"/>`;
  const sel = S.piece; if (sel != null && sel < t) g += `<rect x="${X(sel)}" y="${T}" width="${X(sel + 1) - X(sel)}" height="${H - T - B}" fill="var(--sf2)"/>`;
  g += `<text x="${X(0)}" y="${H - 6}" fill="var(--mut)" font-size="12">Cold open</text><text x="${X(t)}" y="${H - 6}" text-anchor="end" fill="var(--mut)" font-size="12">Last sketch</text>`;
  const cols = ['var(--me)', 'var(--opp)']; const fy = ser.map(sr => Y(sr[sr.length - 1][1]));
  if (Math.abs(fy[0] - fy[1]) < 16) { const mid = (fy[0] + fy[1]) / 2, up = fy[0] <= fy[1] ? 0 : 1; fy[up] = mid - 9; fy[1 - up] = mid + 9; }
  ser.forEach((sr, i) => { g += `<path d="${path(sr)}" fill="none" stroke="${cols[i]}" stroke-width="3" stroke-linejoin="round"/><text x="${W - R + 8}" y="${fy[i] + 4}" fill="${cols[i]}" font-size="13" font-weight="700">${sr[sr.length - 1][1]}</text>`; });
  s.innerHTML = g;
  const ro = document.querySelector('.ro'); if (ro) { ro.style.marginLeft = L + 'px'; ro.style.marginRight = R + 'px'; }
}

/* ---------- Cast Change ---------- */
function castChange(sm, opp) {
  const m = S.md.matchup;
  if (m.status !== 'active') return `<section class="panel"><h2>Cast changes open after the draft</h2></section>`;
  if (!sm.next) return `<section class="panel"><h2>No shows left</h2><p>Every show in this matchup has locked, so rosters are final.</p></section>`;
  const mine = myRoster(), theirs = S.md.rosters.filter(r => r.user_id !== S.user.id).map(r => r.cast_name);
  const taken = new Set(S.md.rosters.map(r => r.cast_name));
  const fa = season.cast.filter(c => !taken.has(c)).sort((a, b) => season.stats[b].total - season.stats[a].total);
  S.give = S.give.filter(c => mine.includes(c)); S.get = S.get.filter(c => theirs.includes(c));
  const pick = (c, arr) => `<label class="pick"><input type="checkbox" data-tp="${arr}" value="${esc(c)}" ${S[arr].includes(c) ? 'checked' : ''}><span><b>${esc(c)}</b><div class="mut" style="font-size:13px">${f1(season.stats[c]?.total || 0)} sketches per show</div></span></label>`;
  const even = S.give.length === S.get.length, any = S.give.length + S.get.length > 0;
  const pending = S.md.trades.filter(t => t.status === 'pending');
  const offers = pending.map(t => {
    const toMe = t.receiver === S.user.id;
    const youGet = toMe ? t.give : t.get, youGive = toMe ? t.get : t.give;
    return `<section class="panel" style="margin-bottom:12px;${toMe ? 'border-color:var(--red)' : ''}"><div class="row" style="justify-content:space-between"><div class="row">${av(toMe ? opp : S.user.username)}<div><b>${toMe ? `${esc(opp)} offers ${youGet.map(esc).join(' and ')}` : `You offered ${youGive.map(esc).join(' and ')}`}</b><div class="mut">${toMe ? `for your ${youGive.map(esc).join(' and ')}` : `for ${esc(opp)}'s ${youGet.map(esc).join(' and ')} · waiting for an answer`}</div></div></div>
      <div class="row">${toMe ? `<button class="btn" data-tr="${t.id}" data-yes="1">Accept</button><button class="btn ghost" data-tr="${t.id}">Decline</button>` : `<button class="btn ghost" data-tr="${t.id}">Withdraw</button>`}</div></div></section>`;
  }).join('');
  const nextEp = sm.next.ep;
  const closed = S.md.trades.filter(t => t.status === 'declined' || (t.status === 'canceled'))
    .map(t => ({ created_at: t.resolved_at || t.created_at, offer: t }));
  const log = [...S.md.moves, ...closed].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 12);
  const logLine = x => {
    if (x.offer) {
      const t = x.offer, mineOffer = t.proposer === S.user.id;
      return `<li><b>${mineOffer ? 'Your' : esc(opp) + "'s"}</b> offer of ${t.give.map(esc).join(', ')} for ${t.get.map(esc).join(', ')} was <b>${t.status === 'declined' ? 'declined' : 'canceled'}</b> <span class="mut">· ${new Date(x.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></li>`;
    }
    return `<li><b>${x.user_id === S.user.id ? 'You' : esc(opp)}</b> ${x.kind === 'trade' ? 'traded for' : 'picked up'} ${x.added.map(esc).join(', ')} <span class="mut">and gave up ${x.dropped.map(esc).join(', ')} · ${new Date(x.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></li>`;
  };
  return `<p class="sub">Long-term matchup · Rosters stay at 6 cast · Moves take effect right away and count from week ${sm.next.index + 1} (${day(nextEp.air_date)})</p>
  ${offers}
  <div class="grid"><section class="panel"><h2>Propose a trade to ${esc(opp)}</h2>
   <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px"><div><b>You give</b>${mine.map(c => pick(c, 'give')).join('')}</div><div><b>${esc(opp)} gives</b>${theirs.map(c => pick(c, 'get')).join('')}</div></div>
   <p style="margin:12px 0 10px">${!any ? '<span class="mut">Pick cast on both sides.</span>' : even ? '<span class="ok">Both rosters stay at 6.</span>' : '<span class="bad">Trade the same number each way so both rosters stay at 6.</span>'}</p><button class="btn" data-act="send" ${any && even ? '' : 'disabled'}>Send offer to ${esc(opp)}</button></section>
  <section class="panel"><h2>Free agents</h2><p class="mut" style="margin-top:-6px">Cast neither of you has, including new hires. Add one by dropping one of yours.</p>
   ${fa.length ? fa.map(c => `<div class="ar"><div class="grow"><b>${esc(c)}</b>${newTag(c)}<div class="mut" style="font-size:13px">${f1(season.stats[c].total)} sketches per show</div>
    ${S.claimFor === c ? `<div class="row" style="margin-top:8px"><select id="drop-sel" aria-label="Cast member to drop">${mine.map(d => `<option value="${esc(d)}">Drop ${esc(d)}</option>`).join('')}</select><button class="btn" data-claim="${esc(c)}">Confirm</button></div>` : ''}</div>
    ${S.claimFor === c ? `<button class="btn ghost" data-cf="${esc(c)}">Cancel</button>` : `<button class="btn ghost" data-cf="${esc(c)}">Add</button>`}</div>`).join('') : '<p class="mut">Every cast member is on a roster.</p>'}</section></div>
  ${log.length ? `<section class="panel" style="margin-top:20px"><h2>Recent moves and offers</h2><ul class="feed">${log.map(logLine).join('')}</ul></section>` : ''}`;
}

/* ---------- router and rendering ---------- */
function route() {
  const h = location.hash.slice(1);
  const m = h.match(/^m\/([\w-]+)(?:\/(\w+))?$/);
  return m ? { view: 'matchup', id: m[1], tab: m[2] || '' } : { view: 'home' };
}
let pollTimer = null;
// Shows an unexpected error on the page (with enough detail to report it) instead of leaving it blank or stuck.
function showCrash(e) {
  console.error(e);
  const msg = (e && (e.stack || e.message)) || String(e);
  const app = $('app');
  if (!app) return;
  app.innerHTML = `<div class="auth" style="max-width:720px"><h1>Something went wrong</h1><section class="panel"><p>The site hit an error. Please copy the text below and send it to whoever maintains the site.</p>
    <pre style="white-space:pre-wrap;font-size:12px;background:var(--sf2);padding:10px;border-radius:8px;max-height:260px;overflow:auto">${esc(String(msg).split('\n').slice(0, 8).join('\n'))}\nPage: ${esc(location.hash || '(home)')}</pre>
    <div class="row"><button class="btn" onclick="location.hash='';location.reload()">Go to my matchups</button></div></section></div>`;
}
addEventListener('unhandledrejection', ev => showCrash(ev.reason));
function render() {
  try { renderPage(); } catch (e) { showCrash(e); }
}
function renderPage() {
  const app = $('app');
  $('who').innerHTML = S.user ? `<span>${av(S.user.username)}</span><span class="hide-s">${esc(S.user.username)}</span><button class="btn ghost" data-act="signout">Sign out</button>` : '';
  clearInterval(pollTimer);
  if (!S.user) { app.innerHTML = authView(); return; }
  const r = route();
  if (r.view === 'home') {
    app.innerHTML = S.list ? home() : `<div class="auth"><h1>${S.loadErr ? 'Setup needs a fix' : 'Loading…'}</h1>${S.loadErr ? '' : `<p class="mut" id="boot">${esc(window.__stage || '')}</p>`}${S.loadErr ? `<section class="panel"><p class="err" role="alert">${esc(S.loadErr)}</p><p class="mut">After you fix it, reload this page.</p></section>` : ''}</div>`;
    return;
  }
  if (!S.md || S.mid !== r.id) { app.innerHTML = '<p class="loading" id="boot">Loading the matchup…</p>'; return; }
  const { html, tab } = matchupView(r.tab);
  app.innerHTML = html;
  raceRO && raceRO.disconnect();
  const rs = $('race'); if (rs) { raceRO = raceRO || new ResizeObserver(race); raceRO.observe(rs); }
  // Keep the draft and pending offers fresh while the other player acts.
  const m = S.md.matchup;
  if (m.status === 'invited' || m.status === 'drafting' || (tab === 'cast' && S.md.trades.some(t => t.status === 'pending'))) {
    pollTimer = setInterval(async () => {
      if (S.busy || document.hidden) return;
      const key = () => JSON.stringify([S.md.picks.length, S.md.matchup.status, S.md.matchup.draft_starts_at, draftOpen(S.md.matchup), S.md.trades.map(t => t.status)]);
      const before = key();
      try { await refreshMatchup(S.mid); } catch { return; }
      if (key() !== before) { await refreshList(); render(); }
    }, 4000);
  }
}
async function onRoute() {
  S.sel = null; S.exp = null; S.piece = null; S.open = {}; S.claimFor = null; S.give = []; S.get = []; S.formErr = '';
  S.luEp = null; S.lu = null; // reopen the lineup on the next show that hasn't locked
  const r = route();
  if (!S.user) return render();
  if (r.view === 'matchup' && S.mid !== r.id) { S.md = null; S.lu = null; S.luEp = null; S.scoreEp = null; render(); try { await refreshMatchup(r.id); } catch (e) { toast(e.message); location.hash = '#home'; return; } }
  if (r.view === 'home') { stage('Loading your matchups…'); await refreshList().then(() => { S.loadErr = ''; }).catch(e => { S.loadErr = e.message; }); }
  render(); scrollTo(0, 0);
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.act === 'authmode') { S.authMode = S.authMode === 'signin' ? 'signup' : 'signin'; S.authErr = ''; S.authNote = ''; render(); return; }
  if (d.act === 'signout') { await store.signOut(); S.user = null; S.list = null; S.md = null; S.mid = null; location.hash = ''; render(); return; }
  if (d.mtype) { S.mtype = d.mtype; render(); return; }
  if (d.inv) { await run(() => store.respondInvite(d.inv, !!d.yes), d.yes ? 'Invite accepted. The draft starts when the inviter opens it.' : 'Invite declined'); return; }
  if (d.cancel) { await run(() => store.cancelInvite(d.cancel), 'Invite canceled'); return; }
  if (d.act === 'simulate') { await run(async () => { const ep = await store.simulateNextShow(); await refreshSeason(); S.lu = null; S.luEp = null; S.scoreEp = null; return ep; }, 'Show simulated. Check your Scores tab.'); return; }
  if (d.act === 'resetdemo') { if (!confirm('Delete every demo account and matchup in this browser?')) return; await store.resetDemo(); await refreshSeason(); S.user = null; S.md = null; S.mid = null; location.hash = ''; render(); return; }
  if (!S.md) return;
  const m = S.md.matchup;
  if (d.act === 'draftnow') { await run(() => store.scheduleDraft(m.id, null), 'The draft is open'); return; }
  if (d.act === 'draftat') {
    const v = $('draft-at').value; if (!v) { toast('Pick a date and time'); return; }
    await run(() => store.scheduleDraft(m.id, new Date(v).toISOString()), `Draft scheduled for ${localTime(new Date(v).toISOString())}`); return;
  }
  if (d.dp) { await run(() => store.makePick(m.id, d.dp), `You drafted ${d.dp}`); return; }
  if (d.luep) { S.luEp = d.luep; S.lu = null; S.sel = null; S.exp = null; render(); return; }
  if (d.slot || d.bench) {
    if (isLocked(season, S.luEp)) { toast('This lineup is locked'); return; }
    const key = d.slot || d.bench;
    if (S.sel == null) S.sel = key; else if (!isSlot(S.sel) && d.bench) S.sel = key; else place(key);
    render(); return;
  }
  if (d.exp) { S.exp = S.exp === d.exp ? null : d.exp; render(); return; }
  if (d.act === 'save') {
    const err = validateLineup(S.lu, myRoster()); if (err) { toast(err); return; }
    const ok = await run(() => store.saveLineup(m.id, S.luEp, S.lu), 'Lineup saved');
    if (ok) { S.lu = null; render(); }
    return;
  }
  if (d.act === 'lreset') { S.lu = null; S.sel = null; S.exp = null; render(); return; }
  if (d.scep) { S.scoreEp = d.scep; S.piece = null; S.open = {}; render(); return; }
  if (d.st) { S.open[d.st] = !S.open[d.st]; render(); return; }
  if (d.side) { S.castSide = d.side; S.open = {}; render(); return; }
  if (d.piece) { const n = +d.piece; S.piece = S.piece === n ? null : n; render(); return; }
  if (d.cf) { S.claimFor = S.claimFor === d.cf ? null : d.cf; render(); return; }
  if (d.claim) { const drop = $('drop-sel').value; S.claimFor = null; S.lu = null; await run(() => store.claimFreeAgent(m.id, d.claim, drop), `Added ${d.claim}, dropped ${drop}`); return; }
  if (d.act === 'send') { const give = [...S.give], get = [...S.get]; S.give = []; S.get = []; S.lu = null; await run(() => store.proposeTrade(m.id, give, get), 'Offer sent'); return; }
  if (d.tr) {
    const tr = S.md.trades.find(x => x.id === d.tr); S.lu = null;
    await run(() => store.respondTrade(d.tr, !!d.yes), d.yes ? 'Trade accepted' : tr?.proposer === S.user.id ? 'Offer withdrawn' : 'Offer declined');
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.tp) { const arr = S[t.dataset.tp]; t.checked ? arr.push(t.value) : arr.splice(arr.indexOf(t.value), 1); render(); }
  if (t.id === 'm-start') { S.formFirst = t.value; render(); }
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'authf') return submitAuth();
  if (e.target.id === 'newm') {
    const w = $('m-weeks');
    S.formErr = '';
    const opponent = $('m-opp').value.trim();
    const id = await run(() => store.createMatchup({ opponent, kind: S.mtype, firstEpisode: $('m-start').value, weeks: w ? +w.value : 1 }), `Invite sent to ${opponent}`);
    if (id && typeof id === 'string') location.hash = `#m/${id}`;
  }
});
addEventListener('hashchange', onRoute);
addEventListener('focus', () => { if (S.user && S.mid && route().view === 'matchup') refreshMatchup(S.mid).then(render).catch(() => {}); });

/* ---------- start ---------- */
(async function start() {
  try {
    stage('Connecting…');
    store = await openStore();
    stage('Loading the season data…');
    await refreshSeason();
    stage('Checking your sign-in…');
    S.user = await store.currentUser();
    stage('Loading your matchups…');
    store.onAuthChange(async () => { S.user = await store.currentUser(); if (S.user) await refreshList(); onRoute(); });
    await onRoute();
    window.__stage = 'done';
  } catch (e) {
    console.error(e);
    $('app').innerHTML = `<div class="auth"><h1>Setup needs a fix</h1><section class="panel"><p class="err" role="alert">${esc(e.message)}</p>
      <p class="mut">After you fix it, upload the changed file to GitHub and reload this page in a minute or two. To try the game meanwhile, open <a href="?demo">demo mode</a>.</p></section></div>`;
  }
})();
