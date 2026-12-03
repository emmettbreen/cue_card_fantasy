// Pure game rules for Cue Card Fantasy. No DOM, no network: shared by the UI,
// the demo backend, the dataset generator and the tests.

export const ROSTER_SIZE = 6;
export const STARTERS = 4;
export const TOTAL_PICKS = ROSTER_SIZE * 2;

// The four multipliers, in lineup order. `key` is also the sketch_type value in the data.
export const SLOTS = [
  { key: 'cold_open', label: 'Cold Open', lower: 'cold open' },
  { key: 'commercial', label: 'Commercial', lower: 'commercial' },
  { key: 'live_sketch', label: 'Live Sketch', lower: 'live sketch' },
  { key: 'weekend_update', label: 'Weekend Update', lower: 'Weekend Update' },
];
export const SLOT_KEYS = SLOTS.map(s => s.key);
export const SCORING_TYPES = new Set(SLOT_KEYS); // monologue, goodnights etc. score nothing
export const slotLabel = k => (SLOTS.find(s => s.key === k) || {}).label || k;

/* ---------- Snake draft ---------- */
// pickNo is 0-based. Round 1 goes first, second; round 2 goes second, first; and so on.
export function pickerFor(pickNo, firstId, secondId) {
  const round = Math.floor(pickNo / 2), pos = pickNo % 2;
  const firstUp = round % 2 === 0 ? pos === 0 : pos === 1;
  return firstUp ? firstId : secondId;
}

// The draft opens once the inviter starts it, or at the time they scheduled.
export const draftOpen = (m, now = new Date()) => !!m.draft_starts_at && new Date(m.draft_starts_at) <= now;

/* ---------- Season ---------- */
// episodes: [{episode_id, episode_number, air_date, starts_at, host}]
// sketches: [{episode_id, cast_name, sketch_name, sketch_number, sketch_type}]
export function buildSeason(episodes, sketches) {
  const eps = [...episodes].sort((a, b) => a.episode_number - b.episode_number);
  const byId = Object.fromEntries(eps.map(e => [e.episode_id, e]));
  const hosts = new Set(eps.map(e => e.host).filter(Boolean));
  const rowsByEp = {};
  for (const r of sketches) (rowsByEp[r.episode_id] ||= []).push(r);
  const aired = eps.filter(e => rowsByEp[e.episode_id]?.length).map(e => e.episode_id);
  const airedSet = new Set(aired);
  const cast = [...new Set(sketches.map(r => r.cast_name))].filter(n => !hosts.has(n)).sort();

  // Season averages: sketches per aired show in each scoring type.
  const stats = {};
  for (const c of cast) stats[c] = { cold_open: 0, commercial: 0, live_sketch: 0, weekend_update: 0, total: 0 };
  const seen = new Set();
  for (const r of sketches) {
    if (!stats[r.cast_name] || !SCORING_TYPES.has(r.sketch_type)) continue;
    const k = `${r.episode_id}|${r.sketch_number}|${r.cast_name}`;
    if (seen.has(k)) continue; // a cast member counts once per sketch
    seen.add(k);
    stats[r.cast_name][r.sketch_type]++;
  }
  const n = Math.max(1, aired.length);
  for (const c of cast) {
    const s = stats[c];
    for (const k of SLOT_KEYS) s[k] /= n;
    s.total = SLOT_KEYS.reduce((a, k) => a + s[k], 0);
  }
  // A cast member counts as a new hire if they first appeared in the latest aired show.
  const firstEp = {};
  for (const r of sketches) {
    const num = byId[r.episode_id]?.episode_number ?? 0;
    if (firstEp[r.cast_name] == null || num < firstEp[r.cast_name]) firstEp[r.cast_name] = num;
  }
  const lastAiredNum = aired.length ? byId[aired[aired.length - 1]].episode_number : 0;
  const firstAiredNum = aired.length ? byId[aired[0]].episode_number : 0;
  const isNewHire = c => aired.length > 1 && firstEp[c] > firstAiredNum && firstEp[c] >= lastAiredNum - 1;
  const isAnchor = c => stats[c] && stats[c].weekend_update >= 0.75;

  return { episodes: eps, byId, rowsByEp, aired, airedSet, cast, stats, isNewHire, isAnchor };
}

// A show locks when it starts, or as soon as its results are in the data (whichever comes first).
export function isLocked(season, episodeId, now = new Date()) {
  const ep = season.byId[episodeId];
  if (!ep) return true;
  return season.airedSet.has(episodeId) || now >= new Date(ep.starts_at);
}

export function openEpisodes(season, now = new Date()) {
  return season.episodes.filter(e => !isLocked(season, e.episode_id, now));
}

// The shows a matchup covers: `weeks` consecutive shows starting at first_episode.
export function matchupEpisodes(season, m) {
  const i = season.episodes.findIndex(e => e.episode_id === m.first_episode);
  if (i < 0) return [];
  return season.episodes.slice(i, i + m.weeks);
}

/* ---------- Lineups ---------- */
// The lineup in force for a show: the latest one this player saved for that show or an earlier one.
export function effectiveLineup(season, lineups, userId, episodeId) {
  const num = season.byId[episodeId]?.episode_number ?? Infinity;
  let best = null, bestNum = -Infinity;
  for (const l of lineups) {
    if (l.user_id !== userId) continue;
    const n = season.byId[l.episode_id]?.episode_number ?? -Infinity;
    if (n <= num && n > bestNum) { best = l; bestNum = n; }
  }
  return best ? Object.fromEntries(SLOT_KEYS.map(k => [k, best[k]])) : null;
}

export function validateLineup(lineup, roster) {
  const names = SLOT_KEYS.map(k => lineup[k]);
  if (names.some(n => !n)) return 'Fill all four multipliers.';
  if (new Set(names).size !== names.length) return 'Each cast member can only hold one multiplier.';
  if (names.some(n => !roster.includes(n))) return 'Everyone in the lineup has to be on your roster.';
  return null;
}

// Default lineup from a roster in draft order: first four, one per multiplier.
export const defaultLineup = roster => Object.fromEntries(SLOT_KEYS.map((k, i) => [k, roster[i]]));

/* ---------- Scoring ---------- */
// One sketch per (episode, sketch_number).
export function sketchesOf(season, episodeId) {
  const map = new Map();
  for (const r of season.rowsByEp[episodeId] || []) {
    if (!map.has(r.sketch_number)) map.set(r.sketch_number, { number: r.sketch_number, name: r.sketch_name, type: r.sketch_type, cast: new Set() });
    map.get(r.sketch_number).cast.add(r.cast_name);
  }
  return [...map.values()].sort((a, b) => a.number - b.number);
}

// 1 point per sketch, 2 instead of 1 when the sketch matches the starter's multiplier.
export const pointsFor = (sketchType, slot) => !SCORING_TYPES.has(sketchType) ? 0 : sketchType === slot ? 2 : 1;

export function scoreStarter(season, episodeId, cast, slot) {
  const rows = sketchesOf(season, episodeId)
    .filter(s => SCORING_TYPES.has(s.type) && s.cast.has(cast))
    .map(s => ({ sketch: s, pts: pointsFor(s.type, slot) }));
  const doubled = rows.filter(r => r.pts === 2).length;
  return { cast, slot, rows, doubled, singles: rows.length - doubled, points: rows.reduce((a, r) => a + r.pts, 0) };
}

export function scoreLineup(season, episodeId, lineup) {
  if (!lineup) return { total: 0, starters: [], bySketch: [] };
  const starters = SLOT_KEYS.map(k => scoreStarter(season, episodeId, lineup[k], k));
  const bySketch = sketchesOf(season, episodeId).filter(s => SCORING_TYPES.has(s.type)).map(s => {
    const items = SLOT_KEYS.filter(k => s.cast.has(lineup[k])).map(k => ({ cast: lineup[k], slot: k, pts: pointsFor(s.type, k) }));
    return { sketch: s, items, tot: items.reduce((a, x) => a + x.pts, 0) };
  });
  return { total: starters.reduce((a, s) => a + s.points, 0), starters, bySketch };
}

// Expected points from season averages: every average sketch once, the matching type twice.
export const expectedPoints = (season, cast, slot) => {
  const s = season.stats[cast];
  return s ? s.total + s[slot] : 0;
};

/* ---------- Matchup summary ---------- */
// data: {matchup, lineups}. Returns per-show results and the overall state.
export function summarize(season, m, lineups, me, now = new Date()) {
  const them = m.created_by === me ? m.opponent : m.created_by;
  const eps = matchupEpisodes(season, m);
  const weeks = eps.map((e, i) => {
    const aired = season.airedSet.has(e.episode_id);
    const locked = isLocked(season, e.episode_id, now);
    const r = { ep: e, index: i, aired, locked, mine: null, theirs: null };
    if (aired && m.status === 'active') {
      r.mine = scoreLineup(season, e.episode_id, effectiveLineup(season, lineups, me, e.episode_id)).total;
      r.theirs = scoreLineup(season, e.episode_id, effectiveLineup(season, lineups, them, e.episode_id)).total;
    }
    return r;
  });
  const scored = weeks.filter(w => w.mine != null);
  const record = { w: 0, l: 0, t: 0, pf: 0, pa: 0 };
  for (const w of scored) {
    record.pf += w.mine; record.pa += w.theirs;
    if (w.mine > w.theirs) record.w++; else if (w.mine < w.theirs) record.l++; else record.t++;
  }
  const next = weeks.find(w => !w.locked) || null;
  const finished = m.status === 'active' && eps.length > 0 && weeks.every(w => w.aired);
  // Invites and drafts that miss their first show can't be played any more.
  const expired = (m.status === 'invited' || m.status === 'drafting') && eps.length > 0 && isLocked(season, eps[0].episode_id, now);
  return { them, eps, weeks, scored, record, next, finished, expired };
}

/* ---------- Synthetic data ---------- */
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
