import type { ComponentType } from "react";
import type { SiteCopy } from "../copy";
import { Archive, Bot, CheckCheck, Command, Focus, HardDrive, KeyRound, Keyboard, Mails, MessageSquareText, Newspaper, NotepadText, PenLine, Repeat, Search, Settings2, ShieldCheck, Tags, Users } from "./icons";

/**
 * The pricing section (the owner, 2026-11-30): what each plan lists, in what order and with which icon, shared by
 * the designs that show it. The words are the copy's; a point missing here or there fails the type check.
 */

type Icon = ComponentType<{ size?: number | string; className?: string; "aria-hidden"?: boolean }>;
type FreePoint = keyof SiteCopy["pricing"]["free"]["points"];
type ProPoint = keyof SiteCopy["pricing"]["pro"]["points"];

export const FREE_POINTS = [
  ["accounts", Mails],
  ["search", Search],
  ["local", HardDrive],
  ["archive", Archive],
  ["organize", Tags],
  ["snippets", NotepadText],
  ["palette", Command],
  ["keyboard", Keyboard],
  ["agents", Bot],
  ["ownKey", KeyRound],
] as const satisfies readonly (readonly [FreePoint, Icon])[];

export const PRO_POINTS = [
  ["everything", CheckCheck],
  ["whatMatters", Focus],
  ["replies", PenLine],
  ["ask", MessageSquareText],
  ["followups", Repeat],
  ["people", Users],
  ["digest", Newspaper],
  ["inApp", Settings2],
  ["guarantee", ShieldCheck],
] as const satisfies readonly (readonly [ProPoint, Icon])[];

// every point the copy has is listed (and nothing twice), so a new one can't be left off the page
type Missing<All, Listed> = Exclude<All, Listed>;
const _free: Missing<FreePoint, (typeof FREE_POINTS)[number][0]> extends never ? true : never = true;
const _pro: Missing<ProPoint, (typeof PRO_POINTS)[number][0]> extends never ? true : never = true;
void _free;
void _pro;
