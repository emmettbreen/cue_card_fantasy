import test from 'node:test';
import assert from 'node:assert/strict';
import { pickerFor, buildSeason, scoreLineup, scoreStarter, pointsFor, effectiveLineup, summarize, expectedPoints, validateLineup } from '../js/game.js';
import { EPISODES, generateEpisode, generateSeason } from '../js/synth.js';

const eps = [
  { episode_id: 'E1', episode_number: 1, air_date: '2026-10-03', starts_at: '2026-10-03T23:29:00-04:00', host: 'Host One' },
  { episode_id: 'E2', episode_number: 2, air_date: '2026-10-10', starts_at: '2026-10-10T23:29:00-04:00', host: 'Host Two' },
  { episode_id: 'E3', episode_number: 3, air_date: '2099-10-17', starts_at: '2099-10-17T23:29:00-04:00', host: 'Host Three' },
];
const row = (ep, cast, n, type, name = `S${n}`) => ({ episode_id: ep, cast_name: cast, sketch_name: name, sketch_number: n, sketch_type: type });
const sketches = [
  row('E1', 'Host One', 1, 'monologue'), row('E1', 'Ann', 1, 'monologue'),
  row('E1', 'Ann', 2, 'cold_open'), row('E1', 'Bo', 2, 'cold_open'),
  row('E1', 'Ann', 3, 'live_sketch'), row('E1', 'Cy', 3, 'live_sketch'), row('E1', 'Host One', 3, 'live_sketch'),
  row('E1', 'Bo', 4, 'commercial'), row('E1', 'Dee', 4, 'commercial'),
  row('E1', 'Cy', 5, 'weekend_update'), row('E1', 'Dee', 5, 'weekend_update'),
  row('E2', 'Ann', 1, 'live_sketch'),
];
const season = buildSeason(eps, sketches);

test('snake draft order', () => {
  const order = Array.from({ length: 12 }, (_, i) => pickerFor(i, 'A', 'B')).join('');
  assert.equal(order, 'ABBAABBAABBA');
});

test('hosts are not draftable; aired shows are the ones with rows', () => {
  assert.deepEqual(season.cast, ['Ann', 'Bo', 'Cy', 'Dee']);
  assert.deepEqual(season.aired, ['E1', 'E2']);
});

test('2 points instead of 1 for the assigned type; monologue scores nothing', () => {
  assert.equal(pointsFor('cold_open', 'cold_open'), 2);
  assert.equal(pointsFor('live_sketch', 'cold_open'), 1);
  assert.equal(pointsFor('monologue', 'cold_open'), 0);
  const ann = scoreStarter(season, 'E1', 'Ann', 'cold_open'); // cold open (2) + live sketch (1), monologue ignored
  assert.equal(ann.points, 3);
  assert.equal(ann.doubled, 1); assert.equal(ann.singles, 1);
  const lu = { cold_open: 'Ann', commercial: 'Bo', live_sketch: 'Cy', weekend_update: 'Dee' };
  // Ann 2+1, Bo 1 (cold open) + 2 (commercial), Cy 2 (live) + 1 (update), Dee 1 (commercial) + 2 (update)
  const s = scoreLineup(season, 'E1', lu);
  assert.equal(s.total, 3 + 3 + 3 + 3);
  assert.equal(s.bySketch.reduce((a, x) => a + x.tot, 0), s.total);
  assert.equal(s.bySketch.length, 4); // monologue excluded
});

test('season averages and expected points', () => {
  assert.equal(season.stats.Ann.cold_open, 0.5);
  assert.equal(season.stats.Ann.live_sketch, 1);
  assert.equal(season.stats.Ann.total, 1.5);
  assert.equal(expectedPoints(season, 'Ann', 'live_sketch'), 2.5);
});

test('lineups carry forward until a newer one is saved', () => {
  const ls = [
    { user_id: 'A', episode_id: 'E1', cold_open: 'Ann', commercial: 'Bo', live_sketch: 'Cy', weekend_update: 'Dee' },
    { user_id: 'A', episode_id: 'E3', cold_open: 'Bo', commercial: 'Ann', live_sketch: 'Cy', weekend_update: 'Dee' },
  ];
  assert.equal(effectiveLineup(season, ls, 'A', 'E2').cold_open, 'Ann');
  assert.equal(effectiveLineup(season, ls, 'A', 'E3').cold_open, 'Bo');
  assert.equal(effectiveLineup(season, ls, 'B', 'E2'), null);
});

test('matchup summary: weekly results and record', () => {
  const m = { kind: 'long', created_by: 'A', opponent: 'B', first_episode: 'E1', weeks: 3, status: 'active' };
  const ls = [
    { user_id: 'A', episode_id: 'E1', cold_open: 'Ann', commercial: 'Bo', live_sketch: 'Cy', weekend_update: 'Dee' },
    { user_id: 'B', episode_id: 'E1', cold_open: 'Dee', commercial: 'Cy', live_sketch: 'Bo', weekend_update: 'Ann' },
  ];
  const sm = summarize(season, m, ls, 'A');
  assert.equal(sm.weeks.length, 3);
  assert.equal(sm.scored.length, 2);
  assert.equal(sm.next.ep.episode_id, 'E3');
  assert.equal(sm.finished, false);
  assert.equal(sm.weeks[1].mine, 1); // E2: Ann's one live sketch, with the Cold Open multiplier
  assert.equal(sm.weeks[1].theirs, 1); // B has Ann on Weekend Update: 1 point
  assert.equal(sm.record.t, 1);
});

test('lineup validation', () => {
  const roster = ['Ann', 'Bo', 'Cy', 'Dee', 'Eve', 'Fay'];
  assert.equal(validateLineup({ cold_open: 'Ann', commercial: 'Bo', live_sketch: 'Cy', weekend_update: 'Dee' }, roster), null);
  assert.match(validateLineup({ cold_open: 'Ann', commercial: 'Ann', live_sketch: 'Cy', weekend_update: 'Dee' }, roster), /one multiplier/);
  assert.match(validateLineup({ cold_open: 'Zed', commercial: 'Bo', live_sketch: 'Cy', weekend_update: 'Dee' }, roster), /roster/);
});

test('synthetic generator is deterministic and well formed', () => {
  assert.deepEqual(generateEpisode(8), generateEpisode(8));
  const rows = generateSeason();
  const s = buildSeason(EPISODES, rows);
  assert.equal(s.aired.length, 7);
  assert.equal(s.cast.length, 18);
  assert.ok(s.cast.length >= 12, 'enough cast for a 12-pick draft');
  for (const r of rows) assert.ok(['cold_open', 'commercial', 'live_sketch', 'weekend_update', 'monologue'].includes(r.sketch_type));
  for (const id of s.aired) {
    const types = new Set(s.rowsByEp[id].map(r => r.sketch_type));
    assert.ok(types.has('cold_open') && types.has('weekend_update') && types.has('live_sketch') && types.has('commercial'));
  }
  assert.ok(!rows.some(r => r.episode_id === 'S52E01' && r.cast_name === 'Wren Castellano'), 'new hire starts mid-season');
});
