import test from 'node:test';
import assert from 'node:assert/strict';
import { SEASONS, currentSeason } from '../src/lib/seasons.mjs';

const season = (from, until, found = [{}, {}]) => ({ from, until, href: '/x/', events: () => found });
const on = (today, seasons) => currentSeason([], today, seasons) !== null;

test('a season shows from its first day to its last', () => {
  const december = [season('12-01', '12-31')];
  assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map((day) => on(day, december)), [false, true, true, false]);
  assert.equal(currentSeason([], '2026-12-05', december).count, 2);
});

test('a season can run over the year end, or be given for one year only', () => {
  const lohri = [season('12-26', '01-13')];
  assert.deepEqual(['2026-12-25', '2026-12-26', '2027-01-13', '2027-01-14'].map((day) => on(day, lohri)), [false, true, true, false]);
  const holi = [season('2027-03-10', '2027-03-22')];
  assert.deepEqual(['2027-03-22', '2028-03-15'].map((day) => on(day, holi)), [true, false]);
});

test('a season is given today, so one over the year end can tell which year its events are in', () => {
  const asked = [];
  currentSeason([], '2026-12-28', [{ from: '12-26', until: '01-13', events: (_, today) => { asked.push(today); return []; } }]);
  assert.deepEqual(asked, ['2026-12-28']);
});

test('a season with nothing to show gives way to the next', () => {
  const seasons = [season('12-01', '12-31', []), { ...season('12-01', '12-31'), href: '/next/' }];
  assert.equal(currentSeason([], '2026-12-05', seasons).href, '/next/');
  assert.equal(currentSeason([], '2026-12-05', [seasons[0]]), null);
});

test('New Year\u2019s Eve shows in December while there are plans for it', () => {
  const party = { title: 'New Year\u2019s Eve Party', startAt: '2026-12-31T20:00:00+05:30', venue: { name: 'Hall' }, curation: { status: 'published' } };
  assert.equal(currentSeason([party], '2026-12-26', SEASONS).href, '/new-years-eve/');
  assert.equal(currentSeason([party], '2026-10-01', SEASONS), null, 'an early listing does not bring it back months ahead');
  assert.equal(currentSeason([], '2026-12-26', SEASONS), null);
});
