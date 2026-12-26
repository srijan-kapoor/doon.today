// The banner at the top of the home page. One entry per season: it shows from `from` to `until` (IST days, both
// included), while `events(events, today)` finds something for it to lead to. A day is "MM-DD" when it is the same every year and
// "YYYY-MM-DD" when it moves (Holi, Diwali); give `from` and `until` the same way. A new season also needs the
// page its `href` points at.
import { newYearsEveEvents } from './newyear.mjs';

export const SEASONS = [
  { from: '12-01', until: '12-31', eyebrow: '31 DECEMBER', title: 'New Year’s Eve in Dehradun', href: '/new-years-eve/', events: (events, today) => newYearsEveEvents(events, today.slice(0, 4)) }
];

// "MM-DD" days may run over the year end ("12-26" to "01-13").
const within = (today, from, until) => {
  const day = from.length === 5 ? today.slice(5) : today;
  return from <= until ? day >= from && day <= until : day >= from || day <= until;
};

/** The first season that is on and has something to show, with how many events it has; null otherwise. */
export function currentSeason(events, today, seasons = SEASONS) {
  for (const season of seasons) {
    if (!within(today, season.from, season.until)) continue;
    const count = season.events(events, today).length;
    if (count > 0) return { ...season, count };
  }
  return null;
}
