/**
 * A stand-in mailbox for the scaffold (plan 370, Stage 0): the screens read
 * these rows until the engine runs on the phone (Stage 1), then they go.
 */
export type DemoThread = {
  id: string;
  from: string;
  initials: string;
  /** 1…8: the person's color */
  color: number;
  subject: string;
  snippet: string;
  date: string;
  unread: boolean;
  count?: number;
};

export const DEMO_THREADS: readonly DemoThread[] = [
  { id: "1", from: "Ana Navarro", initials: "AN", color: 4, subject: "Saturday dinner?", snippet: "Are we still on for Saturday? I booked the place on Calle Ponzano for 9, tell me if that works for you and…", date: "9:12", unread: true },
  { id: "2", from: "Marta Ruiz", initials: "MR", color: 1, subject: "Lease for Calle Fuencarral 12", snippet: "Here's the final version with the clause we discussed. Please sign and send it back before Friday.", date: "8:47", unread: true, count: 3 },
  { id: "3", from: "Jonas Krüger", initials: "JK", color: 7, subject: "Q1 brief, first draft", snippet: "Attached the first pass. Mostly structure for now, the numbers are placeholders until…", date: "Yesterday", unread: false },
  { id: "4", from: "Iberdrola", initials: "IB", color: 8, subject: "Your December bill is ready", snippet: "Amount due: €84.20. Due date: December 10.", date: "Yesterday", unread: false },
  { id: "5", from: "Sofía Peña", initials: "SP", color: 2, subject: "Venue options for the offsite", snippet: "Three places so far, I'll have the quote from the second one by…", date: "Tue", unread: false },
  { id: "6", from: "Daniel Ortega", initials: "DO", color: 5, subject: "Flights for March", snippet: "Found two options through Lisbon, the earlier one gets us there before lunch…", date: "Mon", unread: false },
  { id: "7", from: "Lucía Gómez", initials: "LG", color: 6, subject: "Photos from the weekend", snippet: "Finally sorted them, here's the album. The ones from the lighthouse came out great.", date: "Sun", unread: false },
];

export function demoThread(id: string): DemoThread | undefined {
  return DEMO_THREADS.find((t) => t.id === id);
}
