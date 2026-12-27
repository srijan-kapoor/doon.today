// A saved build may be days old. Regroup ongoing and recurring events for the reader's IST day.
const untilFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
export const atNoon = (day) => new Date(`${day}T12:00:00+05:30`);

/**
 * Moves each row into a section for the day it is listed under as of `today`, removing rows that are over, and
 * puts community events first within a day. Returns the new sections, soonest first, for the caller to place.
 */
export function regroupByDay(document, rows, today, { headingTag, dateFormat }) {
  const groups = new Map();
  for (const row of rows) {
    const { startDate: start, endDate: end, days } = row.dataset;
    const day = days ? days.split(' ').find((d) => d >= today) : end < today ? undefined : start < today ? today : start;
    if (!day) { row.remove(); continue; }
    if (!groups.has(day)) {
      const group = document.createElement('section');
      group.className = 'day-group';
      group.dataset.date = day;
      const heading = document.createElement(headingTag);
      heading.textContent = dateFormat.format(atNoon(day));
      group.append(heading);
      groups.set(day, group);
    }
    const time = row.querySelector('.event-time');
    time.textContent = !days && start < today ? `Until ${untilFormat.format(atNoon(end))}` : time.dataset.startTime;
    groups.get(day).append(row);
  }
  document.querySelectorAll('.day-group').forEach((group) => group.remove());
  const sorted = [...groups.values()].sort((a, b) => a.dataset.date.localeCompare(b.dataset.date));
  for (const group of sorted) {
    const groupRows = [...group.querySelectorAll('.event-row')];
    [...groupRows.filter((r) => r.dataset.community), ...groupRows.filter((r) => !r.dataset.community)].forEach((row) => group.append(row));
  }
  return sorted;
}
