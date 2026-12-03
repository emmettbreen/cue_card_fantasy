// Live backend: Supabase auth + Postgres. Every write calls a function in supabase/schema.sql,
// which checks the game rules on the server.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export class SupabaseStore {
  mode = 'live';
  constructor(url, key) {
    this.sb = createClient(url, key);
  }

  /* ----- accounts ----- */
  async currentUser() {
    const { data } = await this.sb.auth.getSession();
    const u = data.session?.user;
    if (!u) return null;
    const p = await this.sb.from('profiles').select('username').eq('id', u.id).maybeSingle();
    return { id: u.id, username: p.data?.username || u.user_metadata?.username || 'player' };
  }
  async signUp({ email, password, username }) {
    username = username.toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) throw new Error('Usernames are 3 to 20 letters, numbers or underscores.');
    if (!check(await this.sb.rpc('username_available', { name: username }))) throw new Error('That username is taken.');
    const data = check(await this.sb.auth.signUp({
      email, password,
      options: { data: { username }, emailRedirectTo: location.origin + location.pathname },
    }));
    return { user: data.user, needsConfirm: !data.session };
  }
  async signIn({ email, password }) {
    check(await this.sb.auth.signInWithPassword({ email, password }));
    return this.currentUser();
  }
  async signOut() { await this.sb.auth.signOut(); }
  onAuthChange(fn) { this.sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') fn(event); }); }

  /* ----- reads ----- */
  async all(table, cols = '*', build = q => q) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = check(await build(this.sb.from(table).select(cols)).range(from, from + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }
  async loadSeason() {
    const [episodes, sketches] = await Promise.all([
      this.all('episodes', 'episode_id,episode_number,air_date,starts_at,host'),
      this.all('sketches', 'episode_id,cast_name,sketch_name,sketch_number,sketch_type', q => q.order('id')),
    ]);
    return { episodes, sketches };
  }
  async profilesFor(ids) {
    if (!ids.length) return {};
    const rows = check(await this.sb.from('profiles').select('id,username').in('id', [...new Set(ids)]));
    return Object.fromEntries(rows.map(r => [r.id, r.username]));
  }
  async listMatchups() {
    // Row level security returns only matchups this player is in.
    const matchups = check(await this.sb.from('matchups').select('*').order('created_at', { ascending: false }));
    const ids = matchups.map(m => m.id);
    const [lineups, picks, profiles] = ids.length ? await Promise.all([
      this.all('lineups', '*', q => q.in('matchup_id', ids)),
      this.all('picks', 'matchup_id,pick_no,user_id,cast_name', q => q.in('matchup_id', ids)),
      this.profilesFor(matchups.flatMap(m => [m.created_by, m.opponent])),
    ]) : [[], [], {}];
    return { matchups, lineups, picks, profiles };
  }
  async loadMatchup(id) {
    const matchup = check(await this.sb.from('matchups').select('*').eq('id', id).maybeSingle());
    if (!matchup) throw new Error('Matchup not found');
    const of = (t, order) => this.all(t, '*', q => q.eq('matchup_id', id).order(order));
    const [picks, rosters, lineups, trades, moves, profiles] = await Promise.all([
      of('picks', 'pick_no'), of('rosters', 'added_at'), of('lineups', 'episode_id'), of('trades', 'created_at'), of('moves', 'created_at'),
      this.profilesFor([matchup.created_by, matchup.opponent]),
    ]);
    return { matchup, picks, rosters, lineups, trades, moves, profiles };
  }

  /* ----- game actions ----- */
  async rpc(fn, args) { return check(await this.sb.rpc(fn, args)); }
  createMatchup({ opponent, kind, firstEpisode, weeks }) {
    return this.rpc('create_matchup', { opponent_username: opponent, kind, first_episode: firstEpisode, weeks: weeks || 0 });
  }
  respondInvite(id, accept) { return this.rpc('respond_invite', { mid: id, accept }); }
  cancelInvite(id) { return this.rpc('cancel_invite', { mid: id }); }
  makePick(id, cast) { return this.rpc('make_pick', { mid: id, cast_member: cast }); }
  saveLineup(id, eid, lu) {
    return this.rpc('save_lineup', { mid: id, eid, co: lu.cold_open, com: lu.commercial, live: lu.live_sketch, wu: lu.weekend_update });
  }
  claimFreeAgent(id, add, drop) { return this.rpc('claim_free_agent', { mid: id, add_cast: add, drop_cast: drop }); }
  proposeTrade(id, give, get) { return this.rpc('propose_trade', { mid: id, give_cast: give, get_cast: get }); }
  respondTrade(tid, accept) { return this.rpc('respond_trade', { tid, accept }); }
}
