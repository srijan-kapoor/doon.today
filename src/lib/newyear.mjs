// New Year's Eve is the one night when many listings look alike: the same party is sold on several sites under
// different names and venue spellings, and /new-years-eve/ gathers the night in one place.
import { istDay } from './dates.mjs';
import { areaFromText, isPlaceholderVenue } from '../../ingest/lib/utils.mjs';

const NEW_YEAR = /new\s*year|\bnye(?:\d{4})?\b|\b31st\s+(?:night|dec|celebration|party)/i;
// Words that are about the night, the city or parties in general, rather than about which party it is.
const NIGHT_WORDS = /^(?:new|year|years|newyear|newyears|s|eve|nye(?:\d{4})?|20\d\d|31|31st|dec|december|party|celebrations?|night|midnight|countdown|dehradun|doon|gala|dinner|dj|live|music|dance|grand|mega|big|biggest|special|bash|blast|fest|festival|carnival|fiesta|dhamaka|beats|vibes|bollywood|retro|neon|pool|couple|stag|package|edition|with|and|ft|featuring)$/;
const SHORT_WORDS = new Set(['a', 'an', 'the', 'at', 'in', 'of', 'on']);

const words = (value = '') => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const isNewYearsEve = (event) => istDay(event.startAt).endsWith('-12-31');

/** The words left of a title once the New Year ones are gone: "Under The Sky NYE 2027" is "under the sky". */
const partyName = (title) => {
  const left = words(title).filter((word) => !NIGHT_WORDS.test(word));
  return left.filter((word) => !SHORT_WORDS.has(word)).length >= 2 ? left.join(' ') : '';
};

// A part of a venue name that only says where in town it is: the city, or an area and its road.
const isLocality = (part) => {
  const name = words(part).join(' ');
  const area = words(areaFromText(part) || '').join(' ');
  return !name || /^(?:dehradun|dehra dun|doon|uttarakhand|india)$/.test(name) || Boolean(area) && (name === area || name === `${area} road`);
};

/**
 * The venue without the city and area around it: "Rumours | Jakhan, Dehradun" and "Rumours: Dehradun" are both
 * "rumours", while "Hotel X, Poolside" and "Hotel X, Ballroom" stay apart. Empty when it names no place
 * ("Venue TBA", "Rajpur Road").
 */
const placeName = (venue = '') => (isPlaceholderVenue(venue) || /^see \w+ post$/i.test(venue) ? ''
  : venue.split(/[|:,]/).filter((part) => !isLocality(part)).flatMap(words).filter((word) => word !== 'dehradun' && word !== 'doon').join(' '));

/**
 * Whether two listings that start at the same minute are one New Year's Eve party: both titles say New Year,
 * and they name either the same venue or the same party (at least two words that aren't about the night).
 * The caller checks the start time.
 */
export function sameNewYearParty(a, b) {
  if (!isNewYearsEve(a) || !NEW_YEAR.test(a.title) || !NEW_YEAR.test(b.title)) return false;
  const place = placeName(a.venue?.name);
  if (place && place === placeName(b.venue?.name)) return true;
  const name = partyName(a.title);
  return Boolean(name) && name === partyName(b.title);
}

/** The published events starting on 31 December of `year` that are New Year's Eve plans, not ordinary listings. */
export function newYearsEveEvents(events, year) {
  return events.filter((event) => event.curation?.status === 'published' && istDay(event.startAt) === `${year}-12-31`
    && NEW_YEAR.test(`${event.title} ${event.description || ''}`));
}
