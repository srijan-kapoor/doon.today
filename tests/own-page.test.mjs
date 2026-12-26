import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createPageCheck, pageShowsEvent } from '../ingest/lib/own-page.mjs';
import { updateRedirects, redirectLines } from '../src/lib/moves.mjs';
import { mergeAndWrite, sameEvent, MISSED_RUNS_LIMIT } from '../ingest/merge.mjs';
import { LIST } from '../ingest/sources/allevents.mjs';
import { inTempDir } from './helpers.mjs';

const URL_A = 'https://allevents.in/dehradun/book-fair/80002859209631';
const URL_D = 'https://www.district.in/events/book-fair-buy-tickets';
const event = (over = {}) => ({
  id: 'fair', slug: 'book-fair', title: 'Book Fair', description: 'Books.', startAt: '2030-12-24T11:00:00+05:30', endAt: '2030-12-27T20:00:00+05:30',
  venue: { name: 'Hall', address: '', city: 'Dehradun' }, categories: ['Books'], pricing: { type: 'unknown', currency: 'INR' },
  sources: [{ provider: 'allevents', url: URL_A }], verificationStatus: 'review', curation: { status: 'published', score: 4 }, ...over
});
const page = (over = {}, url = URL_A) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Event', name: 'Book Fair', url, startDate: '2030-12-24T11:00:00+05:30', endDate: '2030-12-27T20:00:00+05:30', eventStatus: 'https://schema.org/EventScheduled', ...over })}</script>`;
const fails = (status) => async () => { const error = new Error(String(status)); error.diagnostics = { status }; throw error; };

test('a page shows an event while it is scheduled on the stored day', () => {
  assert.equal(pageShowsEvent(page(), event(), URL_A), true);
  assert.equal(pageShowsEvent(page({ eventStatus: 'EventScheduled' }), event(), URL_A), true);
  assert.equal(pageShowsEvent(page(), event({ startAt: '2030-12-26' }), URL_A), true, 'a day inside the run');
  assert.equal(pageShowsEvent(page({ startDate: '2030-12-31T13:30:00.000Z', endDate: undefined }), event({ startAt: '2030-12-31T19:00:00+05:30' }), URL_A), true, 'the same IST day');
  assert.equal(pageShowsEvent(page(), event({ startAt: '2030-12-20', occurrences: undefined, endAt: undefined }), URL_A), false, 'another date');
  assert.equal(pageShowsEvent(page({ eventStatus: 'https://schema.org/EventCancelled' }), event(), URL_A), false);
  assert.equal(pageShowsEvent(page({ eventStatus: 'EventPostponed' }), event(), URL_A), false);
  assert.equal(pageShowsEvent(page({ startDate: undefined, endDate: undefined }), event(), URL_A), false, 'no date, as District shows an event not on sale');
  const similar = page({ name: 'Another', url: `${URL_A}0` });
  assert.equal(pageShowsEvent(similar + page({ name: 'Third', url: `${URL_A}1` }), event(), URL_A), false, "similar events' blocks prove nothing");
  assert.equal(pageShowsEvent(similar, event(), URL_A), false, 'a page that forwards to another listing');
  const renamed = page({ name: 'New Name', url: 'https://allevents.in/dehradun/new-name/80002859209631' });
  assert.equal(pageShowsEvent(renamed, event(), URL_A), true, "a renamed event keeps its listing's number");
  assert.equal(pageShowsEvent(page({ url: `${URL_A}0` }), event(), URL_A), true, 'the title is enough');
  assert.equal(pageShowsEvent(page({ startDate: '2030-12-25T11:00:00+05:30' }), event(), URL_A), true, 'the dates still overlap');
  assert.equal(pageShowsEvent('<html>Just a moment...</html>', event(), URL_A), null, 'no event data says nothing');
});

test('the check tells on, gone and unknown apart', async () => {
  const check = (fetchPage, e = event()) => createPageCheck({ fetchPage, delayMs: 0 })(e);
  assert.equal(await check(async () => page()), 'on');
  assert.equal(await check(fails(404)), 'gone');
  assert.equal(await check(fails(410)), 'gone');
  assert.equal(await check(fails(403)), 'unknown');
  assert.equal(await check(async () => '<html>Just a moment...</html>'), 'unknown');
  assert.equal(await check(async () => { throw new Error('timed out'); }), 'unknown');
  const two = event({ sources: [{ provider: 'allevents', url: URL_A }, { provider: 'district', url: URL_D }] });
  assert.equal(await check(async (url) => (url === URL_D ? page({}, URL_D) : fails(410)()), two), 'on', 'any page is enough');
  const never = async () => assert.fail('no page to ask');
  assert.equal(await check(never, event({ sources: [{ provider: 'bookmyshow', url: 'https://in.bookmyshow.com/events/x/ET1' }] })), 'gone');
  assert.equal(await check(never, event({ sources: [{ provider: 'allevents', url: LIST }] })), 'gone');
});

test('a run stops asking after several unreadable pages, or its limit', async () => {
  let asked = 0;
  const refused = createPageCheck({ fetchPage: async () => { asked++; return fails(429)(); }, delayMs: 0 });
  for (let i = 0; i < 5; i++) assert.equal(await refused(event()), 'unknown');
  assert.equal(asked, 3);
  const limited = createPageCheck({ fetchPage: async () => page(), delayMs: 0, max: 1 });
  assert.deepEqual([await limited(event()), await limited(event())], ['on', 'unknown']);
});

const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const other = event({ id: 'other', slug: 'other', title: 'Other night', startAt: '2030-12-30T20:00:00+05:30', endAt: undefined, venue: { name: 'Club', city: 'Dehradun' }, sources: [{ provider: 'allevents', url: 'https://allevents.in/dehradun/other/1' }] });
const run = (options) => mergeAndWrite([{ source: 'allevents', events: [structuredClone(other)] }], options);

test('a missing event is kept while its page shows it, and removed once it does not', async (t) => {
  await inTempDir(t);
  await fs.writeFile('data/events.json', JSON.stringify([event()]));
  let answer = 'unknown', asked = 0;
  const checkPage = async () => { asked++; return answer; };
  const stored = async () => (await read('data/events.json')).find((e) => e.id === 'fair');
  for (let i = 0; i < MISSED_RUNS_LIMIT; i++) await run({ checkPage });
  assert.equal(asked, 1, 'asked only once it has been missing long enough');
  assert.equal((await stored()).missedRuns, MISSED_RUNS_LIMIT, 'unread: kept');
  answer = 'on';
  await run({ checkPage });
  assert.equal((await stored()).missedRuns, undefined, 'still on: the count starts again');
  assert.ok((await stored()).lastCheckedAt);
  answer = 'gone';
  for (let i = 0; i < MISSED_RUNS_LIMIT; i++) await run({ checkPage });
  assert.equal(await stored(), undefined);
  assert.deepEqual(await read('data/redirects.json'), {}, 'a removed event moves nowhere');
});

test('a run that says nothing about a held event leaves it', async (t) => {
  await inTempDir(t);
  await fs.writeFile('data/events.json', JSON.stringify([event({ missedRuns: MISSED_RUNS_LIMIT })]));
  await mergeAndWrite([]);
  await mergeAndWrite([{ source: 'district', events: [], complete: true }], { checkPage: async () => assert.fail('not asked') });
  assert.equal((await read('data/events.json'))[0].missedRuns, MISSED_RUNS_LIMIT);
});

test('without a page check, a missing event is removed after the usual runs', async (t) => {
  await inTempDir(t);
  await fs.writeFile('data/events.json', JSON.stringify([event()]));
  for (let i = 0; i < MISSED_RUNS_LIMIT; i++) await run();
  assert.equal((await read('data/events.json')).some((e) => e.id === 'fair'), false);
});

test('a stored event joined into another listing redirects to it', async (t) => {
  await inTempDir(t);
  const copy = event({ id: 'copy', slug: 'book-fair-dehradun' });
  await fs.writeFile('data/events.json', JSON.stringify([event(), copy]));
  await mergeAndWrite([{ source: 'allevents', events: [event()] }]);
  assert.deepEqual((await read('data/events.json')).map((e) => e.slug), ['book-fair']);
  assert.deepEqual(await read('data/redirects.json'), { 'book-fair-dehradun': 'book-fair' });
});

test('two listings of one source that each name something else stay two events', () => {
  const trek = (name, number) => event({ title: `${name} Trek 2027: 5-Day Snow Trek from Dehradun`, sources: [{ provider: 'allevents', url: `https://allevents.in/dehradun/${number}/${number}` }] });
  const kedar = trek('Kedarkantha Winter', 80003090158308);
  assert.equal(sameEvent(kedar, trek('Gulabi Kantha', 80001266109330)), false);
  assert.equal(sameEvent(kedar, trek('Kedarkantha Winter', 80001266109330)), true, 'a repeated listing is still one');
  assert.equal(sameEvent(kedar, trek('Gulabi Kantha', 80003090158308)), true, 'one listing, renamed');
  const about = 'Pour, mould and decorate your own lighter at our hands-on workshop, with every material, a guide and a warm cup of coffee included.';
  const repost = (title, number) => event({ title, description: about, sources: [{ provider: 'allevents', url: `https://allevents.in/dehradun/${number}/${number}` }] });
  assert.equal(sameEvent(repost('Craft Your Lighter', 100002003111111), repost('DIY Lighter Making', 100002003222222)), true, 'a re-post with the same description');
});

test('redirects follow a target that moves and drop out when they lead nowhere', () => {
  const kept = { old: 'mid', back: 'mid', dead: 'gone' };
  const redirects = updateRedirects({ kept, moved: [['mid', 'new']], pages: new Set(['new', 'back']) });
  assert.deepEqual(redirects, { mid: 'new', old: 'new' });
  assert.deepEqual(redirectLines(redirects), ['/events/mid/ /events/new/ 301', '/events/old/ /events/new/ 301']);
});
