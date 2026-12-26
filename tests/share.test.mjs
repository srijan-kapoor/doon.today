import test from 'node:test';
import assert from 'node:assert/strict';
import { whatsappShareUrl } from '../src/lib/share.mjs';

const event = { title: 'Music & Mic: Open Night?', startAt: '2026-12-26T19:30:00+05:30', venue: { name: 'Cafe Laata', area: 'Jakhan' } };
const textOf = (e) => new URL(whatsappShareUrl(e, 'https://doon.today/events/x/')).searchParams.get('text');

test('the message carries the name, time, place and page, whatever characters the name has', () => {
  const [title, , page] = textOf(event).split('\n');
  assert.deepEqual([title, page], ['Music & Mic: Open Night?', 'https://doon.today/events/x/']);
  assert.match(textOf(event).split('\n')[1], /^Sat, 26 Dec · 7:30\s?pm · Cafe Laata · Jakhan$/);
});

test('a venue still to be announced is left out', () => {
  assert.doesNotMatch(textOf({ ...event, venue: { name: 'Venue TBA' } }), /TBA/);
});

test('an event over several days gives its first and last day, an overnight party just its start', () => {
  const when = (startAt, endAt) => textOf({ ...event, startAt, endAt }).split('\n')[1];
  assert.match(when('2026-12-24T11:00:00+05:30', '2027-01-03T23:00:00+05:30'), /^Thu, 24 Dec – Sun, 3 Jan · Cafe Laata/);
  assert.match(when('2026-12-31T20:00:00+05:30', '2027-01-01T01:00:00+05:30'), /^Thu, 31 Dec · 8:00\s?pm · /);
});
