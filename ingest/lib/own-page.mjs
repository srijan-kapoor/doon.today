// The AllEvents and District lists show only part of what is on, so an event missing from one may well still be
// on. Before the merge removes such an event, its own page is asked.
import { fetchText } from './http.mjs';
import { extractJsonLd, flattenObjects } from './jsonld.mjs';
import { stripHtml, sleep, listingNumber } from './utils.mjs';
import { istDay, eventDayRange } from '../../src/lib/dates.mjs';
import { LIST as ALLEVENTS_LIST } from '../sources/allevents.mjs';
import { LIST as DISTRICT_LIST } from '../sources/district.mjs';

// The sources whose lists are partial, each with the address its events carry when they have no page of their own.
const LISTS = { allevents: ALLEVENTS_LIST, district: DISTRICT_LIST };
const PAGE_TIMEOUT_MS = 10000;
const PAGE_DELAY_MS = 700;
const MAX_PAGES = 40;
// After this many pages in a row that couldn't be read, stop asking for more this run.
const MAX_FAILED_IN_A_ROW = 3;

const pagePath = (value = '') => { try { return new URL(value).pathname.replace(/\/+$/, '').toLowerCase(); } catch { return ''; } };
const isEventType = (t) => [].concat(t || []).some((x) => /Event$/.test(String(x)));
const title = (value = '') => stripHtml(value).toLowerCase();

/**
 * Whether a page's structured data still shows this event as going ahead on its dates. A page whose event has
 * no date doesn't: District leaves it off one that isn't on sale. Null when the page has no event data at all,
 * as a bot challenge or changed markup answers, so it says nothing either way.
 */
export function pageShowsEvent(html, event, url) {
  const all = flattenObjects(extractJsonLd(html)).filter((o) => isEventType(o?.['@type']));
  if (!all.length) return null;
  // A renamed event's address leads to a page under its new name, with the same listing number. AllEvents also
  // forwards some old addresses to a different listing, so another number, name and address is another event.
  const number = listingNumber(url);
  const own = all.filter((o) => pagePath(o.url || o['@id']) === pagePath(url) || title(o.name || '') === title(event.title)
    || (number && listingNumber(o.url || o['@id']) === number));
  const { start, end, days } = eventDayRange(event);
  return own.some((o) => {
    if (/Cancelled|Postponed/i.test(o.eventStatus || '') || !o.startDate) return false;
    const first = istDay(o.startDate);
    const last = o.endDate ? istDay(o.endDate) : first;
    return days ? days.some((day) => day >= first && day <= last) : start <= last && end >= first;
  });
}

/**
 * Returns `check(event)` for one run, answering 'on', 'gone' or 'unknown' (a page couldn't be read, or the run
 * has asked enough, so nothing is known). An event with no page to ask is 'gone'.
 */
export function createPageCheck({ fetchPage = fetchText, delayMs = PAGE_DELAY_MS, max = MAX_PAGES } = {}) {
  let fetched = 0, failedInARow = 0;
  return async function check(event) {
    const pages = (event.sources || []).filter((s) => LISTS[s.provider] && s.url && s.url !== LISTS[s.provider]);
    let answer = 'gone';
    for (const { url } of pages) {
      if (fetched >= max || failedInARow >= MAX_FAILED_IN_A_ROW) return 'unknown';
      if (fetched > 0 && delayMs) await sleep(delayMs);
      fetched++;
      try {
        const html = await fetchPage(url, { timeoutMs: PAGE_TIMEOUT_MS });
        failedInARow = 0;
        const shown = pageShowsEvent(html, event, url);
        if (shown) return 'on';
        if (shown === null) answer = 'unknown';
      } catch (error) {
        // "Not found" and "Gone" are answers; anything else says nothing about the event.
        if ([404, 410].includes(error?.diagnostics?.status)) { failedInARow = 0; continue; }
        failedInARow++;
        answer = 'unknown';
      }
    }
    return answer;
  };
}
