// Synthetic season data. Every cast member, host and sketch here is invented.
// generateEpisode(n) is deterministic, so the demo's "simulate a show" and the
// dataset generator script always produce the same rows for the same show.
import { mulberry32 } from './game.js?v=3';

export const SEASON_ID = 'S52';

// [name, cold open, commercial, live sketch, weekend update desk piece, first show]
// Weights are relative chances of being cast in a sketch of that type.
const CAST = [
  ['Nora Bellweather', 6, 6, 10, 2, 1],
  ['Ozzie Kwan', 4, 2, 4, 0, 1], // Update anchor
  ['Marisol Reyes-Tate', 7, 4, 9, 3, 1],
  ['Jules Okafor', 9, 4, 8, 2, 1],
  ['Benny Lindqvist', 3, 6, 10, 1, 1],
  ['Tamsin Rhee', 3, 6, 9, 2, 1],
  ['Rafael Dunmore', 2, 4, 8, 4, 1],
  ['Pearl Achebe', 2, 8, 8, 5, 1],
  ['Gus Hollander', 1, 6, 6, 6, 1],
  ['Ivy Santangelo', 2, 7, 7, 1, 1],
  ['Lonnie Price', 1, 9, 6, 2, 1],
  ['Celeste Ward', 6, 1, 3, 0, 1], // Update anchor
  ['Mo Farrokh', 1, 3, 4, 1, 1],
  ['Dina Szabo', 3, 9, 5, 1, 1],
  ['Arturo Bell', 1, 9, 4, 1, 1],
  ['Hattie Moon', 1, 5, 5, 1, 1],
  ['Sully Grant', 1, 4, 5, 2, 1],
  ['Wren Castellano', 0, 3, 4, 1, 6], // new hire, joins at show 6
];
const ANCHORS = ['Ozzie Kwan', 'Celeste Ward'];

// The season calendar. The first 7 shows have aired in the synthetic dataset.
const SCHEDULE = [
  ['2026-10-03', 'Dana Whitlow'], ['2026-10-10', 'Marcus Oyelaran'], ['2026-10-17', 'Greta Lindahl'],
  ['2026-10-31', 'Theo Castile'], ['2026-11-07', 'Priscilla Vance'], ['2026-11-14', 'Rocco Delgado'],
  ['2026-11-21', 'Simone Archer'], ['2026-12-05', 'Morgan Feld'], ['2026-12-12', 'Desmond Hale'],
  ['2026-12-19', 'June Whitaker'], ['2027-01-16', 'Felix Navarro'], ['2027-01-23', 'Harriet Cho'],
  ['2027-01-30', 'Isaac Brandt'], ['2027-02-27', 'Lena Moreau'], ['2027-03-06', 'Owen Ashby'],
  ['2027-03-13', 'Bea Kowalczyk'], ['2027-04-03', 'Calvin Reyes'], ['2027-04-10', 'Nadia Petrov'],
  ['2027-04-17', 'Gideon Park'], ['2027-05-01', 'Tallulah Brooks'], ['2027-05-08', 'Ezra Whitfield'],
  ['2027-05-15', 'Margot Sinclair'],
];
export const AIRED_SO_FAR = 7;

// US Eastern offset for a date: daylight time from the 2nd Sunday of March to the 1st Sunday of November.
function easternOffset(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const nthSunday = (month, n) => { const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + 7 * (n - 1); };
  const dst = (m > 3 && m < 11) || (m === 3 && d >= nthSunday(3, 2)) || (m === 11 && d < nthSunday(11, 1));
  return dst ? '-04:00' : '-05:00';
}

export const EPISODES = SCHEDULE.map(([date, host], i) => ({
  episode_id: `${SEASON_ID}E${String(i + 1).padStart(2, '0')}`,
  episode_number: i + 1,
  air_date: date,
  starts_at: `${date}T23:29:00${easternOffset(date)}`, // the live show starts at 11:29 PM ET
  host,
}));

const COLD_OPENS = ['Senate hearing', 'Presidential address', 'Cable news panel', 'Town hall', 'Courtroom drama', 'Press briefing', 'Debate prep', 'Late-night call-in show', 'Cabinet meeting', 'Morning show crossover', 'Holiday address', 'Breaking news desk', 'Campaign rally', 'Diner focus group', 'Sunday talk show', 'Emergency summit', 'Royal announcement', 'Budget negotiations', 'Election night coverage', 'Congressional recess'];
const LIVE = ['HOA emergency meeting', 'Coach Brick: parent night', 'Detective Sloane', 'The Mall Psychic', 'Gas station, 3 a.m.', 'Ferry Guys meet the Twins', 'Wedding toast', 'Escape room', 'Group project', 'Dinner party', 'Airport gate change', 'Haunted B&B', 'Bowling league', 'Office secret Santa', 'Murder mystery dinner', 'Book club', 'Spelling bee finals', 'Talent show', 'Space station', 'Dentist waiting room', 'Garage sale', 'High school reunion', 'Ghost tour', 'Cooking competition', 'Science fair', 'Dog park', 'Jury duty', 'Car dealership', 'Pottery class', 'Elevator pitch', 'Bachelorette party', 'Museum night guard', 'Parent-teacher conference', 'Cruise ship talent night', 'Tech support', 'Family game night', 'Improv class', 'Moving day', 'Pirate negotiations', 'Ski lodge', 'Mattress store', 'Karaoke bar', 'Fantasy football draft', 'Game show: What\'s the Rule?', 'Cowboy saloon', 'Medieval tech support', 'Night shift nurses', 'Laundromat', 'Thanksgiving leftovers', 'Wine tasting', 'Zoo keepers', 'Ballet recital', 'Grandma\'s birthday', 'Self-checkout', 'Space camp', 'Detective Sloane returns', 'The Mall Psychic II', 'Coach Brick: tryouts', 'HOA holiday lights', 'Ferry Guys go south'];
const COMMERCIALS = ['Tax season music video', 'Snooze Gummies ad', 'Ultra-Lite Water', 'Mom Jeans 2', 'Crypto for Grandparents', 'Cereal for Adults', 'The Big Nap mattress', 'Lawyer billboard', 'Car insurance for ghosts', 'Pharmaceutical side effects', 'Mall kiosk infomercial', 'Smart fridge', 'Perfume ad', 'Fast food value menu', 'Holiday music video', 'Streaming service trailer', 'Phone plan', 'Diet soda', 'Sports drink', 'Luxury SUV'];

function pickWeighted(rng, items, weights, k) {
  const pool = items.map((x, i) => [x, weights[i]]).filter(([, w]) => w > 0);
  const out = [];
  while (out.length < k && pool.length) {
    const sum = pool.reduce((a, [, w]) => a + w, 0);
    let r = rng() * sum, i = 0;
    for (; i < pool.length - 1; i++) { r -= pool[i][1]; if (r <= 0) break; }
    out.push(pool[i][0]); pool.splice(i, 1);
  }
  return out;
}
const pickOne = (rng, list, used) => {
  const free = list.filter(x => !used.has(x));
  const x = free[Math.floor(rng() * free.length)] ?? list[Math.floor(rng() * list.length)];
  used.add(x); return x;
};
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

// Rows for one show, in the dataset's format.
export function generateEpisode(n) {
  const ep = EPISODES[n - 1];
  if (!ep) throw new Error(`No show ${n} in the schedule`);
  const rng = mulberry32(5200 + n * 7919);
  const active = CAST.filter(c => c[5] <= n);
  const names = active.map(c => c[0]);
  const w = col => active.map(c => c[col] * (0.6 + rng() * 0.8)); // a little week-to-week variety
  const used = new Set();
  const sketches = [];
  const add = (type, name, cast, host) => sketches.push({ type, name, cast: host ? [...cast, ep.host] : cast });

  add('cold_open', pickOne(rng, COLD_OPENS, used), pickWeighted(rng, names, w(1), int(rng, 3, 5)), rng() < 0.25);
  add('monologue', 'Monologue', rng() < 0.3 ? pickWeighted(rng, names, w(3), 1) : [], true);
  const live = int(rng, 6, 8), comms = int(rng, 1, 2);
  const order = [];
  for (let i = 0; i < live; i++) order.push('live_sketch');
  for (let i = 0; i < comms; i++) order.splice(int(rng, 0, order.length), 0, 'commercial');
  order.splice(Math.min(order.length, int(rng, 4, 5)), 0, 'weekend_update');
  for (const t of order) {
    if (t === 'live_sketch') add(t, pickOne(rng, LIVE, used), pickWeighted(rng, names, w(3), int(rng, 2, 5)), rng() < 0.85);
    else if (t === 'commercial') add(t, pickOne(rng, COMMERCIALS, used), pickWeighted(rng, names, w(2), int(rng, 2, 4)), rng() < 0.6);
    else {
      const guests = pickWeighted(rng, names.filter(x => !ANCHORS.includes(x)), w(4).filter((_, i) => !ANCHORS.includes(names[i])), int(rng, 1, 2));
      add(t, 'Weekend Update', [...ANCHORS, ...guests], false);
    }
  }
  const rows = [];
  sketches.forEach((s, i) => {
    for (const c of s.cast) rows.push({ episode_id: ep.episode_id, cast_name: c, sketch_name: s.name, sketch_number: i + 1, sketch_type: s.type });
  });
  return rows;
}

export const generateSeason = (through = AIRED_SO_FAR) => Array.from({ length: through }, (_, i) => generateEpisode(i + 1)).flat();
