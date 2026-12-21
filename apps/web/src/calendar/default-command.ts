import { normalizeText } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import type { DisplayCalendar } from "./calendar-groups";
import { reminderCommand } from "./reminder-command";

export type Defaults = AppSettings["calendarDefaults"];
export type DefaultChange = { [F in keyof Defaults]: { field: F; value: Defaults[F] } }[keyof Defaults];
export type DefaultRequest = Exclude<DefaultChange, { field: "calendarId" }> | { field: "calendarId"; name: string | null } | { invalid: keyof Defaults };

// Both Ask surfaces keep explicit preference requests on device, including unsupported values.
export function defaultCommand(query: string): DefaultRequest | undefined {
  const reminder = reminderCommand(query);
  if (reminder !== undefined) return { field: "reminder", value: reminder };
  const text = normalizeText(query.trim().replace(/\s+/g, " ")).replace(/^(?:please|por favor) /, "").replace(/[.!]$/, "");
  if (!text || text.endsWith("?")) return;
  if (/^(?:(?:set|change) (?:my |the )?default (?:event )?reminders?|(?:pon|configura) (?:el |mi )?recordatorio predeterminado) /.test(text) ||
      /^(?:always (?:set (?:a )?reminders?|remind me)|recuerdame siempre|siempre recuerdame) \d+ *\w+ (?:before|antes)(?: (?:my events|each event|every event|de mis eventos))?$/.test(text)) return { invalid: "reminder" };

  const duration = /^(?:(?:set|change) (?:my |the )?default (?:event |meeting )?(?:duration|length)(?: to)?|(?:pon|configura|cambia) (?:la |mi )?duracion predeterminada(?: de (?:los )?eventos)?(?: a| en)?) (.+)$/.exec(text);
  if (duration) {
    const amount = /^(\d{1,3}) *(m|min|mins|minutes?|minutos?|h|hours?|horas?)$/.exec(duration[1]!);
    const value = amount ? Number(amount[1]) * (amount[2]!.startsWith("h") ? 60 : 1) : 0;
    return value >= 15 && value <= 240 && value % 15 === 0 ? { field: "duration", value } : { invalid: "duration" };
  }

  const week = /^(?:start (?:my |the )?weeks? on|(?:set|change) (?:my |the )?(?:first day of (?:the )?week|week start) to|(?:empieza|inicia) (?:la |mi )?semana (?:el|en)|(?:configura|cambia) el primer dia de la semana (?:a|al)) (.+)$/.exec(text);
  if (week) {
    const day = week[1]!;
    if (/^(?:monday|lunes)$/.test(day)) return { field: "weekStart", value: 1 };
    if (/^(?:sunday|domingo)$/.test(day)) return { field: "weekStart", value: 0 };
    if (/^automatic[oa]?$/.test(day)) return { field: "weekStart", value: null };
    return { invalid: "weekStart" };
  }
  if (/^(?:reset (?:my |the )?week start|restablece el primer dia de la semana)$/.test(text)) return { field: "weekStart", value: null };

  const zone = /^(?:(?:set|change) (?:my |the )?(?:default |calendar )(?:event )?time ?zone to|(?:configura|cambia) (?:la |mi )?zona horaria predeterminada (?:a|en)) (.+)$/.exec(text);
  if (zone) {
    const name = zone[1]!.replaceAll(" ", "_");
    if (/^(?:automatic[oa]?|device|local|dispositivo)$/.test(name)) return { field: "zone", value: null };
    const value = ["UTC", ...Intl.supportedValuesOf("timeZone")].find((id) => id.toLowerCase() === name);
    return value ? { field: "zone", value } : { invalid: "zone" };
  }
  if (/^(?:reset (?:my |the )?default time ?zone|restablece la zona horaria predeterminada)$/.test(text)) return { field: "zone", value: null };

  const calendar = /^(?:(?:set|change) (?:my |the )?default calendar to|(?:configura|cambia) (?:el |mi )?calendario predeterminado (?:a|en)) (.+)$/.exec(text);
  if (calendar) return { field: "calendarId", name: calendar[1]! };
  if (/^(?:reset (?:my |the )?default calendar|restablece (?:el |mi )?calendario predeterminado)$/.test(text)) return { field: "calendarId", name: null };
}

export function destinations(calendars: readonly DisplayCalendar[], name: string) {
  return calendars.filter((c) => c.visible && c.writable && [c.name, c.rowName, c.label].some((label) => normalizeText(label.trim().replace(/\s+/g, " ")) === name));
}
