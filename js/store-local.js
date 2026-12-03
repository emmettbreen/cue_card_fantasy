// Demo backend: the same game actions as supabase/schema.sql, saved in this browser's localStorage.
// Includes a practice opponent, "demo_rival", who accepts invites, drafts and answers trades on its own.
import { buildSeason, draftOpen, isLocked, matchupEpisodes, pickerFor, TOTAL_PICKS, SLOT_KEYS, effectiveLineup, validateLineup } from './game.js?v=4';
import { generateEpisode, EPISODES } from './synth.js?v=4';

const KEY = 'cuecard-demo-v1';
const BOT = 'demo_rival';
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
const fail = msg => { throw new Error(msg); };

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

export class LocalStore {
  mode = 'demo';
  constructor() {
    this.db = JSON.parse(localStorage.getItem(KEY) || 'null') || this.fresh();
    if (!this.db.users.some(u => u.username === BOT)) this.db.users.push({ id: uid(), username: BOT, email: '', password: null });
  }
  fresh() { return { users: [], session: null, matchups: [], picks: [], rosters: [], lineups: [], trades: [], moves: [], simulated: [] }; }
  save() { localStorage.setItem(KEY, JSON.stringify(this.db)); }
  me() { return this.db.users.find(u => u.id === this.db.session) || null; }
  need() { return this.me() || fail('Sign in first'); }
  bot() { return this.db.users.find(u => u.username === BOT); }

  /* ----- season ----- */
  async loadSeason() {
    if (!this.base) {
      const get = p => fetch(p).then(r => r.ok ? r.text() : fail(`Couldn't load ${p}`)).then(parseCsv);
      const [episodes, sketches] = await Promise.all([get('data/episodes.csv'), get('data/sketches.csv')]);
      this.base = {
        episodes: episodes.map(e => ({ ...e, episode_number: +e.episode_number })),
        sketches: sketches.map(s => ({ ...s, sketch_number: +s.sketch_number })),
      };
    }
    const sims = this.db.simulated.flatMap(n => generateEpisode(n));
    const simIds = new Set(sims.map(r => r.episode_id));
    const sketches = [...this.base.sketches.filter(r => !simIds.has(r.episode_id)), ...sims];
    this.season = buildSeason(this.base.episodes, sketches);
    return { episodes: this.base.episodes, sketches };
  }
  async seasonNow() { if (!this.season) await this.loadSeason(); return this.season; }

  // Demo only: "air" the next show that hasn't aired, using the synthetic generator.
  async simulateNextShow() {
    const season = await this.seasonNow();
    const next = season.episodes.find(e => !season.airedSet.has(e.episode_id));
    if (!next) fail('The whole season has aired');
    this.db.simulated.push(next.episode_number);
    this.save(); await this.loadSeason();
    return next;
  }
  async resetDemo() { localStorage.removeItem(KEY); this.db = this.fresh(); this.db.users.push({ id: uid(), username: BOT, email: '', password: null }); this.save(); }

  /* ----- accounts ----- */
  async currentUser() { const u = this.me(); return u && { id: u.id, username: u.username }; }
  async usernameAvailable(name) { return !this.db.users.some(u => u.username === name.toLowerCase()); }
  async signUp({ email, password, username }) {
    username = username.toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) fail('Usernames are 3 to 20 letters, numbers or underscores.');
    if (!(await this.usernameAvailable(username))) fail('That username is taken.');
    if (this.db.users.some(u => u.email === email.toLowerCase())) fail('An account with that email already exists.');
    if (password.length < 6) fail('Use at least 6 characters for the password.');
    const u = { id: uid(), username, email: email.toLowerCase(), password };
    this.db.users.push(u); this.db.session = u.id; this.save();
    return { user: { id: u.id, username }, needsConfirm: false };
  }
  async signIn({ email, password }) {
    const u = this.db.users.find(x => x.email === email.toLowerCase() && x.password === password);
    if (!u) fail('Wrong email or password.');
    this.db.session = u.id; this.save();
    return { id: u.id, username: u.username };
  }
  async signOut() { this.db.session = null; this.save(); }
  onAuthChange() {}

  /* ----- reads ----- */
  profiles() { return Object.fromEntries(this.db.users.map(u => [u.id, u.username])); }
  async listMatchups() {
    const me = this.need().id;
    await this.seasonNow(); this.botAct(); this.save(); // a scheduled draft may have opened
    const matchups = this.db.matchups.filter(m => m.created_by === me || m.opponent === me).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const ids = new Set(matchups.map(m => m.id));
    return { matchups, lineups: this.db.lineups.filter(l => ids.has(l.matchup_id)), picks: this.db.picks.filter(p => ids.has(p.matchup_id)), profiles: this.profiles() };
  }
  async loadMatchup(id) {
    const me = this.need().id;
    await this.seasonNow(); this.botAct(); this.save();
    const m = this.db.matchups.find(x => x.id === id);
    if (!m || (m.created_by !== me && m.opponent !== me)) fail('Matchup not found');
    const of = t => this.db[t].filter(x => x.matchup_id === id);
    return { matchup: m, picks: of('picks').sort((a, b) => a.pick_no - b.pick_no), rosters: of('rosters'), lineups: of('lineups'), trades: of('trades'), moves: of('moves'), profiles: this.profiles() };
  }

  /* ----- helpers mirroring the SQL ----- */
  getM(id) { return this.db.matchups.find(m => m.id === id); }
  member(m, u) { if (!m || (u !== m.created_by && u !== m.opponent)) fail('Not your matchup'); }
  locked(eid) { return isLocked(this.season, eid); }
  nextOpen(m) { return matchupEpisodes(this.season, m).find(e => !this.locked(e.episode_id))?.episode_id || null; }
  isCast(name) { return this.season.cast.includes(name); }
  roster(mid, u) { return this.db.rosters.filter(r => r.matchup_id === mid && r.user_id === u).sort((a, b) => a.added_at.localeCompare(b.added_at)).map(r => r.cast_name); }
  stamp() { const t = Date.now(); this.lastT = Math.max(t, (this.lastT || 0) + 1); return new Date(this.lastT).toISOString(); }
  swapInLineups(mid, u, gone, arrived) {
    const m = this.getM(mid), nxt = this.nextOpen(m);
    if (!nxt) return;
    const num = this.season.byId[nxt].episode_number;
    if (!this.db.lineups.some(l => l.matchup_id === mid && l.user_id === u && l.episode_id === nxt)) {
      const cur = effectiveLineup(this.season, this.db.lineups.filter(l => l.matchup_id === mid), u, nxt);
      if (cur) this.db.lineups.push({ matchup_id: mid, user_id: u, episode_id: nxt, ...cur, updated_at: this.stamp() });
    }
    for (const l of this.db.lineups) {
      if (l.matchup_id !== mid || l.user_id !== u || this.season.byId[l.episode_id].episode_number < num) continue;
      for (const k of SLOT_KEYS) if (l[k] === gone) l[k] = arrived;
    }
  }
  movesOpen(m, u) {
    this.member(m, u);
    if (m.kind !== 'long') fail('Cast changes are only for long-term matchups');
    if (m.status !== 'active') fail('Cast changes open after the draft');
    if (!this.nextOpen(m)) fail('This matchup has no shows left');
  }
  async act(fn) { await this.seasonNow(); const r = fn(); this.botAct(); this.save(); return r; }

  /* ----- game actions ----- */
  createMatchup({ opponent, kind, firstEpisode, weeks }) {
    return this.act(() => {
      const me = this.need().id;
      const opp = this.db.users.find(u => u.username === opponent.trim().toLowerCase());
      if (!opp) fail(`No player named ${opponent}`);
      if (opp.id === me) fail('Pick someone other than yourself');
      const ep = this.season.byId[firstEpisode] || fail('Unknown show');
      if (this.locked(firstEpisode)) fail('That show has already started');
      const remaining = this.season.episodes.filter(e => e.episode_number >= ep.episode_number).length;
      if (kind === 'short') weeks = 1;
      else if (!weeks || weeks <= 0) weeks = remaining;
      else if (weeks < 2) fail('Long-term matchups last at least 2 weeks');
      else if (weeks > remaining) fail(`Only ${remaining} shows are left in the season`);
      const m = { id: uid(), kind, created_by: me, opponent: opp.id, first_episode: firstEpisode, weeks, status: 'invited', first_pick: null, created_at: new Date().toISOString() };
      this.db.matchups.push(m);
      return m.id;
    });
  }
  respondInvite(id, accept) {
    return this.act(() => this.respondInviteAs(this.need().id, id, accept));
  }
  respondInviteAs(u, id, accept) {
    const m = this.getM(id);
    if (!m || m.opponent !== u) fail('This invite is not yours to answer');
    if (m.status !== 'invited') fail('This invite has already been answered');
    if (accept && this.locked(m.first_episode)) fail('This invite expired when its first show started');
    m.status = accept ? 'drafting' : 'declined';
  }
  // The inviter opens the draft now (startsAt null) or at a set time; a coin flip picks who goes first.
  scheduleDraft(id, startsAt) {
    return this.act(() => {
      const m = this.getM(id);
      if (!m || m.created_by !== this.need().id) fail('Only the player who sent the invite can start the draft');
      if (m.status !== 'drafting') fail('The draft can be started once the invite is accepted');
      if (draftOpen(m)) fail('The draft has already started');
      const at = new Date(Math.max(Date.now(), startsAt ? new Date(startsAt).getTime() : 0));
      if (at >= new Date(this.season.byId[m.first_episode].starts_at)) fail('The draft has to start before the first show begins');
      m.draft_starts_at = at.toISOString();
      m.first_pick ||= Math.random() < 0.5 ? m.created_by : m.opponent;
    });
  }
  cancelInvite(id) {
    return this.act(() => {
      const m = this.getM(id);
      if (!m || m.created_by !== this.need().id || m.status !== 'invited') fail('Only a pending invite you sent can be canceled');
      m.status = 'canceled';
    });
  }
  makePick(id, cast) { return this.act(() => this.pickAs(this.need().id, id, cast)); }
  pickAs(u, id, cast) {
    const m = this.getM(id); this.member(m, u);
    if (m.status !== 'drafting') fail('The draft is not open');
    if (!draftOpen(m)) fail('The draft has not started yet');
    if (this.locked(m.first_episode)) fail('The draft closed when the first show started');
    const picks = this.db.picks.filter(p => p.matchup_id === id), n = picks.length;
    const second = m.first_pick === m.created_by ? m.opponent : m.created_by;
    if (pickerFor(n, m.first_pick, second) !== u) fail('It is not your pick');
    if (!this.isCast(cast)) fail(`${cast} is not a cast member`);
    if (picks.some(p => p.cast_name === cast)) fail(`${cast} was already drafted`);
    const t = this.stamp();
    this.db.picks.push({ matchup_id: id, pick_no: n, user_id: u, cast_name: cast, picked_at: t });
    this.db.rosters.push({ matchup_id: id, user_id: u, cast_name: cast, added_at: t });
    if (n + 1 === TOTAL_PICKS) {
      m.status = 'active';
      for (const p of [m.created_by, m.opponent]) {
        const mine = this.db.picks.filter(x => x.matchup_id === id && x.user_id === p).sort((a, b) => a.pick_no - b.pick_no).map(x => x.cast_name);
        this.db.lineups.push({ matchup_id: id, user_id: p, episode_id: m.first_episode, ...Object.fromEntries(SLOT_KEYS.map((k, i) => [k, mine[i]])), updated_at: t });
      }
    }
  }
  saveLineup(id, eid, lu) {
    return this.act(() => {
      const u = this.need().id, m = this.getM(id); this.member(m, u);
      if (m.status !== 'active') fail('Lineups open after the draft');
      if (!matchupEpisodes(this.season, m).some(e => e.episode_id === eid)) fail('That show is not part of this matchup');
      if (this.locked(eid)) fail('This lineup is locked');
      const err = validateLineup(lu, this.roster(id, u)); if (err) fail(err);
      this.db.lineups = this.db.lineups.filter(l => !(l.matchup_id === id && l.user_id === u && l.episode_id === eid));
      this.db.lineups.push({ matchup_id: id, user_id: u, episode_id: eid, ...Object.fromEntries(SLOT_KEYS.map(k => [k, lu[k]])), updated_at: this.stamp() });
    });
  }
  claimFreeAgent(id, add, drop) {
    return this.act(() => {
      const u = this.need().id, m = this.getM(id); this.movesOpen(m, u);
      if (!this.isCast(add)) fail(`${add} is not a cast member`);
      if (this.db.rosters.some(r => r.matchup_id === id && r.cast_name === add)) fail(`${add} is already on a roster`);
      const i = this.db.rosters.findIndex(r => r.matchup_id === id && r.user_id === u && r.cast_name === drop);
      if (i < 0) fail(`${drop} is not on your roster`);
      this.db.rosters.splice(i, 1);
      this.db.rosters.push({ matchup_id: id, user_id: u, cast_name: add, added_at: this.stamp() });
      this.swapInLineups(id, u, drop, add);
      this.db.moves.push({ id: uid(), matchup_id: id, user_id: u, kind: 'free_agent', added: [add], dropped: [drop], created_at: this.stamp() });
      for (const t of this.db.trades) if (t.matchup_id === id && t.status === 'pending' && (t.give.includes(drop) || t.get.includes(drop))) { t.status = 'canceled'; t.resolved_at = this.stamp(); }
    });
  }
  proposeTrade(id, give, get) {
    return this.act(() => {
      const u = this.need().id, m = this.getM(id); this.movesOpen(m, u);
      const other = m.created_by === u ? m.opponent : m.created_by;
      if (!give.length || give.length !== get.length) fail('Trade the same number each way so both rosters stay at 6');
      const mine = this.roster(id, u), theirs = this.roster(id, other);
      if (!give.every(c => mine.includes(c)) || !get.every(c => theirs.includes(c))) fail('Those cast members are not on the rosters you picked them from');
      const t = { id: uid(), matchup_id: id, proposer: u, receiver: other, give: [...give], get: [...get], status: 'pending', created_at: this.stamp(), resolved_at: null };
      this.db.trades.push(t);
      return t.id;
    });
  }
  respondTrade(tid, accept) { return this.act(() => this.respondTradeAs(this.need().id, tid, accept)); }
  respondTradeAs(u, tid, accept) {
    const t = this.db.trades.find(x => x.id === tid);
    if (!t || t.status !== 'pending') fail('This offer is no longer open');
    if (u === t.proposer && !accept) { t.status = 'canceled'; t.resolved_at = this.stamp(); return; }
    if (u !== t.receiver) fail('This offer is not yours to answer');
    if (!accept) { t.status = 'declined'; t.resolved_at = this.stamp(); return; }
    const m = this.getM(t.matchup_id); this.movesOpen(m, u);
    const pr = this.roster(m.id, t.proposer), rc = this.roster(m.id, t.receiver);
    if (!t.give.every(c => pr.includes(c)) || !t.get.every(c => rc.includes(c))) {
      t.status = 'canceled'; t.resolved_at = this.stamp(); fail('The rosters changed since this offer was made, so it was canceled');
    }
    const now = this.stamp();
    for (const r of this.db.rosters) {
      if (r.matchup_id !== m.id) continue;
      if (t.give.includes(r.cast_name)) { r.user_id = t.receiver; r.added_at = now; }
      else if (t.get.includes(r.cast_name)) { r.user_id = t.proposer; r.added_at = now; }
    }
    t.give.forEach((g, i) => { this.swapInLineups(m.id, t.proposer, g, t.get[i]); this.swapInLineups(m.id, t.receiver, t.get[i], g); });
    t.status = 'accepted'; t.resolved_at = now;
    this.db.moves.push({ id: uid(), matchup_id: m.id, user_id: t.proposer, kind: 'trade', added: t.get, dropped: t.give, created_at: now },
      { id: uid(), matchup_id: m.id, user_id: t.receiver, kind: 'trade', added: t.give, dropped: t.get, created_at: now });
    const moved = [...t.give, ...t.get];
    for (const o of this.db.trades) if (o.matchup_id === m.id && o.status === 'pending' && o.id !== tid && [...o.give, ...o.get].some(c => moved.includes(c))) { o.status = 'canceled'; o.resolved_at = now; }
  }

  /* ----- the practice opponent ----- */
  botAct() {
    const bot = this.bot(); if (!bot) return;
    const value = c => this.season.stats[c]?.total || 0;
    for (const m of this.db.matchups) {
      if (m.opponent === bot.id && m.status === 'invited' && !this.locked(m.first_episode)) this.respondInviteAs(bot.id, m.id, true);
      if (m.status === 'drafting' && draftOpen(m) && (m.created_by === bot.id || m.opponent === bot.id)) {
        const second = m.first_pick === m.created_by ? m.opponent : m.created_by;
        for (;;) {
          const n = this.db.picks.filter(p => p.matchup_id === m.id).length;
          if (n >= TOTAL_PICKS || pickerFor(n, m.first_pick, second) !== bot.id) break;
          const taken = new Set(this.db.picks.filter(p => p.matchup_id === m.id).map(p => p.cast_name));
          const best = this.season.cast.filter(c => !taken.has(c)).sort((a, b) => value(b) - value(a))[0];
          this.pickAs(bot.id, m.id, best);
        }
      }
    }
    for (const t of this.db.trades) {
      if (t.status !== 'pending' || t.receiver !== bot.id) continue;
      const gain = t.give.reduce((a, c) => a + value(c), 0) - t.get.reduce((a, c) => a + value(c), 0);
      try { this.respondTradeAs(bot.id, t.id, gain >= -0.2); } catch { /* offer went stale */ }
    }
  }
}

export { BOT, EPISODES };
