# Scheduling corpus (plans 511, 514)

`round3.json`: the conversations the calendar test team wrote in its third round, all fictional (`example.org`), each with the line it should get. Read by `scripts/ai-real/scheduling.real.ts` through `scheduling-score.ts`.

Each case has `messages` (`from`, `email`: `me` for the user, `text`, `at`: minutes after Thursday, October 22, 2026, 9:00 in Mexico City), and `want`, one or more right answers separated by ` | `:

- `add 10-23 15:00-15:30, 10-24 09:00`: the times to add, in Mexico City; `~` instead of `-` is a window to pick from
- `move 10-30 09:00`: the event's new time
- `cancel`, `ask` (the line should say it may have changed, or ask to check), `quiet` (no line)
- `@10-29 14:00-16:00 Title`: an event already in the calendar, made from the first message (from the conversation itself when it has one message)

`list` and `copied` mark mail from a list, or that only copied the user.
