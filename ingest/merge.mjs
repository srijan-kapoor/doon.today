import fs from 'node:fs/promises';
import { slugify, eventPassesGeo, areaFromText, isPlaceholderVenue, isPlaceholderDescription, currentCategories, withAddedCategories, withCurrentLinks, listingNumber, knownVenueFor } from './lib/utils.mjs';
import { readJson, CURATED_PATH, DECISIONS_PATH, QUEUE_PATH, pendingCandidates } from './lib/review.mjs';
import { isThinListing } from './sources/allevents.mjs';
import { PAST_PATH, pastEvents } from './lib/past.mjs';
import { updateRedirects } from '../src/lib/moves.mjs';
import { DATE_ONLY, istDay, compareEventStarts, isUnexpiredEvent, occurrencesOf, overnightEnd, toInstant } from '../src/lib/dates.mjs';
import { sameNewYearParty } from '../src/lib/newyear.mjs';
export { istDay } from '../src/lib/dates.mjs';

const SOURCE_RANK = {
  manual: 100,
  district: 95,
  virasat: 90,
  thrillzone: 90,
  literaturefestival: 90,
  meetup: 85,
  gdg: 85,
  bookmyshow: 80,
  sortmyscene: 78,
  allevents: 75,
  reddit: 50
};

function norm(s='') { return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function tokens(s='') { return new Set(norm(s).split(' ').filter(Boolean)); }
function similarity(a='', b='') {
  const A=tokens(a), B=tokens(b);
  if (!A.size || !B.size) return 0;
  let common=0; for (const t of A) if (B.has(t)) common++;
  return common / Math.max(A.size, B.size);
}
// Venue names differ in verbosity between sources ("J P Plaza & Garden" vs "J P Plaza & Garden wedding
// point and party lawn"), so a shorter name fully contained in a longer one counts as a match.
function venueSimilarity(a='', b='') {
  const A=tokens(a), B=tokens(b);
  const base=similarity(a,b);
  const smaller=Math.min(A.size,B.size);
  if (smaller < 2) return base;
  let common=0; for (const t of A) if (B.has(t)) common++;
  return Math.max(base, common / smaller);
}
// Similar venue names that share more than the city, for steps that must not treat "Phoenix Dehradun" and
// "Rumours, Dehradun" as one place because both say Dehradun.
const withoutCity = (name='') => name.replace(/\b(dehradun|dehra dun|doon)\b/gi,' ');
const sharesVenue = (a,b) => venueSimilarity(a,b) >= 0.5 && [...tokens(withoutCity(a))].some(t => tokens(withoutCity(b)).has(t));
function sourceRank(e) {
  return Math.max(0, ...(e.sources || []).map(s => SOURCE_RANK[s.provider] || 0));
}
function eventTimestamp(e) {
  return Math.max(
    ...[e.lastCheckedAt, e.lastSeenAt, e.firstSeenAt]
      .map(value => Date.parse(value || ''))
      .filter(Number.isFinite),
    0
  );
}
// A hand-checked entry sent in by someone other than the organizer (`community: true`) doesn't verify an event
// on its own; a ticketing platform or organizer page listing the same event still does.
function verificationStatus(sources=[]) {
  const community=sources.some(source => source.provider === 'manual' && source.community);
  const providers=new Set(sources.filter(source => !(source.provider === 'manual' && source.community)).map(source => source.provider));
  if (['manual','district','virasat','thrillzone','literaturefestival','meetup','gdg'].some(provider => providers.has(provider))) return 'verified';
  if (community || (providers.size === 1 && providers.has('reddit'))) return 'community-reported';
  return 'review';
}
// Titles and venues a person wrote: a form entry or a group's post. Two people describe one event in their own
// words ("Kukur diwas" at "Samarth NGO", "Celebrate Kukur Tihar With Us" at "Samarth India dog home").
const FREEFORM = new Set(['manual','instagram','reddit']);
const isFreeform = (e) => (e.sources||[]).length > 0 && e.sources.every(s => FREEFORM.has(s.provider));
// Words that say nothing about which event it is: the city and nearby places, and generic event and venue words.
const COMMON_WORDS = new Set(['dehradun','doon','dehra','mussoorie','landour','rajpur','uttarakhand','india','road',
  'event','events','session','sessions','meetup','meet','club','community','workshop','night','evening','morning','live','show',
  'open','with','from','your','this','that','join','celebrate','presents','edition','festival','party','cafe','hall','house',
  'centre','center','studio','school','park','hotel','resort','venue','announced']);
const longWords = (s='') => new Set([...tokens(s)].filter(w => w.length >= 4 && !/^\d+$/.test(w) && !COMMON_WORDS.has(w)));
const shareWord = (a,b) => { const B=longWords(b); return [...longWords(a)].some(w => B.has(w)); };
// One source listing both separately, with each title naming something the other doesn't ("Kedarkantha Winter
// Trek" and "Gulabi Kantha Trek"): two events, however alike the rest of the titles are.
function listedApart(a,b) {
  const ids=(e,provider) => (e.sources||[]).filter(s => s.provider === provider).map(s => listingNumber(s.url) || s.externalId || s.url);
  const shared=[...new Set((a.sources||[]).map(s => s.provider))].filter(p => p !== 'manual' && ids(b,p).length);
  const names=(x,y) => { const Y=longWords(y.title); return [...longWords(x.title)].some(w => !Y.has(w)); };
  return shared.length > 0 && shared.every(p => !ids(a,p).some(id => ids(b,p).includes(id))) && names(a,b) && names(b,a);
}
const sameTimes = (a,b) => sameMinute(a.startAt,b.startAt) && (a.endAt ? Boolean(b.endAt) && sameMinute(a.endAt,b.endAt) : !b.endAt);

export function sameEvent(a,b) {
  if (!a?.startAt || !b?.startAt) return false;
  if (istDay(a.startAt) !== istDay(b.startAt)) return false;
  if (sameMinute(a.startAt,b.startAt) && sameNewYearParty(a,b)) return true;
  // Two hand-written copies match on the exact start and end, one shared word in the title and one in the venue.
  if (isFreeform(a) && isFreeform(b) && sameTimes(a,b) && shareWord(a.title,b.title) && shareWord(a.venue?.name,b.venue?.name)) return true;
  const titleScore=similarity(a.title,b.title);
  const venueScore=venueSimilarity(a.venue?.name,b.venue?.name);
  const venueMatches=venueScore >= 0.5 || isPlaceholderVenue(a.venue?.name) || isPlaceholderVenue(b.venue?.name);
  if (titleScore >= 0.72 && venueMatches && !listedApart(a,b)) return true;
  // Two posts about one event are often titled differently ("Melophile Session 02: Daft Punk's Random Access
  // Memories" and "Melophile - Daft Punk Random Access Memories Album Listening Meet"). Starting at the same
  // minute at the same venue, half the words and at least three of them in common is enough, unless they end on
  // different days or their titles name different numbers (a 100-hour and a 200-hour course).
  if (venueScore >= 0.5 && sameMinute(a.startAt,b.startAt) && titleScore >= 0.5 && commonWords(a.title,b.title) >= 3
    && !endsOnDifferentDays(a,b) && !conflictingNumbers(a.title,b.title) && !listedApart(a,b)) return true;
  // Two sources can title one event with no word in common ("New Year Eve" and "New Year Party 2027 Dehradun -
  // NYE EVE MAYA FARM") and start it an hour apart, yet copy the organizer's description. Starting within an hour
  // at the same venue with the same first 100 characters of a description is one event.
  return venueScore >= 0.5 && startsWithin(a.startAt,b.startAt,SAME_DESCRIPTION_WINDOW_MIN) && sameDescription(a.description,b.description)
    && !conflictingNumbers(a.title,b.title);
}
const SAME_DESCRIPTION_WINDOW_MIN=60;
const DESCRIPTION_PREFIX=100;
function sameDescription(a='',b='') {
  const A=norm(a), B=norm(b);
  return A.length >= DESCRIPTION_PREFIX && B.length >= DESCRIPTION_PREFIX && A.slice(0,DESCRIPTION_PREFIX) === B.slice(0,DESCRIPTION_PREFIX);
}
function startsWithin(a,b,minutes) {
  return /T\d/.test(a) && /T\d/.test(b) && Math.abs(toInstant(a).getTime()-toInstant(b).getTime()) <= minutes*60000;
}
// Ending on different days, unless the ends are within 90 minutes of each other: one source writes midnight as
// 00:00 on the next day, another as 23:59.
function endsOnDifferentDays(a,b) {
  if (!a.endAt || !b.endAt || istDay(a.endAt) === istDay(b.endAt)) return false;
  return Math.abs(toInstant(a.endAt).getTime()-toInstant(b.endAt).getTime()) >= 90*60000;
}
const sameMinute=(a,b)=>/T\d/.test(a) && /T\d/.test(b) && Math.floor(toInstant(a).getTime()/60000) === Math.floor(toInstant(b).getTime()/60000);
function commonWords(a='',b='') { const B=tokens(b); let n=0; for (const t of tokens(a)) if (B.has(t)) n++; return n; }
// Numbers that only one title has, when both have some: "100 Hour" against "200 Hour". A number on one side only
// ("Session 02") is not a conflict.
function conflictingNumbers(a='',b='') {
  const nums=(t)=>new Set([...tokens(t)].filter(w=>/^\d+$/.test(w)).map(Number));
  const A=nums(a), B=nums(b);
  return A.size > 0 && B.size > 0 && ([...A].some(n=>!B.has(n)) || [...B].some(n=>!A.has(n)));
}
function sourceKey(s){ return `${s.provider}|${s.url}`; }

// A time a person typed as ending before it starts means it runs past midnight (see overnightEnd). Applied to
// what is already stored, so an entry saved before the form handled this is put right on the next run.
const withOvernightEnd = (e) => (e.endAt ? { ...e, endAt: overnightEnd(e.startAt, e.endAt) } : e);

// The fields a calendar subscriber would notice changing.
function fingerprint(e) {
  return JSON.stringify([e.title, e.startAt, e.endAt||null, e.venue?.name, e.venue?.address||'', e.occurrences||null]);
}

// Hand-checked venues (data/venues.json): a venue whose name contains one of a known venue's phrases, as whole
// words, gets that venue's coordinates and area when its source gave none. A row marked `unchecked` is a draft
// waiting for someone to confirm it, and is ignored. Virasat's programme page, for one,
// names its venue but gives no coordinates. Coordinates from the table are marked `geoFrom: 'table'` and worked
// out again on every run, so a corrected or removed entry takes effect instead of sticking to stored events.
const VENUES_PATH = 'data/venues.json';
// Old event addresses and where each one is now (see src/lib/moves.mjs).
const REDIRECTS_PATH = 'data/redirects.json';
export { knownVenueFor };
function withKnownVenue(e, venues) {
  const fromTable = e.venue?.geoFrom === 'table';
  if (e.venue?.geo && !fromTable && e.venue?.area) return e;
  const known = knownVenueFor(e.venue, venues);
  // A venue named only in the address ("Ministry of Sound", "Level 6, Centrio Mall, ...") is inside the building the
  // address names, so it takes that venue's area. Only the area: the pin of the building isn't the pin of a venue in it.
  // Only rows marked `contains` (a mall, a market): an address that merely mentions a campus or a landmark says
  // nothing about where the venue is.
  const inside = !known && !e.venue?.area && e.venue?.address ? knownVenueFor({ name: e.venue.address }, venues.filter(v => v?.contains)) : undefined;
  if (!known && !fromTable && !inside?.area) return e;
  const venue = { ...e.venue };
  if (fromTable) { delete venue.geo; delete venue.geoFrom; }
  if (!venue.geo && known?.geo) { venue.geo = known.geo; venue.geoFrom = 'table'; }
  if (!venue.area && (known?.area || inside?.area)) { venue.area = known?.area || inside.area; venue.areaFrom = 'table'; }
  return { ...e, venue };
}

// Venue keys are written in one order, whichever step added them. Without this, a run that re-derives an
// event's table coordinates writes area before geo and a run that adds them fresh writes geo first, so
// events.json changed on every refresh with no change to any event.
const VENUE_KEYS = ['name', 'address', 'city', 'area', 'areaFrom', 'geo', 'geoFrom'];
function withOrderedVenue(e) {
  if (!e.venue) return e;
  const venue = {};
  for (const key of VENUE_KEYS) if (key in e.venue) venue[key] = e.venue[key];
  return { ...e, venue: { ...venue, ...e.venue } };
}

// Events that start together are ordered by id, so their order doesn't depend on which sources ran.
// A plain comparison, not localeCompare, so the order is the same on every machine that runs a refresh.
const compareText = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const compareForOutput = (a, b) => compareEventStarts(a, b) || compareText(String(a.id), String(b.id));

// An event a person checked by hand: approved from the review queue or added to curated-events.json.
const isHandChecked = (e) => (e.sources || []).some((s) => s.provider === 'manual');

// Fill in venue.area from the address or venue name when a source did not provide one.
function withArea(e) {
  if (e.venue?.area) return e;
  const area=areaFromText(`${e.venue?.address||''} ${e.venue?.name||''}`);
  return area ? {...e, venue:{...e.venue, area, areaFrom:'text'}} : e;
}

/**
 * Gives every event its own page address. Different events can share a title (a comedian's shows on two dates,
 * at two venues), and so a slug: the one seen first keeps it, the others get their date added
 * ("daru-badnaam-2026-12-06"). Stored events keep the slug they were given, so the addresses stay put.
 */
export function withUniqueSlugs(list, past=[]) {
  // An ended event keeps its page for a while (ingest/lib/past.mjs), so its slug isn't free for a new event.
  const pastIds=new Map(past.map(e => [e.slug, e.id]));
  const groups=Map.groupBy(list, e => e.slug);
  const taken=new Set([...list.map(e => e.slug), ...pastIds.keys()]);
  // An event with no firstSeenAt counts as newest, so it never takes a slug from one already stored.
  const seen=(e) => String(e.firstSeenAt || '\uffff');
  for (const [slug, group] of groups) {
    const ordered=[...group].sort((a,b) => seen(a).localeCompare(seen(b)) || String(a.id).localeCompare(String(b.id)));
    const owner=pastIds.has(slug) && pastIds.get(slug) !== ordered[0].id ? null : ordered[0];
    const rest=ordered.filter(e => e !== owner);
    if (!rest.length) continue;
    for (const e of rest) {
      const base=`${e.slug}-${istDay(e.startAt)}`;
      let slug=base;
      for (let n=2; taken.has(slug); n++) slug=`${base}-${n}`;
      taken.add(slug);
      e.slug=slug;
    }
  }
  return list;
}

// An event is dropped after this many successful runs of all of its sources without it appearing.
export const MISSED_RUNS_LIMIT = 3;

function normalizeUrl(value='') {
  try { const u=new URL(value); return `${u.origin}${u.pathname}`.replace(/\/+$/,'').toLowerCase(); }
  catch { return String(value).toLowerCase(); }
}
// What a source calls this event: its external id, else its page URL. Used to recognise the same event
// after it was rescheduled upstream, when title, day and venue no longer line up.
export function sourceIdentities(e) {
  return (e.sources||[]).flatMap(s => {
    if (s.externalId) return [`${s.provider}|id|${s.externalId}`];
    return s.url ? [`${s.provider}|url|${normalizeUrl(s.url)}`] : [];
  });
}
// An identity shared by several events in one list (a listing page used as the URL of many events, or a
// recurring series on one page) says nothing about which one is which, so it is never used to match.
function ambiguousIdentities(list) {
  const counts=new Map();
  for (const e of list) for (const id of new Set(sourceIdentities(e))) counts.set(id,(counts.get(id)||0)+1);
  return new Set([...counts].filter(([,n])=>n>1).map(([id])=>id));
}
function sharesSource(a,b,ambiguous) {
  const ids=new Set(sourceIdentities(a));
  return sourceIdentities(b).some(id => ids.has(id) && !ambiguous.has(id));
}
// Misses only count when every source of the event answered this run; otherwise the count is left alone.
// A source that returned nothing proves nothing, unless it says its answer was complete (`complete: true`):
// a small source whose one upcoming event was cancelled really does have nothing.
function missedRunsAfter(e, answered) {
  const before=e.missedRuns||0;
  const providers=[...new Set((e.sources||[]).map(s=>s.provider))];
  if (providers.length === 0) return before;
  return providers.every(p => answered.has(p)) ? before+1 : before;
}
// Prices from two sources of one event. A known price beats an unknown one. With `combine` (two sources in
// the same run), two paid prices make one range, so "From ₹..." is never above the real minimum. Without
// it (this run against the stored copy), the preferred side's price stands, so a stale price can't stick.
// A hand-checked price is never changed by another source, and free against paid goes to the preferred.
function mergePricing(preferred={type:'unknown'}, secondary={type:'unknown'}, {combine=false, handChecked=false}={}) {
  // "Paid" with no amount says less than another source's amount, so it is treated like unknown.
  const known = (p) => p.type === 'free' || (p.type === 'paid' && p.minPrice > 0);
  if (!known(preferred)) return known(secondary) ? secondary : preferred;
  if (!combine || handChecked) return preferred;
  if (preferred.type !== 'paid' || secondary.type !== 'paid' || !preferred.minPrice || !secondary.minPrice) return preferred;
  const minPrice = Math.min(preferred.minPrice, secondary.minPrice);
  const maxPrice = Math.max(preferred.maxPrice || preferred.minPrice, secondary.maxPrice || secondary.minPrice);
  return { ...preferred, minPrice, ...(maxPrice > minPrice ? { maxPrice } : {}) };
}
// A start time beats a bare date on the same IST day, so a run where a source could only give the date (its
// event page was blocked, say) doesn't take a known time, and the end that goes with it, off the event.
function timing(preferred, secondary) {
  const bare = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
  if (bare(preferred.startAt) && secondary.startAt && !bare(secondary.startAt) && istDay(secondary.startAt) === preferred.startAt) {
    return { startAt: secondary.startAt, endAt: secondary.endAt };
  }
  return { startAt: preferred.startAt, endAt: preferred.endAt };
}
// Coordinates come from whichever copy has them, so a run or a source without them doesn't drop a known
// location; but only from a copy at the same venue, so an event that moved never keeps the old pin. Coordinates
// the venue table filled in are never carried over: the table step works them out again.
// An address that only names the city ("Dehradun", "Dehradun, Uttarakhand India") says nothing about where.
const cityOnlyAddress = (address = '') => !String(address).trim() || /^(?:dehradun|dehra dun)(?:[\s,]+(?:uttarakhand|india))*$/i.test(String(address).trim());
function venueOf(preferred, secondary) {
  const venue = isPlaceholderVenue(preferred.venue?.name) && !isPlaceholderVenue(secondary.venue?.name) ? secondary.venue : preferred.venue;
  const sameVenue = (other) => other === venue || venueSimilarity(other?.name, venue?.name) >= 0.5;
  const geo = venue?.geo || [preferred.venue, secondary.venue].find((other) => other?.geo && other.geoFrom !== 'table' && sameVenue(other))?.geo;
  // The preferred listing can lack what another listing of the same venue has: District lists Maya Farm at
  // "Dehradun", BookMyShow with the full address and its area.
  const other = [preferred.venue, secondary.venue].find((v) => v && v !== venue && sameVenue(v));
  const filled = { ...venue };
  if (geo && venue) filled.geo = geo;
  if (other && !isPlaceholderVenue(other.name)) {
    // Only when its own address doesn't already say (withArea reads it later); then the other listing's is borrowed.
    if (!filled.area && other.area && !areaFromText(`${filled.address || ''} ${filled.name || ''}`)) filled.area = other.area;
    if (cityOnlyAddress(filled.address) && !cityOnlyAddress(other.address)) filled.address = other.address;
  }
  return venue ? filled : venue;
}
// The dates an event runs on come from the preferred copy. A copy without them (a run where the source's event
// page could not be read) does not take them off, but only the other copy's list with the same span is kept:
// one that no longer fits startAt..endAt is stale, and a list not starting at the merged startAt is not valid.
function occurrencesFor(preferred, secondary, timed) {
  const sameSpan = secondary.startAt === preferred.startAt && (secondary.endAt||null) === (preferred.endAt||null);
  const list = preferred.occurrences || (sameSpan ? secondary.occurrences : undefined);
  return list && occurrencesOf({ ...timed, occurrences: list }) ? list : undefined;
}
const onlyOther = (categories=[]) => categories.length === 1 && categories[0] === 'Other';
function mergePair(a,b,{combinePrices=false}={}) {
  const preferred = sourceRank(b) > sourceRank(a) || (sourceRank(b) === sourceRank(a) && eventTimestamp(b) >= eventTimestamp(a)) ? b : a;
  const secondary = preferred === a ? b : a;
  const sources=[...(a.sources||[]),...(b.sources||[])];
  const unique=[...new Map(sources.map(s=>[sourceKey(s),s])).values()]
    .sort((x,y)=>(SOURCE_RANK[y.provider]||0)-(SOURCE_RANK[x.provider]||0));
  const merged = {
    ...secondary,
    ...preferred,
    id: a.id || b.id,
    slug: a.slug || b.slug || slugify(preferred.title),
    sources: unique,
    verificationStatus: verificationStatus(unique),
    firstSeenAt: [a.firstSeenAt,b.firstSeenAt].filter(Boolean).sort()[0],
    lastSeenAt: [a.lastSeenAt,b.lastSeenAt].filter(Boolean).sort().at(-1),
    lastCheckedAt: [a.lastCheckedAt,b.lastCheckedAt].filter(Boolean).sort().at(-1),
    curation: preferred.curation?.status === 'published' ? preferred.curation : secondary.curation,
    // The preferred source wins, except where it only has a stand-in and the other source knows better:
    // Thrill Zone's listing has no venue, but AllEvents gives the same run's venue and address.
    venue: venueOf(preferred, secondary),
    description: isPlaceholderDescription(preferred.description) && !isPlaceholderDescription(secondary.description) ? secondary.description : preferred.description,
    // A copy that could only say "Other" (an AllEvents page read after the event started) keeps the known category.
    categories: !isHandChecked(preferred) && onlyOther(preferred.categories) && secondary.categories?.length && !onlyOther(secondary.categories) ? secondary.categories : preferred.categories,
    pricing: mergePricing(preferred.pricing, secondary.pricing, { combine: combinePrices, handChecked: isHandChecked(preferred) }),
    ...timing(preferred, secondary)
  };
  const occurrences = occurrencesFor(preferred, secondary, merged);
  if (occurrences) merged.occurrences = occurrences; else delete merged.occurrences;
  return merged;
}

// `checkPage` asks an event's own page before the event is removed (ingest/lib/own-page.mjs). Without it, an
// event is removed as soon as it has been missing for MISSED_RUNS_LIMIT runs.
export async function mergeAndWrite(sourceResults, { checkPage } = {}) {
  // Events a person checked by hand always take part, like another source that returned them.
  const curated=(await readJson(CURATED_PATH,[])).map(withOvernightEnd);
  const table=await readJson(VENUES_PATH,[]);
  const venues=Array.isArray(table) ? table : [];
  const results=curated.length ? [...sourceResults,{source:'manual',events:curated}] : sourceResults;
  let previous=[];
  try { previous=JSON.parse(await fs.readFile('data/events.json','utf8')); } catch {}

  previous = previous.filter(e => eventPassesGeo(e, { venues })).map(withCurrentLinks);

  // A stored event keeps the `manual` source it got when it was approved. Once its entry is gone from the curated
  // list (dropped on purpose), that source no longer says a person checked it: left in, it would keep the event
  // hand-checked for good, and a rejection could never take it off the site.
  const curatedUrls=new Set(curated.flatMap(c => (c.sources||[]).map(s => normalizeUrl(s.url))));
  // An area the ingest worked out (venue.areaFrom) is worked out again on every run, so a corrected venue row or
  // area list takes effect; left stored, it would count as a source's own and the new rule would never apply.
  // Events stored before the mark existed have no areaFrom: an area equal to what the rules or the table give today
  // is taken as worked out too (taking it out and working it out again changes nothing for it).
  previous = previous.map(e => {
    const area = e.venue?.area;
    if (!area) return e;
    const worked = e.venue.areaFrom
      || areaFromText(`${e.venue.address || ''} ${e.venue.name || ''}`) === area
      || knownVenueFor(e.venue, venues)?.area === area
      || (e.venue.address && knownVenueFor({ name: e.venue.address }, venues.filter(v => v?.contains))?.area === area);
    if (!worked) return e;
    const { area: _area, areaFrom: _areaFrom, ...venue } = e.venue;
    return { ...e, venue };
  });
  previous = previous.map(e => {
    const sources=(e.sources||[]).filter(s => s.provider !== 'manual' || curatedUrls.has(normalizeUrl(s.url)));
    return sources.length === (e.sources||[]).length ? e : { ...e, sources };
  });

  // A hand-checked entry that carries a listing's own link, at the same start, is that listing, however differently
  // it names the venue (that may be what was corrected). A link several listings share says nothing.
  const sharedLinks=ambiguousIdentities(sourceResults.flatMap(r => r.events || []));
  const checkedCopy=(a,b) => (isHandChecked(a) || isHandChecked(b)) && sameMinute(a.startAt,b.startAt) && sharesSource(a,b,sharedLinks);

  const current=[];
  for (const r of results) {
    for (const incoming of r.events || []) {
      if (!eventPassesGeo(incoming, { venues })) continue;
      const idx=current.findIndex(existing => sameEvent(existing,incoming) || checkedCopy(existing,incoming));
      if (idx >= 0) current[idx]=mergePair(current[idx],incoming,{combinePrices:true});
      else current.push({...incoming, verificationStatus: verificationStatus(incoming.sources)});
    }
  }

  const ambiguous=new Set([...ambiguousIdentities(current),...ambiguousIdentities(previous)]);
  const same=(a,b)=>sameEvent(a,b) || sharesSource(a,b,ambiguous);
  // Sources that ran successfully this run (failed adapters are not in `results`) and returned events, or said
  // their empty answer was complete. A source that says it saw only part of its list (pages it couldn't read)
  // hasn't answered for the events it didn't see.
  const answered=new Set(results.filter(r => !r.partial && ((r.events||[]).length > 0 || r.complete === true)).map(r => r.source));

  // A stored event is claimed by at most one incoming event. A stored event that two sources made one can be
  // matched by both of them once they disagree on the day (each still shares a link with it); if both took
  // its id, events.json would hold two events with one id. The incoming event that already has that id wins,
  // otherwise the first one does, and the others are new events with their own ids.
  // Two sources can each describe one stored event in their own words and both still match it. Each would then
  // claim it in turn and the second would list as an extra event. When they also start in the same minute at the
  // same venue they are one event, so they are joined before anything is claimed.
  for (let i=0; i<current.length; i++) {
    for (let j=i+1; j<current.length; j++) {
      const a=current[i], b=current[j];
      if (!sameMinute(a.startAt,b.startAt) || !sharesVenue(a.venue?.name,b.venue?.name)) continue;
      if (!previous.some(e => same(e,a) && same(e,b))) continue;
      current[i]=mergePair(a,b,{combinePrices:true});
      current.splice(j,1);
      j--;
    }
  }

  const claimed=new Set();
  const storedFor=new Map();
  const claim=(incoming,accept) => {
    if (storedFor.has(incoming)) return;
    const old=previous.find(e => !claimed.has(e) && accept(e) && same(e,incoming));
    if (old) { claimed.add(old); storedFor.set(incoming,old); }
  };
  for (const incoming of current) claim(incoming, e => e.id === incoming.id);
  for (const incoming of current) claim(incoming, () => true);

  const merged=[];
  for (const incoming of current) {
    // A stored event keeps its id and slug when its source moves it to another day, so calendar UIDs stay put.
    const old=storedFor.get(incoming);
    // Against `old` as stored, so a corrected end counts as a change and reaches subscribed calendars.
    const event=withOvernightEnd(old ? mergePair(old,incoming) : incoming);
    delete event.missedRuns;
    // Subscribed calendars only re-read an event when SEQUENCE goes up, so bump it on a real change.
    if (old && fingerprint(old) !== fingerprint(event)) {
      event.sequence=(old.sequence||0)+1;
      event.modifiedAt=new Date().toISOString();
    }
    merged.push(event);
  }

  const now=Date.now();
  const retained=[];
  let dropped=0;
  for (const e of previous) {
    if (!isUnexpiredEvent(e,now)) continue;
    if (merged.some(x => same(x,e))) continue;
    // Previously stored duplicates collapse here instead of both being kept.
    const dup=retained.findIndex(x => same(x,e));
    if (dup >= 0) { retained[dup]=mergePair(retained[dup],e); continue; }
    // Stored events their sources no longer list (removed or moved) go after a few successful runs.
    let missed=missedRunsAfter(e,answered);
    let checkedAt;
    // Only a run that counts a miss asks or removes: one that says nothing about this event (a lead being
    // published, another source's run) leaves a held event as it is.
    if (missed >= MISSED_RUNS_LIMIT && missed > (e.missedRuns||0)) {
      const page=checkPage ? await checkPage(e) : 'gone';
      if (page === 'gone') { dropped++; continue; }
      // Still on: the count starts again, so the page is next asked after as many missed runs. Unread: ask next run.
      if (page === 'on') { missed=0; checkedAt=new Date(now).toISOString(); }
    }
    const kept={...e, verificationStatus: verificationStatus(e.sources), ...(checkedAt && {lastCheckedAt: checkedAt})};
    if (missed > 0) kept.missedRuns=missed; else delete kept.missedRuns;
    retained.push(kept);
  }
  merged.push(...retained);

  // Sources are only ever added to a stored event, so a link two listings were once wrongly joined under would
  // stay for good. When this run gives a link to exactly one event, it comes off an event at another venue.
  const linkOwners=new Map();
  for (const e of current) for (const u of new Set((e.sources||[]).map(s=>normalizeUrl(s.url)))) linkOwners.set(u,[...(linkOwners.get(u)||[]),e]);
  const elsewhere=(event,owner)=>!isPlaceholderVenue(event.venue?.name) && !isPlaceholderVenue(owner.venue?.name)
    && !sharesVenue(event.venue?.name,owner.venue?.name) && !sameEvent(event,owner);
  for (let i=0; i<merged.length; i++) {
    const own=current[i]; // the first entries of `merged` are this run's events, in order
    const sources=(merged[i].sources||[]).filter(s => {
      const owners=linkOwners.get(normalizeUrl(s.url));
      return s.provider === 'manual' || owners?.length !== 1 || owners[0] === own || !elsewhere(merged[i],owners[0]);
    });
    if (sources.length && sources.length < merged[i].sources.length) merged[i]={...merged[i], sources, verificationStatus: verificationStatus(sources)};
  }

  // A listing someone rejected in review (by closing its lead issue) comes off the site, matched by its link.
  // A hand-checked event is never removed this way, and a link several events share (a listing site's city
  // page used as a fallback) identifies none of them.
  const linkCount=new Map();
  for (const e of merged) for (const u of new Set((e.sources||[]).map(s=>normalizeUrl(s.url)))) linkCount.set(u,(linkCount.get(u)||0)+1);
  const rejectedLinks=new Set(Object.values(await readJson(DECISIONS_PATH,{}))
    .filter(d=>d?.decision==='rejected' && d.sourceUrl).map(d=>normalizeUrl(d.sourceUrl))
    .filter(u=>(linkCount.get(u)||0)<=1));
  const rejected=e=>!isHandChecked(e) && (e.sources||[]).some(s=>rejectedLinks.has(normalizeUrl(s.url)));
  const out=merged
    .filter(e => !rejected(e))
    .filter(e => eventPassesGeo(e, { venues }))
    .filter(e => e.curation?.status === 'published')
    .filter(e => isUnexpiredEvent(e,now))
    .map(e => withKnownVenue(e, venues))
    .map(withArea)
    .map(withOrderedVenue)
    .map(e => ({...e, categories: isHandChecked(e) ? withAddedCategories(e.categories, `${e.title} ${e.description || ''}`, e.title) : currentCategories(e.categories)}))
    .sort(compareForOutput);
  withUniqueSlugs(out, await readJson(PAST_PATH,[]));

  await fs.mkdir('data',{recursive:true});
  await fs.writeFile('data/events.json',JSON.stringify(out,null,2)+'\n');
  // Ended events keep their page for a while (see ingest/lib/past.mjs).
  // A rejected link shared by several past events (a listing site's city page) identifies none of them either.
  const keptPast=(await readJson(PAST_PATH,[])).map(withCurrentLinks);
  const pastLinks=new Map(linkCount);
  for (const e of keptPast) for (const u of new Set((e.sources||[]).map(s=>normalizeUrl(s.url)))) pastLinks.set(u,(pastLinks.get(u)||0)+1);
  const rejectedPast=e=>!isHandChecked(e) && (e.sources||[]).some(s=>rejectedLinks.has(normalizeUrl(s.url)) && (pastLinks.get(normalizeUrl(s.url))||0)<=1);
  const past=pastEvents({ kept: keptPast, previous, listed: out, rejected: rejectedPast, now, venues });
  await fs.writeFile(PAST_PATH,JSON.stringify(past,null,2)+'\n');

  // A stored event now listed under another address, because it was joined into another listing of itself.
  const pages=new Set([...out,...past].map(e => e.slug));
  const moved=previous.filter(e => !pages.has(e.slug) && !rejected(e)).flatMap(e => {
    const successor=out.find(x => x.id === e.id) || out.find(x => same(x,e));
    return successor ? [[e.slug, successor.slug]] : [];
  });
  const redirects=updateRedirects({ kept: await readJson(REDIRECTS_PATH,{}), moved, pages });
  await fs.writeFile(REDIRECTS_PATH,JSON.stringify(redirects,null,2)+'\n');

  // The review queue holds candidates from several sources (Reddit posts, thin AllEvents listings). Each
  // source that ran replaces its own candidates; a source that didn't run (a District-only run, a failed
  // adapter) keeps the ones it had. Leads someone already approved or rejected stay out of the queue.
  const ran=new Set(results.map(r=>r.source));
  const decisions=await readJson(DECISIONS_PATH,{});
  await fs.mkdir('data/review',{recursive:true});
  // Candidates queued before other sources could add any were all Reddit posts.
  const kept=(await readJson(QUEUE_PATH,[])).filter(c=>!ran.has(c.sources?.[0]?.provider || 'reddit'));
  const queued=[...new Map([...kept,...results.flatMap(r=>r.reviewCandidates||[])].map((c,i)=>[c.id ?? `#${i}`,c])).values()];
  // A thin AllEvents listing is only worth a person's check while its event is still ahead and the event on the
  // site is as thin as the listing. Once an event starts, its page stops giving details, so a listing that was
  // fine the day before reads as thin; and a listing merged with a fuller copy from another source isn't thin.
  const worthReview=c=>{
    if (c.sources?.[0]?.provider !== 'allevents') return true;
    const shown=merged.find(e=>same(e,c));
    // A date-only start counts as started at the end of its day, so a same-day evening listing is still checked.
    const start=shown?.startAt || c.startAt;
    const started=toInstant(start).getTime() + (DATE_ONLY.test(start || '') ? 24*3600_000 : 0) <= now;
    return !started && !(shown && !isThinListing(shown));
  };
  const review=pendingCandidates(queued.filter(worthReview),decisions);
  await fs.writeFile(QUEUE_PATH,JSON.stringify(review,null,2)+'\n');
  const reviewCount=review.length;
  return {published:out.length,review:reviewCount,dropped};
}
