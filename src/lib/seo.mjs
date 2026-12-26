// Search and link-preview metadata for event pages.
import { toInstant } from './ics.mjs';
import { occurrencesOf, nextOccurrence, DATE_ONLY, HAS_ZONE } from './dates.mjs';
import { priceLabel } from './sources.mjs';
import { isPlaceholderVenue } from '../../ingest/lib/utils.mjs';


// schema.org wants an offset on date-times. The event's own time zone is Dehradun's, so an instant is written as
// Dehradun time with +05:30 ("2026-12-31T19:30:00+05:30", not "...14:00:00.000Z"); a bare local time already is.
const IST_OFFSET_MS = 5.5 * 3600_000;
const schemaDate = (value) => {
  if (DATE_ONLY.test(value)) return value;
  if (!HAS_ZONE.test(value)) return `${value}+05:30`;
  const ms = toInstant(value).getTime();
  // An unreadable date is passed through: one bad value must not stop the build for every page.
  return Number.isFinite(ms) ? `${new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30` : value;
};

const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

/** Cuts at the end of the last whole sentence that fits, keeping all of the first `keep` characters and part of what follows; otherwise at a word, with an ellipsis. */
const clipSentence = (text, max, keep) => {
  if (text.length <= max) return text;
  const ends = [...text.slice(0, max).matchAll(/[.!?](?=\s|$)/g)].map((m) => m.index + 1).filter((end) => end > keep);
  return ends.length ? text.slice(0, ends.at(-1)) : clip(text, max);
};

const SITE_SUFFIX = ' — doon.today';

// Towns near Dehradun that events are listed from, which the site covers as venues but which are not Dehradun.
// "Mussoorie Road" and "Mussoorie Diversion" are in Dehradun, so they don't count.
const OTHER_PLACES = /\b(mussoorie|landour|matogi|dhanaulti|chakrata|rishikesh|haridwar|kempty)\b(?!\s+(?:road|rd|diversion|bypass)\b)/i;
// Names that are part of a bigger town.
const TOWN_OF = { landour: 'Mussoorie', kempty: 'Mussoorie' };

/**
 * The town the venue is in: Dehradun, unless its name or area names a nearby one. The address is not read: city
 * addresses often mention Mussoorie ("Malsi, Mussoorie, Dehradun"), and so does a trip "Dehradun to Mussoorie".
 */
const venueTown = (venue = {}) => {
  const own = /\b(dehradun|dehra dun)\b/i.test(venue.name || '') ? venue.area : `${venue.name || ''} ${venue.area || ''}`;
  const place = own?.match(OTHER_PLACES)?.[1]?.toLowerCase();
  return place ? TOWN_OF[place] || place[0].toUpperCase() + place.slice(1) : 'Dehradun';
};
// Stand-ins ("Venue To Be Announced", just "Dehradun") are not the name of a place.
const placeName = (name = '') => (isPlaceholderVenue(name) || /^\s*(dehradun|dehra dun)\s*$/i.test(name) ? '' : name);
const titleDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/**
 * The title tag for an event's page: "New Year Eve in Dehradun · 31 Dec — doon.today". The date always fits (the
 * name is shortened to leave room for it); "in Dehradun" is added when the name doesn't say a place and there is
 * still room. People search for an event with its city and its day, and search results show about 60 characters,
 * so a long name takes the site's name off the end before it is cut.
 */
export function eventTitleTag(e, max = 60) {
  const start = nextOccurrence(e);
  const day = ` \u00b7 ${titleDay.format(DATE_ONLY.test(start) ? new Date(`${start}T12:00:00+05:30`) : toInstant(start))}`;
  const suffix = e.title.length + day.length <= max - SITE_SUFFIX.length ? SITE_SUFFIX : '';
  const budget = max - suffix.length;
  const name = clip(e.title, budget - day.length);
  // Not for an event held in another town (Mussoorie, Matogi ...): the title would name the wrong place.
  const elsewhere = OTHER_PLACES.test(e.title) || venueTown(e.venue) !== 'Dehradun';
  const city = elsewhere || /\b(dehradun|dehra dun|doon)\b/i.test(e.title) ? '' : ' in Dehradun';
  return `${name}${name.length + city.length + day.length <= budget ? city : ''}${day}${suffix}`;
}

/** schema.org Event for Google's event rich results. */
export function eventJsonLd(e, { pageUrl, imageUrl }) {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: e.title,
    startDate: schemaDate(nextOccurrence(e)),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      ...(placeName(e.venue.name) ? { name: e.venue.name } : {}),
      address: {
        '@type': 'PostalAddress',
        // Many sources only give "Dehradun" as the address, which is the locality, not a street.
        ...(e.venue.address && e.venue.address.trim().toLowerCase() !== 'dehradun' ? { streetAddress: e.venue.address } : {}),
        addressLocality: venueTown(e.venue),
        addressRegion: 'Uttarakhand',
        addressCountry: 'IN'
      },
      // Only coordinates the ingest kept (inside the Dehradun box); an event without them simply has none.
      ...(e.venue.geo ? { geo: { '@type': 'GeoCoordinates', latitude: e.venue.geo.lat, longitude: e.venue.geo.lng } } : {})
    },
    image: [imageUrl],
    url: pageUrl
  };
  // startAt..endAt is only the outer span of an event on specific dates, so it is not offered as one run.
  if (e.endAt && !occurrencesOf(e)) ld.endDate = schemaDate(e.endAt);
  if (e.description) ld.description = e.description;
  if (e.organizer) ld.organizer = { '@type': 'Organization', name: e.organizer };
  const sourceUrl = e.sources?.[0]?.url;
  if (e.pricing?.type === 'free') {
    ld.isAccessibleForFree = true;
    ld.offers = { '@type': 'Offer', price: 0, priceCurrency: 'INR', ...(sourceUrl ? { url: sourceUrl } : {}) };
  } else if (e.pricing?.minPrice && e.pricing.maxPrice > e.pricing.minPrice) {
    ld.offers = { '@type': 'AggregateOffer', lowPrice: e.pricing.minPrice, highPrice: e.pricing.maxPrice, priceCurrency: 'INR', ...(sourceUrl ? { url: sourceUrl } : {}) };
  } else if (e.pricing?.minPrice) {
    ld.offers = { '@type': 'Offer', price: e.pricing.minPrice, priceCurrency: 'INR', ...(sourceUrl ? { url: sourceUrl } : {}) };
  }
  return ld;
}

const summaryDay = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const summaryDayTime = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/** One-line summary used as the page and link-preview description. When and where come first, so a search result that cuts the end still shows them. */
export function eventSummary(e) {
  const startAt = nextOccurrence(e);
  const dateOnly = DATE_ONLY.test(startAt);
  const when = dateOnly ? summaryDay.format(new Date(`${startAt}T12:00:00+05:30`)) : summaryDayTime.format(toInstant(startAt));
  const price = priceLabel(e.pricing);
  const head = [...new Set([`${when} at ${e.venue.name}`, e.venue.area, venueTown(e.venue)].filter(Boolean))].join(', ');
  const base = price ? `${head}. ${price}.` : `${head}.`;
  return e.description ? clipSentence(`${base} ${e.description.replace(/\s+/g, ' ')}`, 200, base.length) : base;
}
