import test from 'node:test';
import assert from 'node:assert/strict';
import { relatedEvents } from '../src/lib/related.mjs';

const now = Date.parse('2026-12-01T00:00:00+05:30');
const ev = (slug, startAt, categories, area) => ({ id: slug, slug, title: slug, startAt, categories, venue: { name: `Venue ${slug}`, city: 'Dehradun', ...(area && { area }) } });
const slugs = (list) => list.map((e) => e.slug);

test('related events: same category and area first, then same category, then the rest, the closest in date first in each group', () => {
  const me = ev('me', '2026-12-10T19:00:00+05:30', ['Music'], 'Rajpur');
  const list = [
    ev('other-soon', '2026-12-02T10:00:00+05:30', ['Food'], 'Rajpur'),
    ev('music-elsewhere-late', '2026-12-20T19:00:00+05:30', ['Music'], 'Malsi'),
    ev('music-rajpur-late', '2026-12-25T19:00:00+05:30', ['Music', 'Food'], 'Rajpur'),
    ev('music-elsewhere-early', '2026-12-05T19:00:00+05:30', ['Music'], 'Malsi'),
    ev('music-rajpur-early', '2026-12-12T19:00:00+05:30', ['Music'], 'Rajpur'),
    ev('other-later', '2026-12-08T10:00:00+05:30', ['Comedy'])
  ];
  assert.deepEqual(slugs(relatedEvents(me, list, { limit: 6, now })), [
    'music-rajpur-early', 'music-rajpur-late', 'music-elsewhere-early', 'music-elsewhere-late', 'other-later', 'other-soon'
  ]);
});

test('related events: no more than two from one venue, and events with nothing to match on get the ones closest in date', () => {
  const at = (slug, startAt, venue, categories = ['Workshop']) => ({ ...ev(slug, startAt, categories), venue: { name: venue, city: 'Dehradun' } });
  const me = at('me', '2026-12-31T19:00:00+05:30', 'Maya Farm', ['Other']);
  const list = [
    at('pot-1', '2026-12-05T13:15:00+05:30', 'Third Wave Coffee'), at('pot-2', '2026-12-05T13:15:00+05:30', 'Third Wave Coffee'), at('pot-3', '2026-12-05T13:15:00+05:30', 'Third Wave Coffee'),
    at('nye-a', '2026-12-31T20:00:00+05:30', 'Rumours', ['Music']), at('lohri', '2027-01-13T19:00:00+05:30', 'Rumours', ['Music']), at('xmas', '2026-12-25T19:00:00+05:30', 'Ministry of Sound', ['Music'])
  ];
  assert.deepEqual(slugs(relatedEvents(me, list, { limit: 4, now })), ['nye-a', 'xmas', 'lohri', 'pot-1'],
    'closest to 31 Dec first; Rumours twice at most; a third cafe workshop only after them');
  const same = [at('a', '2026-12-12T10:00:00+05:30', 'Cafe', ['Music']), at('b', '2026-12-13T10:00:00+05:30', 'Cafe', ['Music']), at('c', '2026-12-14T10:00:00+05:30', 'Cafe', ['Music']), at('d', '2026-12-20T10:00:00+05:30', 'Hall', ['Music'])];
  assert.deepEqual(slugs(relatedEvents(ev('m', '2026-12-10T10:00:00+05:30', ['Music']), same, { now })), ['a', 'b', 'd'], 'a third event at the same cafe is skipped');
});

test('related events: spelling variants of one venue count as one venue for the cap', () => {
  const at = (slug, startAt, venue) => ({ ...ev(slug, startAt, ['Music']), venue: { name: venue, city: 'Dehradun' } });
  const list = [
    at('a', '2026-12-12T10:00:00+05:30', 'Ministry of Sound: Dehradun'), at('b', '2026-12-13T10:00:00+05:30', 'Ministry of Sound Dehradun'),
    at('c', '2026-12-14T10:00:00+05:30', 'Ministry of Sound'), at('d', '2026-12-20T10:00:00+05:30', 'Hall')
  ];
  assert.deepEqual(slugs(relatedEvents(ev('m', '2026-12-10T10:00:00+05:30', ['Music']), list, { now })), ['a', 'b', 'd']);
});

test('related events: the event itself is left out, the list is capped, and a short or empty pool is fine', () => {
  const me = ev('me', '2026-12-10T19:00:00+05:30', ['Music']);
  const pool = ['a', 'b', 'c', 'd', 'e'].map((s, i) => ev(s, `2026-12-1${i}T19:00:00+05:30`, ['Music']));
  assert.equal(relatedEvents(me, [me, ...pool], { now }).length, 4, 'four by default');
  assert.ok(!slugs(relatedEvents(me, [me, ...pool], { limit: 9, now })).includes('me'));
  assert.deepEqual(slugs(relatedEvents(me, [me, pool[0]], { now })), ['a']);
  assert.deepEqual(relatedEvents(me, [me], { now }), []);
  assert.deepEqual(relatedEvents(me, [], { now }), []);
});

test('related events: "Other" does not make two events alike, and a missing area counts for nothing', () => {
  const me = ev('me', '2026-12-10T19:00:00+05:30', ['Other']);
  const list = [ev('other-late', '2026-12-30T10:00:00+05:30', ['Other']), ev('music-early', '2026-12-03T10:00:00+05:30', ['Music'])];
  assert.deepEqual(slugs(relatedEvents(me, list, { now })), ['music-early', 'other-late'], 'ordered by closeness in date alone: both are 7 and 20 days away');
  const noArea = ev('x', '2026-12-10T19:00:00+05:30', ['Music']);
  const pool = [ev('a', '2026-12-20T19:00:00+05:30', ['Music']), ev('b', '2026-12-11T19:00:00+05:30', ['Music'])];
  assert.deepEqual(slugs(relatedEvents(noArea, pool, { now })), ['b', 'a'], 'two events without an area are not in the same area');
});

test('related events: a date-only event and a multi-session event sort by their next day', () => {
  const me = ev('me', '2026-12-10T19:00:00+05:30', ['Fitness']);
  const dateOnly = ev('walk', '2026-12-12', ['Fitness']);
  const sessions = { ...ev('series', '2026-12-02T07:00:00+05:30', ['Fitness']), occurrences: ['2026-12-02T07:00:00+05:30', '2026-12-14T07:00:00+05:30'] };
  const later = ev('later', '2026-12-13T07:00:00+05:30', ['Fitness']);
  assert.deepEqual(slugs(relatedEvents(me, [sessions, later, dateOnly], { now: Date.parse('2026-12-03T00:00:00+05:30') })), ['walk', 'later', 'series']);
});
