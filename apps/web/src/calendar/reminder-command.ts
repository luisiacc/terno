import { normalizeText } from "@terno/core";

// A one-off request or an event search must never be interpreted as a preference.
export function reminderCommand(query: string): number | null | "invalid" | undefined {
  const text = normalizeText(query).trim().replace(/\s+/g, " ").replace(/[.!]$/, "");
  if (/^(?:(?:turn off|disable|remove) (?:my )?default (?:event )?reminders?|(?:desactiva|quita) (?:los )?recordatorios predeterminados)$/.test(text)) return null;
  const english = /^(?:please )?(?:always (?:set (?:a )?reminders?|remind me)|(?:set|change) (?:my |the )?default (?:event )?reminder(?:s)?(?: to)?) (\d+)\s*([a-z]+) before(?: (?:each event|every event|(?:all )?(?:my |new )?events))?$/.exec(text);
  const spanish = /^(?:por favor )?(?:recuerdame siempre|siempre recuerdame|(?:pon|configura) siempre (?:un )?recordatorios?|(?:pon|configura) (?:el |mi )?recordatorio predeterminado(?: para)?) (\d+)\s*([a-z]+) antes(?: de (?:mis eventos|cada evento|todos mis eventos|los eventos))?$/.exec(text);
  const match = english ?? spanish;
  if (!match) return;
  const unit = match[2]!;
  if (!/^(?:m|min|mins|minutes?|minutos?|h|hours?|horas?|days?|dias?)$/.test(unit)) return "invalid";
  const minutes = Number(match[1]) * (unit.startsWith("d") ? 1440 : unit.startsWith("h") ? 60 : 1);
  return minutes <= 1440 ? minutes : "invalid";
}
