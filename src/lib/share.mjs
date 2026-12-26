import { cardWhen, relatedWhere } from './og.mjs';

/** A link that opens WhatsApp with the event's name, time, place and page, ready to send to a chat or group. */
export function whatsappShareUrl(e, pageUrl) {
  const text = [e.title, [cardWhen(e), relatedWhere(e)].filter(Boolean).join(' · '), pageUrl].join('\n');
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
