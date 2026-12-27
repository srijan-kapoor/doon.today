// SortMyScene's Dehradun events: mostly club nights and parties, with the odd run or market. Its own listing
// loads them from a JSON endpoint, which refuses plain requests, so it is fetched through the same Web Unlocker
// zone as BookMyShow (BRIGHTDATA_API_TOKEN and BRIGHTDATA_UNLOCKER_ZONE). Without the settings the source fetches
// nothing. The list names only the venue, so each event's own page is read for its address and map position,
// with a plain request. What a page gave is kept on the event's source entry (`venuePage`), so a page that isn't
// read this time leaves the venue as it was.
import fs from 'node:fs/promises';
import { fetchText } from '../lib/http.mjs';
import { extractJsonLd, flattenObjects } from '../lib/jsonld.mjs';
import { stableId, slugify, categoryFromText, stripHtml, nowIso, sleep, geoFrom, eventPassesGeo } from '../lib/utils.mjs';

export const API = 'https://sortmyscene.com/events/all-v2';
const UNLOCKER = 'https://api.brightdata.com/request';
const TIMEOUT_MS = 60_000;
// The list comes in pages; Dehradun has fit on one so far.
const MAX_PAGES = 3;
const IST_MS = 5.5 * 3600_000;
const MAX_EVENT_PAGES = 20;
const EVENT_PAGE_DELAY_MS = 700;
const EVENT_PAGE_TIMEOUT_MS = 10_000;
// After this many event pages in a row that couldn't be read, stop asking for more this run.
const MAX_FAILED_IN_A_ROW = 3;

/** An epoch time as an IST timestamp ("2026-11-06T18:00:00+05:30"). */
export const istTime = (ms) => `${new Date(ms + IST_MS).toISOString().slice(0, 19)}+05:30`;

function pricing(e) {
  if (/^free$/i.test(e.priceLabel || '')) return { type: 'free', currency: 'INR' };
  if (Number(e.l_price) > 0) return { type: 'paid', minPrice: Number(e.l_price), currency: e.currency || 'INR' };
  // "RSVP" or no label: entry terms aren't given.
  return { type: 'unknown', currency: 'INR' };
}

/** One listed event, or null when it isn't a Dehradun event shown on the site. */
export function toEvent(e) {
  if (!e?.event_name || !Number.isFinite(e.rawStartTime) || e.displayEvent === false) return null;
  if (!/dehradun|mussoorie/i.test(e.location || '')) return null;
  const url = `https://sortmyscene.com/event/${e.event_url}`;
  const title = stripHtml(e.event_name);
  const venue = stripHtml(e.club || '').replace(/\s*-\s*dehradun$/i, '') || 'Venue TBA';
  const genres = (e.event_category || []).map(String);
  const found = categoryFromText(`${title} ${genres.join(' ')} ${venue}`, title);
  // The genre tags are music styles (Bollywood, House, Techno), so a party the rules can't place is a music night.
  const categories = found.length === 1 && found[0] === 'Other' && genres.length ? ['Music'] : found;
  const checkedAt = nowIso();
  return {
    // Seeded with the address as first written (/events/), so an event keeps the id it already has.
    id: stableId('sortmyscene', `https://sortmyscene.com/events/${e.event_url}`, e.rawStartTime),
    slug: slugify(title),
    title,
    // The list carries no description; the genres only inform the category, so a fuller copy from another
    // source keeps its own text.
    description: '',
    startAt: istTime(e.rawStartTime),
    ...(Number.isFinite(e.rawEndTime) && e.rawEndTime > e.rawStartTime ? { endAt: istTime(e.rawEndTime) } : {}),
    venue: { name: venue, address: '', city: 'Dehradun' },
    categories,
    pricing: pricing(e),
    sources: [{ provider: 'sortmyscene', url, externalId: String(e._id || '') || undefined, checkedAt, confidence: 0.85 }],
    verificationStatus: 'review',
    curation: { status: 'published', score: 6 },
    firstSeenAt: checkedAt,
    lastSeenAt: checkedAt,
    lastCheckedAt: checkedAt
  };
}

function unlocker(token, zone) {
  return async (url) => {
    const res = await fetch(UNLOCKER, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ zone, url, format: 'raw', country: 'in' }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    const text = await res.text();
    const refused = res.headers.get('x-brd-error');
    if (!res.ok || refused || !text) throw new Error(`Web Unlocker ${res.status} for ${url}: ${refused || 'empty answer'}`);
    return text;
  };
}

const pagePath = (value = '', base) => { try { return new URL(value, base).pathname.replace(/\/+$/, '').toLowerCase(); } catch { return ''; } };

/**
 * The venue's address and map position as an event's own page gives them; either can be missing. Null when the
 * page has no event data at all, as a bot challenge answers: that page wasn't read.
 */
export function venueFromPage(html, url) {
  const events = flattenObjects(extractJsonLd(html)).filter((o) => [].concat(o?.['@type'] || []).some((t) => /Event$/.test(String(t))));
  if (!events.length) return null;
  const own = events.find((o) => pagePath(o.url || o['@id'], url) === pagePath(url));
  const address = own?.location?.address;
  const text = stripHtml((typeof address === 'string' ? address : address?.streetAddress) || '');
  return {
    // An address that only names the city says nothing, and would replace another source's fuller one.
    address: text.replace(/\b\d{6}\b|dehra ?dun|uttarakhand|india|[\s,.-]/gi, '') ? text : '',
    geo: geoFrom(own?.location)
  };
}

// The last six-digit number, which is the PIN, and the punctuation it leaves behind.
const withoutPin = (address) => address.replace(/\s*-?\s*\b\d{6}\b(?!.*\b\d{6}\b)/, '').replace(/,(?:\s*,)+/g, ',').replace(/[\s,-]+$/, '');

// Fills in each venue's address and map position, soonest event first, one page at a time. A venue the list
// says is still to be revealed is left alone.
async function addVenueDetails(listed, fetchPage, delayMs) {
  const queue = listed
    .map((raw) => ({ raw, event: toEvent(raw) }))
    .filter(({ raw, event }) => event && !raw.venueReveal)
    .sort((a, b) => a.event.startAt.localeCompare(b.event.startAt))
    .slice(0, MAX_EVENT_PAGES);
  const details = new Map();
  let fetched = 0, failed = 0, failedInARow = 0, firstError;
  for (const { event } of queue) {
    if (failedInARow >= MAX_FAILED_IN_A_ROW) break;
    if (fetched > 0 && delayMs) await sleep(delayMs);
    fetched++;
    const { url } = event.sources[0];
    try {
      const found = venueFromPage(await fetchPage(url, { timeoutMs: EVENT_PAGE_TIMEOUT_MS }), url);
      if (!found) throw new Error('no event data on the page');
      details.set(url, found);
      failedInARow = 0;
    } catch (error) {
      failed++; failedInARow++;
      firstError ??= String(error?.message || error).slice(0, 120);
    }
  }
  return { details, diagnostics: { eventPagesFetched: fetched, eventPagesFailed: failed, addressesFound: [...details.values()].filter((d) => d.address).length, ...(firstError && { eventPageError: firstError }) } };
}

/**
 * The event with what its page says about the venue. The list already places the event in Dehradun, so an
 * address the area filter would turn away never takes it off the site. A venue at the district's edge can have
 * a neighbouring PIN code (Maldevta's 249145): with a map position inside Dehradun, the address is kept without it.
 */
export function withVenueDetails(e, { address, geo }, venues = []) {
  const at = (text) => ({ ...e, venue: { ...e.venue, address: text, ...(geo && { geo }) } });
  const usable = [address, ...(geo ? [withoutPin(address)] : [])].find((text) => eventPassesGeo(at(text), { venues }));
  return at(usable ?? e.venue.address);
}

const readList = async (path) => { try { return JSON.parse(await fs.readFile(path, 'utf8')); } catch { return []; } };

/**
 * The event with what its page says about the venue: what was read now, and for anything missing what the page
 * gave before, while the list still names the same venue. Only the page's own answers are remembered, never the
 * stored venue, which may be another source's.
 */
function withPageVenue(e, found, stored, venues) {
  const [source] = e.sources;
  // A rescheduled event gets a new link and the stored copy keeps both, so this link's answer wins, then the newest.
  const before = stored.flatMap((s) => s.sources || [])
    .filter((x) => x.provider === 'sortmyscene' && x.externalId && x.externalId === source.externalId && x.venuePage)
    .sort((a, b) => Number(b.url === source.url) - Number(a.url === source.url) || String(b.checkedAt).localeCompare(String(a.checkedAt)))[0]?.venuePage;
  const prior = before?.name === e.venue.name ? before : undefined;
  const address = found?.address || prior?.address || '';
  const geo = found?.geo || prior?.geo;
  if (!address && !geo) return e;
  const venuePage = { name: e.venue.name, address, ...(geo && { geo }) };
  return withVenueDetails({ ...e, sources: [{ ...source, venuePage }] }, { address, geo }, venues);
}

// The options are for tests: stand-ins for the Web Unlocker fetcher and the plain one.
export async function fetchSortMyScene({ fetchPage, fetchEventPage = fetchText, delayMs = EVENT_PAGE_DELAY_MS, stored, venues } = {}) {
  const { BRIGHTDATA_API_TOKEN: token, BRIGHTDATA_UNLOCKER_ZONE: zone } = process.env;
  if (!fetchPage && !(token && zone)) return { source: 'sortmyscene', events: [], diagnostics: { configured: false } };
  const get = fetchPage || unlocker(token, zone);
  const listed = [];
  let pages = 0, more = true;
  while (more && pages < MAX_PAGES) {
    const text = await get(`${API}?${new URLSearchParams({ page: String(pages), city: 'Dehradun' })}`);
    let answer = null;
    try { answer = JSON.parse(text); } catch {}
    if (!Array.isArray(answer?.events)) {
      const error = new Error('SortMyScene answered without an event list');
      error.diagnostics = { pages, keys: Object.keys(answer || {}).slice(0, 10), start: text.slice(0, 120) };
      throw error;
    }
    listed.push(...answer.events);
    pages++;
    more = answer.hasMore === true;
  }
  let events = listed.map(toEvent).filter(Boolean);
  const { details, diagnostics } = await addVenueDetails(listed, fetchEventPage, delayMs);
  const before = stored || await readList('data/events.json');
  const checked = venues || await readList('data/venues.json');
  events = events.map((e) => withPageVenue(e, details.get(e.sources[0].url), before, checked));
  // Named in the run's status, so a party hidden by a place in its title is noticed and its venue can be checked.
  const leftOutByArea = events.filter((e) => !eventPassesGeo(e, { venues: checked })).map((e) => `${e.title} (${e.venue.name})`);
  // The whole list was read, so an empty answer means nothing is on. A list cut off by the page cap isn't
  // complete, and neither is one whose every event was unreadable (a format change, say): stored events stay.
  const whole = !more && (listed.length === 0 || events.length > 0);
  return {
    source: 'sortmyscene',
    events,
    complete: whole,
    partial: !whole,
    diagnostics: { pages, listed: listed.length, eventsParsed: events.length, ...diagnostics, ...(leftOutByArea.length && { leftOutByArea }) }
  };
}
