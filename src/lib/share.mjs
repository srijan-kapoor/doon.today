import { cardWhen, relatedWhere } from './og.mjs';
import { eventDayRange } from './dates.mjs';

const day = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const asDay = (value) => day.format(new Date(`${value}T12:00:00+05:30`));

// An event that runs over several days gives both ends: its start alone reads as over once it is under way.
function shareWhen(e) {
  const { start, end, days } = eventDayRange(e);
  return !days && end > start ? `${asDay(start)} – ${asDay(end)}` : cardWhen(e);
}

/** A link that opens WhatsApp with the event's name, time, place and page, ready to send to a chat or group. */
export function whatsappShareUrl(e, pageUrl) {
  const text = [e.title, [shareWhen(e), relatedWhere(e)].filter(Boolean).join(' · '), pageUrl].join('\n');
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
