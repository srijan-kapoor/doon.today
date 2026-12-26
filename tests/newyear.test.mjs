import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { sameEvent, mergeAndWrite } from '../ingest/merge.mjs';
import { formLead } from '../ingest/lib/leads.mjs';
import { buildCuratedEvent } from '../ingest/lib/review.mjs';
import { overnightEnd } from '../src/lib/dates.mjs';
import { newYearsEveEvents } from '../src/lib/newyear.mjs';
import { inTempDir } from './helpers.mjs';

const ev = (title, venue, over = {}) => ({
  id: title + venue, slug: 'x', title, description: '', startAt: '2030-12-31T19:00:00+05:30',
  venue: { name: venue, city: 'Dehradun' }, categories: ['Music'],
  sources: [{ provider: 'allevents', url: `https://example.test/${encodeURIComponent(title + venue)}` }],
  curation: { status: 'published', score: 6 }, firstSeenAt: '2030-12-01T00:00:00Z', lastSeenAt: '2030-12-01T00:00:00Z', lastCheckedAt: '2030-12-01T00:00:00Z',
  ...over
});

test('an end after midnight written on the start date moves to the next day', () => {
  assert.equal(overnightEnd('2030-12-31T18:00:00+05:30', '2030-12-31T01:00:00+05:30'), '2031-01-01T01:00:00+05:30');
  assert.equal(overnightEnd('2030-12-31 18:00', '2030-12-31 00:00'), '2031-01-01 00:00');
  assert.equal(overnightEnd('2030-12-31T18:00:00+05:30', '2030-12-31T23:00:00+05:30'), '2030-12-31T23:00:00+05:30');
  assert.equal(overnightEnd('2030-12-31T18:00:00+05:30', '2030-12-31T16:00:00+05:30'), '2030-12-31T16:00:00+05:30', '22 hours is a typo, not a late night');
  assert.equal(overnightEnd('2030-12-31', '2030-12-31'), '2030-12-31');
});

test('the form and an approved lead both roll an after-midnight end', () => {
  const lead = formLead({ title: 'Party', date: '2030-12-31', time: '18:00', end_time: '1:00', venue: 'Hall' });
  assert.equal(lead.ends, '2031-01-01 01:00');
  const details = { title: 'Party', when: '2030-12-31 18:00', endWhen: '2030-12-31 01:00', venue: 'Hall' };
  assert.equal(buildCuratedEvent({ sources: [] }, details).endAt, '2031-01-01T01:00:00+05:30');
  assert.throws(() => buildCuratedEvent({ sources: [] }, { ...details, endWhen: '2030-12-31 16:00' }), /before it starts/);
  assert.throws(() => buildCuratedEvent({ sources: [] }, { ...details, endWhen: '2030-12-30' }), /before it starts/);
});

test('a stored after-midnight end is put right, and subscribed calendars see a change', async (t) => {
  await inTempDir(t);
  const entry = ev('Late Party', 'Hall', { endAt: '2030-12-31T01:00:00+05:30', sources: [{ provider: 'manual', url: 'https://example.test/l' }] });
  await fs.writeFile('data/events.json', JSON.stringify([entry]));
  await fs.writeFile('data/curated-events.json', JSON.stringify([entry]));
  await mergeAndWrite([]);
  const [out] = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  assert.equal(out.endAt, '2031-01-01T01:00:00+05:30');
  assert.equal(out.sequence, 1);
});

test('on New Year’s Eve, the same venue or the same party name at the same minute is one party', () => {
  assert.equal(sameEvent(ev('New Year Party in Dehradun', 'Rumours'), ev("New Year's Eve | Rumours | Dehradun", 'Rumours | Jakhan, Dehradun')), true);
  assert.equal(sameEvent(ev('Under The Sky NYE 2030', 'Ananda Resort'), ev('under the sky nye2030', 'Tapri')), true);
  assert.equal(sameEvent(ev('Under The Sky NYE 2030', 'Ananda Resort'), ev('Under the sky newyear party 2030', 'NH72 Herbertpur')), true);
});

test('other New Year parties stay separate', () => {
  assert.equal(sameEvent(ev('New Year Celebration', 'Phoenix Dehradun'), ev('New Year Party', 'Bollywood Bar Dehradun')), false);
  assert.equal(sameEvent(ev('Grand New Year Celebration', 'Regal Manor'), ev('Grand New Year Party', 'Maya Farm')), false, 'one shared word is not a name');
  assert.equal(sameEvent(ev('Under The Sky NYE', 'Ananda Resort'), ev('Under The Sky NYE', 'Tapri', { startAt: '2030-12-31T20:00:00+05:30' })), false, 'another time');
  const tenth = { startAt: '2030-01-10T19:00:00+05:30' };
  assert.equal(sameEvent(ev('New Year Party in Dehradun', 'Rumours', tenth), ev("New Year's Eve | Rumours", 'Rumours | Jakhan', tenth)), false, 'not New Year’s Eve');
});

test('a link listed for one venue comes off a stored event at another', async (t) => {
  await inTempDir(t);
  const link = { provider: 'allevents', url: 'https://example.test/rumours' };
  const phoenix = ev('New Year Celebration', 'Phoenix Dehradun', { sources: [{ provider: 'sortmyscene', url: 'https://example.test/phoenix' }, link] });
  await fs.writeFile('data/events.json', JSON.stringify([phoenix]));
  await mergeAndWrite([
    { source: 'allevents', events: [ev('New Year Party', 'Rumours, Dehradun', { sources: [link] })] },
    { source: 'sortmyscene', events: [{ ...phoenix, sources: [phoenix.sources[0]] }] }
  ]);
  const out = JSON.parse(await fs.readFile('data/events.json', 'utf8'));
  const urls = Object.fromEntries(out.map((e) => [e.venue.name, e.sources.map((s) => s.url)]));
  assert.deepEqual(urls['Phoenix Dehradun'], ['https://example.test/phoenix']);
  assert.deepEqual(urls['Rumours, Dehradun'], ['https://example.test/rumours']);
});

test('the New Year’s Eve page lists plans for the night, not every listing that day', () => {
  const list = [
    ev('NYE Bash', 'Hall'),
    ev('Cloud Builders Meetup', 'University'),
    ev('Year-End Affair', 'Deli', { description: 'Ring in the New Year with us.' }),
    ev('New Year Trek', 'Base', { startAt: '2030-12-29' }),
    ev('New Year Draft', 'Hall 2', { curation: { status: 'draft' } })
  ];
  assert.deepEqual(newYearsEveEvents(list, '2030').map((e) => e.title), ['NYE Bash', 'Year-End Affair']);
});
