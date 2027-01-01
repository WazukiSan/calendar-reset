# calendar reset

**Your new year already has meetings on it. This shows you how many hours, and helps you win some back.**

Try it: https://wazukisan.github.io/calendar-reset/

It opens on a made up sample calendar, so you can play with it before you add your own.

<p>
<img src="docs/booked.png" width="32%" alt="Sample calendar: 467 hours already booked in 2027">
<img src="docs/choices.png" width="32%" alt="A list of repeating meetings with the choices Keep, Cut to 30 min, Every other one and Drop">
<img src="docs/won-back.png" width="32%" alt="The same calendar after the suggested reset: 178 hours won back">
</p>

## What it does

1. Reads a calendar export from Google Calendar, Outlook for desktop or anything else that writes .ics files.
2. Adds up every meeting already booked for the year, including the ones that repeat forever.
3. Lists your repeating meetings, biggest first. Keep each one, shorten it, hold it every other time or drop it, and watch the year redraw.
4. Finds the weekly slots worth protecting and gives you focus blocks to import.
5. Writes a short, polite note for each meeting you want to change.

It also shows what last year looked like: total hours, your fullest day, how often meetings ran back to back, and how many days had no free two hours.

## Your calendar stays with you

There is no server, no account and no analytics. The whole tool is one HTML file, and its content security policy starts with `default-src 'none'`, so the browser refuses any network request the page tries to make. Turn off your wifi and it still works. You can also download `index.html` and open it straight from your disk.

It ignores descriptions, locations and meeting links. The picture it saves has totals only, with no titles, names or dates.

If it is a work calendar, check your company's rules before you export it.

## What counts as a meeting

Something with a start and end time and at least one other person on it. These are left out, and the page tells you how many: all day events, anything you declined, anything marked free, cancelled events, and anything longer than 12 hours. You can switch to counting everything with a time on it.

Two meetings at the same time count once in your totals. From February on, the page counts only what is still ahead of you this year.

## The suggested reset

One button applies a starting point, on rules simple enough to argue with:

| Meeting | Suggestion |
|---|---|
| One on ones | Keep |
| Anything rarer than every two weeks | Keep |
| Eight or more people | Every other one |
| 30 minutes or less, three or more times a week | Every other one |
| 45 minutes or more, weekly | Cut to about half |

It cannot tell a good meeting from a bad one. That part is yours.

## How it is tested

Repeating events are where calendar code goes wrong, so that part is checked against an independent implementation. The tests expand 600 random recurrence rules and compare all 53,986 dates with the ones [python-dateutil](https://github.com/dateutil/dateutil) produces. Other tests cover daylight saving changes, Outlook's time zone names, moved and cancelled dates, split series, zip files, and the built page itself running start to finish in jsdom.

```bash
npm ci
npm test
```

## Run it in a terminal

```bash
node cli.mjs my-calendar.ics --year 2027
```

## Change it

Everything is plain JavaScript in `src/`, with no runtime dependencies. `node build.mjs` folds it into `index.html`.

| File | Job |
|---|---|
| `src/ics.js`, `src/zip.js` | Read the export |
| `src/rrule.js`, `src/tz.js` | Repeating events and time zones |
| `src/analyze.js` | Meetings to hours |
| `src/plan.js` | Choices, suggestions, focus blocks, notes |
| `src/grid.js` | The year grid and the picture |
| `src/app.js`, `src/page.html` | The page |

## What it does not do yet

* Hourly repeats, and a few rare yearly patterns, are not read. The page tells you when it meets one.
* It assumes a meeting with no end date runs all year, holidays included.
* Some Outlook exports leave out who was invited. Then everything with a time on it is counted, and the page says so.

## License

MIT, by Daniel Stubblefield at [River City Consulting](https://rivercity-consulting.com). The Archivo font in `src/fonts` is under the SIL Open Font License.

Also by me: [recruiter-match-agent](https://github.com/WazukiSan/recruiter-match-agent), which checks a resume against a job post and quotes the line that proves each match.
