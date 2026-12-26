import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { API, fetchSortMyScene, istTime, toEvent } from '../ingest/sources/sortmyscene.mjs';
import { mergeAndWrite } from '../ingest/merge.mjs';
import { pastEvents } from '../ingest/lib/past.mjs';
import { inTempDir } from './helpers.mjs';
import { isCommunityEvent } from '../src/lib/community.mjs';
import { stableId, withCurrentLinks, eventPassesGeo } from '../ingest/lib/utils.mjs';

// The shape of one listed event, as the endpoint gives it.
const listed = (over = {}) => ({
  _id: '6ae8315cfeb5014936bd8df9', currency: 'INR', event_category: ['Bollywood', 'House'], displayEvent: true,
  event_name: 'Diwali Night', club: 'Romeo Lane - DEHRADUN', location: 'Dehradun', event_url: 'diwali-night-nov-06-2026',
  rawStartTime: Date.parse('2026-11-06T18:00:00+05:30'), rawEndTime: Date.parse('2026-11-06T23:30:00+05:30'),
  l_price: 399, priceLabel: 'From ₹399', ...over
});
const page = (events, hasMore = false) => JSON.stringify({ events, pastEvents: [], hasMore });
// No event page is read for real in tests.
const noPage = { fetchEventPage: async (url) => eventPage(url, {}), delayMs: 0, stored: [] };
// An event's own page, as far as the reader looks at it.
const eventPage = (url, location) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Event', url, location })}</script>`;

test('a listed event becomes an aggregator listing, not a community pick', () => {
  const e = toEvent(listed());
  assert.equal(e.startAt, '2026-11-06T18:00:00+05:30');
  assert.equal(e.endAt, '2026-11-06T23:30:00+05:30');
  assert.equal(e.venue.name, 'Romeo Lane', 'the city suffix is left off the venue');
  assert.deepEqual(e.pricing, { type: 'paid', minPrice: 399, currency: 'INR' });
  assert.deepEqual(e.categories, ['Music'], 'a party with music genres is a music night');
  assert.equal(e.description, '', 'no made-up description to replace a fuller copy');
  assert.equal(e.sources[0].url, 'https://sortmyscene.com/event/diwali-night-nov-06-2026');
  assert.equal(e.id, stableId('sortmyscene', 'https://sortmyscene.com/events/diwali-night-nov-06-2026', listed().rawStartTime), 'the id it had before the link was corrected');
  assert.equal(isCommunityEvent(e), false);
  assert.equal(istTime(Date.parse('2026-11-06T20:00:00Z')), '2026-11-07T01:30:00+05:30');
});

test('free, RSVP and hidden or out-of-town listings', () => {
  assert.equal(toEvent(listed({ priceLabel: 'Free', l_price: 0 })).pricing.type, 'free');
  assert.equal(toEvent(listed({ priceLabel: 'RSVP', l_price: 0 })).pricing.type, 'unknown');
  assert.equal(toEvent(listed({ event_name: 'Mall Run', event_category: [] })).categories.includes('Music'), false);
  assert.equal(toEvent(listed({ displayEvent: false })), null);
  assert.equal(toEvent(listed({ location: 'Chandigarh' })), null);
  assert.equal(toEvent(listed({ club: '' })).venue.name, 'Venue TBA');
});

test('every page of the list is read', async () => {
  const asked = [];
  const fetchPage = async (url) => { asked.push(url); return url.includes('page=0') ? page([listed()], true) : page([listed({ event_url: 'b', _id: 'b' })]); };
  const r = await fetchSortMyScene({ fetchPage, ...noPage });
  assert.equal(asked[0], `${API}?page=0&city=Dehradun`);
  assert.deepEqual([asked.length, r.events.length, r.complete, r.partial], [2, 2, true, false]);
});

test('the venue address and map position come from the event page', async () => {
  const url = 'https://sortmyscene.com/event/diwali-night-nov-06-2026';
  const location = { name: 'Romeo Lane', address: { streetAddress: '5th Floor, Rajpur Rd, Dehradun 248009' }, geo: { latitude: 30.3730102, longitude: 78.0790007 } };
  const asked = [];
  const read = (fetchEventPage, over = {}) => fetchSortMyScene({ fetchPage: async () => page([listed(over)]), fetchEventPage, delayMs: 0, stored: [] });
  const r = await read(async (u) => { asked.push(u); return eventPage(url, location); });
  assert.deepEqual(asked, [url]);
  assert.equal(r.events[0].venue.address, '5th Floor, Rajpur Rd, Dehradun 248009');
  assert.deepEqual(r.events[0].venue.geo, { lat: 30.37301, lng: 78.079 });
  assert.equal(r.diagnostics.addressesFound, 1);

  const away = await read(async () => eventPage(url, { ...location, geo: { latitude: 28.6, longitude: 77.2 } }));
  assert.equal(away.events[0].venue.geo, undefined, 'a pin outside Dehradun is dropped');
  const other = await read(async () => eventPage(`${url}-2`, location));
  assert.equal(other.events[0].venue.address, '', "another event's block is ignored");
  const refused = await read(async () => { throw new Error('403'); });
  assert.deepEqual([refused.events.length, refused.events[0].venue.address, refused.diagnostics.eventPagesFailed], [1, '', 1], 'the event stays as listed');
  let lookedUp = 0;
  await read(async () => { lookedUp++; return eventPage(url, location); }, { venueReveal: true });
  assert.equal(lookedUp, 0, 'a venue still to be revealed is not looked up');
});

test('a page address never takes an event out of the area', async () => {
  const url = 'https://sortmyscene.com/event/diwali-night-nov-06-2026';
  const read = async (streetAddress, geo) => (await fetchSortMyScene({
    fetchPage: async () => page([listed()]), fetchEventPage: async () => eventPage(url, { address: { streetAddress }, ...(geo && { geo }) }), delayMs: 0, stored: []
  })).events[0];
  const pin = { latitude: 30.358908, longitude: 78.1404448 };
  const edge = await read('Maldevta Road, Kheri Mansingh, Uttarakhand 249145, India', pin);
  assert.equal(edge.venue.address, 'Maldevta Road, Kheri Mansingh, Uttarakhand, India');
  assert.equal(eventPassesGeo(edge), true);
  const plot = await read('Plot 123456, Maldevta Road, Kheri Mansingh, Uttarakhand 249145', pin);
  assert.equal(plot.venue.address, 'Plot 123456, Maldevta Road, Kheri Mansingh, Uttarakhand', 'only the PIN comes off');
  const away = await read('Connaught Place, New Delhi 110001');
  assert.deepEqual([away.venue.address, eventPassesGeo(away)], ['', true]);
});

test('event pages stop being asked for after several failures in a row', async () => {
  let asked = 0;
  const events = [1, 2, 3, 4, 5].map((n) => listed({ _id: `e${n}`, event_url: `e${n}` }));
  const r = await fetchSortMyScene({ fetchPage: async () => page(events), fetchEventPage: async () => { asked++; throw new Error('403'); }, delayMs: 0, stored: [] });
  assert.deepEqual([asked, r.events.length, r.diagnostics.eventPageError], [3, 5, '403']);
});

const next = { event_url: 'diwali-night-nov-06-2030', rawStartTime: Date.parse('2030-11-06T18:00:00+05:30'), rawEndTime: Date.parse('2030-11-06T23:30:00+05:30') };
const nextUrl = `https://sortmyscene.com/event/${next.event_url}`;
const sudhowala = { address: { streetAddress: 'Sai Tower, Sudhowala, Dehradun 248015' }, geo: { latitude: 30.3455, longitude: 77.9382 } };
const unreadable = async () => { throw new Error('403'); };
const reads = (location) => async () => eventPage(nextUrl, location);
// The same party as another source lists it.
const listedElsewhere = (address, over = {}) => ({ ...toEvent(listed(next)), id: 'ae', venue: { name: 'Romeo Lane', address, city: 'Dehradun' }, sources: [{ provider: 'allevents', url: 'https://allevents.in/dehradun/diwali/1' }], curation: { status: 'published', score: 4 }, ...over });
const runs = (t) => async (fetchEventPage, { address = 'Sudhowala', listing = {}, others = [] } = {}) => {
  const mine = await fetchSortMyScene({ fetchPage: async () => page([listed({ ...next, ...listing })]), fetchEventPage, delayMs: 0 });
  await mergeAndWrite([...(address ? [{ source: 'allevents', events: [listedElsewhere(address)] }] : []), ...others, mine]);
  return JSON.parse(await fs.readFile('data/events.json', 'utf8'))[0];
};
const shown = (e) => [e.venue.address, e.venue.geo, e.sequence || 0];

test('an unread page keeps what the page gave, through the merge', async (t) => {
  await inTempDir(t);
  const run = runs(t);
  const read = await run(reads(sudhowala));
  for (const fetchEventPage of [unreadable, reads(sudhowala), unreadable, unreadable]) assert.deepEqual(shown(await run(fetchEventPage)), shown(read));
  const moved = await run(unreadable, { listing: { club: 'Another Hall' } });
  assert.notEqual(moved.venue.address, read.venue.address, 'a moved event does not keep the old address');
});

test('a rescheduled event with a new link keeps its latest page answer', async (t) => {
  await inTempDir(t);
  const run = runs(t);
  const at = (streetAddress) => ({ address: { streetAddress } });
  await run(reads(at('Old Lane, Rajpur Road')), { address: '' });
  const listing = { event_url: 'diwali-night-nov-07-2030' };
  const moved = `https://sortmyscene.com/event/${listing.event_url}`;
  const read = await run(async () => eventPage(moved, at('New Lane, Jakhan')), { address: '', listing });
  const unread = await run(unreadable, { address: '', listing });
  assert.deepEqual([unread.venue.address, unread.sequence], [read.venue.address, read.sequence]);
});

test('a page with no event data was not read, and a relative link still matches', async () => {
  const read = async (html) => fetchSortMyScene({ fetchPage: async () => page([listed()]), fetchEventPage: async () => html, delayMs: 0, stored: [] });
  const challenge = await read('<html>Just a moment...</html>');
  assert.equal(challenge.diagnostics.eventPagesFailed, 1);
  const relative = await read(eventPage('/event/diwali-night-nov-06-2026', { address: { streetAddress: 'Rajpur Road' } }));
  assert.equal(relative.events[0].venue.address, 'Rajpur Road');
});

test('a hand-checked name for the venue does not make the address flip', async (t) => {
  await inTempDir(t);
  const run = runs(t);
  const checked = { source: 'manual', events: [listedElsewhere('', { id: 'm', venue: { name: 'Romeo Lane Dehradun', address: '', city: 'Dehradun' }, sources: [{ provider: 'manual', url: 'https://example.test/1' }] })] };
  const options = { others: [checked] };
  const read = await run(reads(sudhowala), options);
  for (const fetchEventPage of [unreadable, reads(sudhowala), unreadable]) assert.deepEqual(shown(await run(fetchEventPage, options)), shown(read));
});

test("another source's address is never frozen by a page that isn't read", async (t) => {
  await inTempDir(t);
  const run = runs(t);
  await run(unreadable, { address: 'Old Road, Jakhan' });
  assert.equal((await run(unreadable, { address: 'New Road, Malsi' })).venue.address, 'New Road, Malsi');
});

test('a fresh pin wins, and a pin with no address is kept', async (t) => {
  await inTempDir(t);
  const run = runs(t);
  const pinOnly = (latitude) => reads({ geo: { latitude, longitude: 77.9382 } });
  await run(pinOnly(30.3455), { address: '' });
  assert.deepEqual((await run(unreadable, { address: '' })).venue.geo, { lat: 30.3455, lng: 77.9382 });
  assert.deepEqual((await run(pinOnly(30.35), { address: '' })).venue.geo, { lat: 30.35, lng: 77.9382 });
});

test('an address that only names the city is not used, and no punctuation is left by the PIN', async () => {
  const url = 'https://sortmyscene.com/event/diwali-night-nov-06-2026';
  const read = async (streetAddress) => (await fetchSortMyScene({
    fetchPage: async () => page([listed()]), delayMs: 0, stored: [],
    fetchEventPage: async () => eventPage(url, { address: { streetAddress }, geo: { latitude: 30.358908, longitude: 78.1404448 } })
  })).events[0].venue.address;
  assert.equal(await read('Dehradun, Uttarakhand 248001, India'), '');
  assert.equal(await read('Kheri Mansingh, Uttarakhand, 249145, India'), 'Kheri Mansingh, Uttarakhand, India');
  assert.equal(await read('Kheri Mansingh, Uttarakhand - 249145'), 'Kheri Mansingh, Uttarakhand');
});

test('a party named after another city is listed at a checked venue, stays listed, and keeps its page after it ends', async (t) => {
  await inTempDir(t);
  const venues = [{ name: 'Romeo Lane', match: ['romeo lane'], area: 'Rajpur Road' }];
  await fs.writeFile('data/venues.json', JSON.stringify(venues));
  const party = listed({ event_name: 'Dubai to Doon', rawStartTime: Date.parse('2030-12-31T19:30:00+05:30'), rawEndTime: Date.parse('2030-12-31T23:30:00+05:30') });
  const url = 'https://sortmyscene.com/event/diwali-night-nov-06-2026';
  const run = async (fetchEventPage) => {
    const mine = await fetchSortMyScene({ fetchPage: async () => page([party]), fetchEventPage, delayMs: 0 });
    await mergeAndWrite([mine]);
    return { mine, events: JSON.parse(await fs.readFile('data/events.json', 'utf8')) };
  };
  const first = await run(async () => eventPage(url, { address: { streetAddress: 'Rajpur Road' } }));
  assert.equal(first.events[0]?.venue.address, 'Rajpur Road');
  assert.equal(first.mine.diagnostics.leftOutByArea, undefined);
  assert.equal((await run(async () => { throw new Error('403'); })).events.length, 1);
  assert.equal(pastEvents({ previous: first.events, venues, now: Date.parse('2031-01-02') }).length, 1);
  await fs.writeFile('data/venues.json', '[]');
  const unchecked = await run(async (link) => eventPage(link, {}));
  assert.deepEqual(unchecked.mine.diagnostics.leftOutByArea, ['Dubai to Doon (Romeo Lane)']);
});

test('without settings it fetches nothing; an answer without a list is an error', async () => {
  const saved = { ...process.env };
  delete process.env.BRIGHTDATA_API_TOKEN; delete process.env.BRIGHTDATA_UNLOCKER_ZONE;
  try {
    assert.deepEqual((await fetchSortMyScene()).diagnostics, { configured: false });
  } finally { Object.assign(process.env, saved); }
  await assert.rejects(fetchSortMyScene({ fetchPage: async () => '{"message":"blocked"}' }), /without an event list/);
  await assert.rejects(fetchSortMyScene({ fetchPage: async () => '<html>Just a moment...</html>' }), (e) => e.diagnostics.start.startsWith('<html>'));
});

test('a list whose every event is unreadable is partial, so stored events stay', async () => {
  const r = await fetchSortMyScene({ fetchPage: async () => page([listed({ rawStartTime: 'Fri Nov 06' })]), ...noPage });
  assert.deepEqual([r.events.length, r.complete, r.partial], [0, false, true]);
  const empty = await fetchSortMyScene({ fetchPage: async () => page([]), ...noPage });
  assert.deepEqual([empty.complete, empty.partial], [true, false], 'an empty list is a complete answer');
});

test('a saved /events/ link reads as the event page, and other sources are left alone', () => {
  const other = { provider: 'allevents', url: 'https://allevents.in/events/x' };
  const e = { id: 'a', sources: [{ provider: 'sortmyscene', url: 'https://sortmyscene.com/events/diwali-night' }, other] };
  const fixed = withCurrentLinks(e);
  assert.deepEqual(fixed.sources, [{ provider: 'sortmyscene', url: 'https://sortmyscene.com/event/diwali-night' }, other]);
  assert.equal(withCurrentLinks(fixed), fixed, 'a right link is left as it is');
});
