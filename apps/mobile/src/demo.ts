/**
 * A stand-in mailbox for the scaffold (plan 370, Stage 0): the screens read
 * these rows until the engine runs on the phone (Stage 1), then they go.
 */
export type DemoThread = {
  id: string;
  from: string;
  /** 1…8: the person's color */
  color: number;
  subject: string;
  snippet: string;
  /** when the last message came, ms */
  at: number;
  unread: boolean;
  messageCount: number;
};

/** `days` before today at hh:mm, local time */
function ago(days: number, hours: number, minutes: number): number {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, hours, minutes).getTime();
}

export const DEMO_THREADS: readonly DemoThread[] = [
  { id: "1", from: "Ana Navarro", color: 4, subject: "Saturday dinner?", snippet: "Are we still on for Saturday? I booked the place on Calle Ponzano for 9, tell me if that works for you and…", at: ago(0, 9, 12), unread: true, messageCount: 1 },
  { id: "2", from: "Marta Ruiz", color: 1, subject: "Lease for Calle Fuencarral 12", snippet: "Here's the final version with the clause we discussed. Please sign and send it back before Friday.", at: ago(0, 8, 47), unread: true, messageCount: 3 },
  { id: "3", from: "Jonas Krüger", color: 7, subject: "Q1 brief, first draft", snippet: "Attached the first pass. Mostly structure for now, the numbers are placeholders until…", at: ago(1, 17, 30), unread: false, messageCount: 1 },
  { id: "4", from: "Iberdrola", color: 8, subject: "Your December bill is ready", snippet: "Amount due: €84.20. Due date: December 10.", at: ago(1, 7, 5), unread: false, messageCount: 1 },
  { id: "5", from: "Sofía Peña", color: 2, subject: "Venue options for the offsite", snippet: "Three places so far, I'll have the quote from the second one by…", at: ago(2, 12, 40), unread: false, messageCount: 2 },
  { id: "6", from: "Daniel Ortega", color: 5, subject: "Flights for March", snippet: "Found two options through Lisbon, the earlier one gets us there before lunch…", at: ago(3, 19, 2), unread: false, messageCount: 1 },
  { id: "7", from: "Lucía Gómez", color: 6, subject: "Photos from the weekend", snippet: "Finally sorted them, here's the album. The ones from the lighthouse came out great.", at: ago(4, 10, 15), unread: false, messageCount: 1 },
];

export function demoThread(id: string): DemoThread | undefined {
  return DEMO_THREADS.find((t) => t.id === id);
}
