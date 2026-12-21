import { fold } from "./fold";
import { MAX_TEXT } from "./sentences";

const TITLED = String.raw`(?:(?:Mr|Mrs|Ms|Mx|Miss|Dr|Dra|Prof|Sir|Sr|Sra|Srta|Don|Doña|MR|MRS|MS|DR)\b\.?\s+)*`;
const NAME = String.raw`(?<name>${TITLED}\p{Lu}[\p{L}'’-]*(?:[ \t]+(?:(?:de|del|la|van|von|der|den|di|da|y)[ \t]+){0,2}\p{Lu}[\p{L}'’-]*){0,3})`;
/** "Name Brandt", "Guest: Mr. Jonathan Hale", "Nombre: Hale", its value beside it or on the line under it */
const LABELLED = new RegExp(
  String.raw`^[^\p{L}\d\n]*(?:(?:(?:(?:Guest|Booking|Reservation|Customer|Client|Patient|Party)(?:['’]s)?\s)?[Nn]ame|NAME|Nombre(?: de la reserva| del (?:cliente|paciente|hu[eé]sped))?|NOMBRE)[ \t]*(?::[ \t]*\n?|\n|[ \t])|(?:Guest|Patient|Reserved for|Booked (?:for|by)|Titular|Paciente|A nombre de)[ \t]*(?::[ \t]*\n?|\n))[ \t]*${NAME}[ \t]*$`,
  "gmu",
);
/** "under the name Brandt", "a nombre de Hale" */
const SAID = new RegExp(String.raw`\b(?:under|in) (?:the )?name(?: of)?:?\s+${NAME}|\ba nombre de:?\s+${NAME.replace("?<name>", "?<nombre>")}`, "gu");

/**
 * Plan 523: the last name a booking is under, which is what an event for it is often called ("Lunch: Mr. Hale"). Null: it says
 * none, or one of the user's own (`own`: their names and addresses), which tells nothing apart.
 */
export function bookedFor(text: string, own: readonly string[]): string | null {
  const ours = own.map((o) => fold(o));
  // a run of spaces is one: the patterns would try every way to share it out
  const said = text.slice(0, MAX_TEXT).replace(/[ \t]+/g, " ");
  for (const m of [...said.matchAll(LABELLED), ...said.matchAll(SAID)]) {
    const last = (m.groups!.name ?? m.groups!.nombre)!.trim().split(/\s+/).at(-1)!;
    if (/\p{L}{3}/u.test(last) && !ours.some((o) => o.includes(fold(last)))) return last;
  }
  return null;
}
