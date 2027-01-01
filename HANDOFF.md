# Handoff — where WiseWage actually is

**If you are a session picking this up, read this first, then `PLAN.md` for the
architecture.** This file is the current state and the road ahead. `PLAN.md` is the
professions/multi-job design and has not changed.

Current build: **v114**. 18 guards, 1065 engine assertions, 86 UI suites. All three run in CI on every push.

---

## What this app is, and the three constraints that shape every change

A single-file PWA for tracking hourly pay. One `index.html` (~13,500 lines) with an inline
`<style>` and one `<script>`. No build step, no bundler, no framework, no runtime
dependencies. Hosted as a static site on GitHub Pages; installed to the Home Screen and used
almost entirely on an iPhone.

Three constraints, all load-bearing:

**1. The engine fence.** Everything between `/* ==ENGINE-START== */` and
`/* ==ENGINE-END== */` is extracted verbatim by `tests/pay-engine.test.mjs` through
`new Function(...)`. Nothing inside it may touch `document`, `state` or `localStorage` —
that is what makes it extractable. The style inside the fence is **strict ES5**: `var` and
`function` declarations only, no `const`, no `let`, no arrow functions, no template
literals. There are ~520 declarations in there and exactly zero violations; keep it that
way. To expose a new engine function to the tests, add its name to the returned object in
`tests/pay-engine.test.mjs`.

**2. There is no server.** No backend, no API routes, no database, no edge runtime.
Anything placed in `index.html` is readable by anyone who opens the page, so there is
nowhere to keep a secret. All data lives in `localStorage` under `payclock.v1`, plus
IndexedDB for filed photos. This is why the photo scanner uses the user's own API key held
on their device — see *Scanning* below, which is also the first thing slated to change.

**3. GitHub Pages serves every project a user publishes from one origin.** Clearing site
data to fix this app destroys the stored data of every other project that user has
published. Never advise it. `fresh.html` and the in-app refresh button exist precisely so
nobody has to.

---

## Testing discipline — read this before you trust a green run

`npm test` runs the guards and the engine suite. Neither needs anything installed and
together they take about four seconds, so there is no excuse for skipping them.
`PW_CHROME=/opt/pw-browsers/chromium-1194/chrome-linux/chrome TZ=America/Chicago node
tests/run-ui.mjs` runs all 74 browser suites and takes ~19 minutes.

**CI runs all three on every push and pull request** —
`.github/workflows/checks.yml`. Until it existed, the tests ran only because whoever
was writing the code chose to run them, which is the same party the tests are meant to
check. Two bugs that cost money shipped live and passed every suite under that
arrangement. If CI is red, the build is not green, whatever a local run said.

**Run exactly one thing at a time.** Several suites assert on live clocks and running
money totals. Two regressions in parallel, or a suite running alongside a full run, makes
them fail by a few cents or a second — and those failures look exactly like arithmetic
bugs. This has already cost more than one wrong diagnosis in this repository. Before
trusting a result, confirm nothing else is running (`pgrep -c chrome` should be 0).

CI splits the suites with `--shard=N/5`, which does not break that rule: a shard is a
separate machine and is still serial within itself. Do not use `--shard` to run two
slices side by side on one box.

**A rule only covers what the fixture renders.** `smoke.mjs` enforces the 44px touch
minimum over every `button`, `input` and `select`, but it filters on
`offsetParent !== null` — so it measured only controls that were actually on the page, and
its fixture seeded one shift and nothing else. Every control that needs *data* to exist was
never measured. That is how a 12×14px button that gave away a paid day off shipped under a
passing test. The fixture now seeds an allowance with a day spent, a holiday and a shift,
**and asserts it rendered them**, because a fixture that silently fails to populate leaves
the rule passing while measuring nothing — the same bug one level up. When adding a
sweeping rule like that, check what the fixture actually puts on screen, and prove the rule
fails without the fix: removing the fix should make it report `bankdot:27`, and it does.

**The guards are the cheap half of the gate** (`tests/guards.mjs`). They are static, so
they catch things a browser suite can miss entirely — an id collision in markup that is
not currently rendered, a `document` reference on an engine path no test happens to
execute, a version bump applied to one of the two constants that must match. Each guard
carries a note saying which real failure put it there. Add to them when something gets
through; they cost nothing to run.

**A flaky test is worse than a failing one.** Four have been found and fixed here, and
every one first presented as a money bug:

| Symptom | Actual cause |
|---|---|
| `$77.05 vs $77.03` | Test read the *rendered* figure; the display repaints once a second, so under load it compared a stale number to a fresh one |
| Signature not saved | Test reused a canvas bounding box measured before a reflow |
| New build not arriving | The refresh button raced its own service-worker unregistration |
| Drifting totals across many suites | Two full regressions running at once |

If a test fails on a timing or money assertion, check contention first, then look for a
stale read, before touching the engine.

---

## The Android test app (android/)

The web page packaged in a small native app, so it can ask "You're at work. Clock in?" when the
phone arrives at a saved spot. See `android/README.md` for install, privacy and signing.

- The page knows it is inside the app by `window.WiseWageAndroid` (`ARRIVE`). Every arrival screen
  is gated on it, so browsers and the iPhone Home Screen app are unchanged.
- The phone never tells the page where it is. The page tells the phone only: clocked in or not,
  and each weekday's start.
- `tests/ui/atwork.mjs` covers the page side with a stand-in bridge. **The native side (permissions,
  geofence, notification) can only be tested on a real Android phone.**
- `.github/workflows/android.yml` builds the APK and posts it to the `android-test` pre-release.

---

## What the app does now

| Card | What it is |
|---|---|
| Clock (`hero`) | Punch in/out, live earnings, auto clock-in, auto-stop, backdating both ends |
| Earnings (`totals`) | Today / this week / period, with each kind of paid leave on its own line |
| Pay period (`period`) | Where the current cheque stands, history by period |
| Shift log (`log`) | Every punch, editable, with the before/after overtime split |
| Floaters & sick days (`banks`) | Paid-day-off balances |
| Year to date (`ytd`), OT outlook (`ote`), Quick pay calculator (`calc`) | |
| Production (`units`), My contract (`salary`) | Non-clock professions — see `PLAN.md` |
| Custom data (`sheet`) | A generated paper time sheet with signature and filed photos |
| Scan a time card (`scan`) | Photograph a punch card, read the stamps, reconcile |

**Lite and Full** (`state.mode`). One CSS class over the same app, not a second app. Lite
shows fewer cards; it never records less, and the ledger is identical on both sides of the
switch — there are tests asserting exactly that. A user with no stored mode is treated as
Full, so nobody's existing install changes.

The rule that governs it, learned the hard way: **if behaviour runs in a mode, its controls
must be reachable in that mode.** Auto clock-in was briefly hidden in Lite while its timer
kept firing, leaving a feature starting shifts that the user could not see or switch off.

**Overtime** supports six regimes including 8-and-40 and FLSA §7(j), plus an off-day rule
(a day outside the roster pays overtime from the first minute, off by default).

---

## A clock nobody closed

Reported from real use: a punch left running for weeks, its live figure climbing thousands
of dollars past anything worked. Three things were true, and only the third was a bug.

**A scheduled end never stopped anything.** `schedEnd` is an overtime boundary, a time-card
figure and a holiday yardstick. Nothing used it to end a shift. The only auto-stop was the
duration tickbox (`planOn`), which is a different feature behind a different switch, so
somebody who set a rostered finish and expected the clock to respect it was out of luck.

**The forgotten-shift banner worked.** It is easy to look at this incident and blame the
banner, and that is wrong: it asks *and* offers the correct end in one tap, and that is what
rescued the record. Do not "fix" it.

**The counting was the bug.** The figure kept climbing while the question went unanswered,
because answering needs the app open and the app was shut.

### What it does now

`cfg.autoOut` (**off** by default) closes a shift at its rostered end, retroactively, on the
next open — nothing can fire at 22:30 in a closed page, so the end is reconstructed rather
than scheduled. It raises `state.otAsk`, the "worked overtime?" prompt: first thing in the
clock card, above the money, 44px targets, **in stored state** so closing the app cannot
answer it, alive until the next rostered shift is due. Answering "yes" takes a time and
accepts the earliest reading of it that is after the clock-in and not in the future — so it
corrects an end *earlier* than the cut as readily as later.

`liveAccrualCap` is the unconditional half, and the important one. Past a day on the clock
the live figure freezes at the end the banner is already offering, and **nothing is banked**.
That restraint is deliberate: writing a shift nobody confirmed is the one thing this app has
never done, `tests/ui/shortcut.mjs` and `smoke` both assert it by name, and an invented end
in a pay record is worse than an open question. The label reads "paused, see below" so a
stalled number explains itself, and "No, it is still running" lifts the cap — which is also
the "let it keep going" option that was asked for.

Two traps found while building it, both worth knowing:

- **The live shift is built in several places.** `liveSession()` looked like the chokepoint
  and was not: four renderers assembled their own row inline, so the cap reached some figures
  and not the big one on the clock card. They all route through it now. If you add a figure
  derived from the running shift, use `liveSession`.
- **`forgotDismissed` belongs in the ledger cache key.** The cap depends on it, so leaving it
  out meant answering "it is still running" changed nothing until something else happened to
  move the key.

### Also fixed here

A backup taken mid-shift silently lost the running clock: `activeAdj` was exported and
`activeStart` was not. Found in a real backup file. `activeStart`, `autoLast` and `otAsk` are
all written now. Restoring an old file can therefore bring back a weeks-old clock, which used
to be the argument against writing it — safe now, because the cap freezes it on arrival and
the banner asks.

### Open, from the same backup

- **A schedule can be wrong without anything saying so.** One real install held a rostered
  shift that matched neither the owner's stated hours nor their logged pattern, and every
  roster-derived figure had been quietly using it. Nothing in the app sanity-checks the
  roster against the log. A "your shifts do not look like your schedule" nudge would have
  caught it months earlier.
- **Auto clock-in and the DST boundary.** In that log, the shift on the day US daylight
  saving ended began an hour off the configured auto time. One data point, not a diagnosis:
  `checkAutoIn` builds its target with `dkey`/date parts, so it needs reading before anyone
  claims either way.

---

## A roster nobody ever checked

The roster is quietly load-bearing — overtime either side of a shift, the decimal time card,
holiday eligibility and the what-if all measure against it. Nothing validated it, so one
real install carried a rostered shift matching neither the owner's stated hours nor their
logged pattern, and every derived figure was wrong in the same direction for months without
one number ever looking odd. It surfaced as a what-if reporting 0.80 h outside the shift for
somebody going in an hour and a half early: correct arithmetic, wrong yardstick.

`schedDrift` compares the roster with the median start and end of recent shifts and fires in
**one direction only** — when the roster is WIDER than the shifts actually worked. Nobody
consistently works less than they are rostered for, so that is a roster that is wrong. The
other direction is overtime, which is the thing this app exists to count; warning about it
would nag the people using it correctly, and a warning that fires on normal behaviour is one
nobody reads.

**It does not offer to fix the times, and that restraint cost a rewrite to arrive at.** The
first version had a "Use my usual times" button that copied the median in. The roster is the
hours somebody is *rostered* for; the median of what they work includes their overtime, so
writing it in moves the line overtime is measured against and quietly stops that overtime
being claimable. Measured on the log it was built from, it cut the claimable figure from
3.00 h to 1.73 — a fix, labelled as such, that took 1.27 h a day off what could be claimed.
It now opens the field and gets out of the way, because only the person knows their
contracted hours. `tests/ui/scheddrift.mjs` asserts the roster is left untouched, and prices
the difference so nobody reintroduces the "helpful" version.

## A Save button in every settings group

Settings have always written on change, so nothing was ever lost — but being asked to trust
a pay record is not the same as being shown, and the owner's words were that it "just does
not feel right" to change a time and have nothing to press.

A button that only reassured would be a placebo, and two attempts at this one were exactly
that before the tests caught them:

- The first relied on blur firing `change`. True for a real edit, but it depends on an event
  the browser owns rather than anything this code does.
- The second dispatched `change` explicitly — on `document.activeElement`, read inside the
  click handler. By then the click had already moved focus to the button, so it committed
  the button. It looked right and did nothing.

The focused field is therefore captured on `pointerdown`, before focus moves. And only that
field: firing `change` across a whole group would run every handler in it, and the holiday
preset select replaces the holiday list while the allowance select adds an allowance. Both
are safe today because they blank themselves and bail on empty, but a Save button whose
safety rests on auditing every handler in the app forever is a trap waiting to be sprung.

The rows are built from the group list rather than written into the markup, so a group added
later gets one without anybody remembering to.

---

## Past pay periods, and the Refresh button

Pay periods are not records. They are counted off from `periodAnchor`, so nothing about one
can be edited; only the shifts inside it can. The shift log takes a period (`logPeriod`, not
stored, so the app always opens on the current one), and add, edit, delete and clear all act
on whatever it is showing. "Previous pay periods" has a button on each row that jumps there.
Two things to keep: the picker and the past list only rewrite their markup when it changes,
because the heavy render runs every second and would shut an open picker; and "Clear this
period" is limited to the active job.

The Refresh button in the header copies FleetStep's: ask the service worker to `update()`,
then reload. The page is already fetched network-first, so the reload is what brings the new
build in. The build number sits on the button so an update can be seen to have arrived.

---

## Asking before today's shift

Closing a forgotten clock used to let auto clock-in start today's shift in the same render,
backdated, which read as a failed clock-out and left stray entries. `holdAutoIn` (called in
`clockOut` before the render) marks the day when the closed shift was running across today's
auto time and ended before it; `checkAutoIn` then waits for a yes or no. The "Ask me first"
box under auto clock-in (`state.autoAsk`, on by default) turns it off.

---

## OT badge (v105)

A small "OT" pill (`#otPill`) sits beside "On the clock" whenever the running shift is in
overtime, in the open card and the folded strip.

## Net pay from a pay stub (v105)

`stubPlan` (engine) turns one period's gross and deduction lines into the net settings:
taxes are computed (FICA, state rate read back from the cheque, federal from brackets unless
the cheque differs widely; a blank federal line means exempt), retirement lines become
percentages of gross, everything else is the same dollars every cheque. Loans against a 401k
are fixed. It changes nothing until "Use these", and shows the cheque's total against the
app's. Input is a photo (`scanCallModel` with `STUB_PROMPT`, needs the user's key; the photo
is not stored) or typed lines (`parseStubText`). No real stub figures belong in this repo.

Tapping the big number flips gross and net once deductions are configured.

## First-run walkthrough and light or dark (v107)

Setup is one question a screen (`.wzstep[data-wz]`, order in `WZ_STEPS`; Lite skips `hol`
and `off`). Every field kept its id, so `readSetup`/`saveSetup` are what they were. `wzProblem`
refuses on the screen where the answer can be fixed. No workday is pre-ticked. A paid day off
ticked with no number is refused rather than dropped. "Yes" on the last question opens the
deductions after saving. UI suites reach a field with `go(page, selector)` from `tests/walk.mjs`.

The sun and moon beside the title (`setLook`) swap between two remembered looks; `theme().other`
holds the one not showing. Unvisited sides are Paper and Pure black. A new install starts on
Pure black; an existing user who never chose stays on Midnight. `body.lightlook` puts solid
panels where the CSS draws dark glass, and a dark strip behind the iPhone status bar (not yet
seen on a real phone). There is deliberately no light/dark question in the walkthrough.

## Split shifts are asked on first run (v112)

A split-shift worker opened the link and was never asked; split shifts were only in Settings. The
walkthrough now has a `split` screen after the shift hours (Lite too): No by default; Yes asks
which of the ticked workdays, one pair of times, and the pay during the split (not paid by
default). Different times on different days are still set in Settings, Your schedule. Someone
already set up is not asked again.

## Asking the setup questions again (v114)

`?setup` on the link, or Settings → More → Answer the setup questions again, reopens the
walkthrough filled in with the current answers (`startRerun`). Each question has a **Keep as is** box (`wzMark`/`wzPutBack`):
ticked until the answer changes, and ticking it again restores the old one. Only changed answers are written
(compared with `readSetup()` taken at the start); shifts and `daysOff` are never touched, custom
holidays and per-day split times survive, and Lite leaves time off alone. On iPhone a link opens
Safari, which keeps separate storage from a Home Screen app, so those users need the button.

## Calendar: only payday is green (v113)

Worked days are grey with green hours; payday alone is filled solid green (`.calcell.payday`,
still announced as "payday" to screen readers) and the PAY word is gone. Days outside the shown
pay period stay dimmed.

## Shift log buttons on top, and two Settings bugs (v113)

Edit shift, + Add shift, Delete shift sit in one row above the list; More holds Add holiday shift
(the editor with Holiday picked), the absence button when make-up is on, Export CSV and Clear this
period. The editors and prompts moved up with them. Ticking a day's split shift in Settings now
starts blank (a guessed 1-5 PM showed an error on an 8-hour day and still took the hours off).
Holiday rows stack on phones so the delete button stays on screen.

Settings is eight rows, each showing its current answer: Pay & overtime, Payday, Work days &
hours, Holidays & days off, Take-home pay (opens the deductions card), Look & sound, Backup &
updates, and More (Lite or Full, jobs, contract groups, premiums, scanning). The groups are the
same `details.cfgsec` elements with the same ids; `gNet` and `gMore` are new and have no Save.

## The coming paycheck and missed days (v106)

The figure under the clock follows the GROSS / NET switch. GROSS is what has been earned in the
period so far. NET is the **paycheck the period is on course for**, with "expected gross"
beneath: `restOfPeriod()` (engine) adds the standard hours still to come to the real log, so it
starts at 80 h and every fixed deduction comes off in full. A rostered day that has ended is
judged on the log; booked paid leave and holidays fill their own day; anything recorded as an
absence ("Call or Schedule off?", or FMLA) comes off ahead of time.
"Call or Schedule off?" lists the leave balances first (sick elective, floater, with what is left),
then unexcused and excused absence; a balance books a paid day through the same
`dayOffProblem()` rule as the Paid days off card. A sick elective is straight and earns no
overtime credit; a floater does. Stored balances still named "Sick day" or "Floating holiday"
are renamed on load. Days counts scheduled days, so days off are stepped over; a
balance books all of them or none. The "Out of the hole" view still
counts from what is earned. There is no separate option for any of this.

"Your deductions" (`#netsetup`) is a folding card near Paid days off. It opens as a read-only
list (`#dedView`); **Edit** shows the form (`#dedEdit`), Cancel restores what was there, and
folding it mid-edit is a Cancel. Open one card with `setCard()`, not `applyCols()`, which
re-applies every card's stored state.

## Clock figures (v104)

Each figure on the clock card is named above itself, large: "this shift" and "pay period total".
The rate-per-minute and live-total line under a running figure was removed as noise; `#liveline`
now shows only "ready at" when clocked out and the unpaid-lunch pause.

## Minimalist workflow (v103)

Clock-first layout, current payday directly below period earnings, calculation-only Run action,
aligned What If inputs, a compact Shift Log header, one Earnings card with Pay period and
Pay period progress subsections, and grouped Time Card Tools. Contextual settings hide inactive
parameters without changing saved values; rarely used inputs live in disclosures. Sheet preview,
calculator, scanner, YTD and OT outlook prioritize the primary task; extras remain reachable.
Theme-aware input surfaces and shorter onboarding copy. All financial engine functions remain
byte-identical with v102; display-only summary fixes align overnight workday ownership, extra
lunch deductions and the OT badge. Do not publish from main before exact candidate CI is green
and Curtis approves.

## Automatic clock controls (v102)

Auto clock-in and the worked-hours auto-stop target are adjacent; auto clock-in days
and the forgotten-shift confirmation preference follow. The small info disclosure
explains backdating, the separate scheduled-end option, and the workday attribution
already used by the Earnings tile. The old midnight-reset help was stale; neither the
pay engine nor persisted preferences were altered by this redesign. Different daily hours still drive
auto clock-in via `timesOn`, and split-day controls remain available while clocked in.

## Hours per day, and split shifts

Every reader of the roster goes through `timesOn(cfg, day)`; `cfg.schedStart`/`schedEnd` are
only the usual hours. Do not read them directly. With `perDay` on, auto clock-in uses the
day's own start and `autoAt` is ignored.

A split is stored on the shift (`session.split = {from, to, pct}` or `{from, to, rate}`), stamped with the
percentage so changing the setting does not rewrite history. `paidSpans` returns only the two
worked pieces, so overtime, scheduled hours and the OT slip never see split time; the ledger
prices it separately at `pct` of the rate. `splitOt` decides whether it fills the overtime
buckets. A split may be unpaid (the default), a dollar rate, or a percentage; unpaid time is left out of the ledger entirely. A split day takes no unpaid lunch. While running, the split is `state.activeSplit`,
kept per job like `activeAdj`; `liveSession` carries it.

Operators usually punch out for the split and back in. `backFromSplit` reopens the first half
with the gap as its split, so both halves share one overtime allowance; on a rostered split day
the ordinary Clock In does it. A roster split on a running clock is marked `planned` and is
dropped if they punch out before it ends.

Not done: the time-card scanner reads a split day as two separate shifts, and the first-run
setup does not ask about either option.

---

## The calendar (v108, v109)

One month at a time, turned with the arrows or a sideways swipe. There is deliberately no
scrolling list of months: that is what walked years into the past under iOS momentum.

It lives in the Calculator section. The payday line on the clock card opens it full screen
(`#openCal` → `#calFull`); `#qCalBody` is **moved** between the two places, so there is one
calendar, not two. It is always on; `calCal.on` is no longer read.

`calendarPlan()` (engine) is the only source of its figures. A day with a logged or running
shift is **worked**: priced by the real ledger with the real settings, so it matches the clock
screen, and whatever was typed there is ignored (not deleted). Any other day with typed hours
is **planned**: a synthetic shift at the scheduled start, lunch not deducted, priced on top of
the log so weekly overtime lands where it really would. Tapping the month name shows the year.

**Nothing below the grid may move when the month changes** (v109). The grid is always six weeks,
the card has a fixed number of lines, and the Paid holidays row stays for as long as the job has
holidays, listing the viewed year's even when nothing was logged in it. `tests/ui/cal.mjs` walks
three years at 320 and 390 px to hold this.

---

- **One pay period is picked out** on the grid (`calSelected`): the last one touched if on
  screen, else today's, else mid-month. The card's arrows (`calPeriodStep`) walk the periods and
  turn the month only when the next one would not all be on it. The grid is always six full
  weeks, neighbours' days included, so a period is never cut at a month end.
- **"What if I work all my days?"** types hours into the period's rostered days still to come
  (`calFillable` calls `restOfPeriod` with `whole` set: full scheduled shifts, not the paycheck
  estimate's share of 40 h a week; a day booked off for 8 h or more is skipped).
  Holidays are left to the holiday rule. When nothing is left to fill, the same button clears
  that period's planned hours, on a second tap. Periods longer than the six-week grid can only be
  partly highlighted; the card still gives the whole period.
- The full-screen header is sticky: the ✕ used to scroll under the iPhone's clock.

## The holiday rule

As described from real use: a holiday on a rostered day pays whether or not it is worked; on
a day off it pays only if worked (`holidayOffDayPays: 'worked'`; `true` and `false` remain
selectable). The scheduled day either side is required in both cases, and holiday hours do
not count toward overtime. "Worked" the holiday is judged by the day the shift belongs to, so
the evening before running past midnight does not count. Settings saved earlier are moved to
this once (`holRule`). The pay calendar applies the same rule to typed days, treating a
scheduled neighbour that has not happened yet as worked.

---

## Scanning — and why it is about to move

Photograph a punch card; a vision model returns strict JSON of the stamps; deterministic
code pairs them into shifts and checks them; a review screen shows every row; only ticked
rows are written, as one undoable batch.

The model never writes anything. It proposes. Five deterministic layers stand between the
proposal and the data, and the reason is the single most important lesson in this feature:

> **A misread digit produces a valid time.** `1:18` read as `4:18` parses, validates and
> passes every format check — then silently pays three hours nobody worked.

The subtlest failure found so far: when one punch is missing, the parity of the whole
stream flips and every pair after it becomes the *gap between* two shifts wearing a shift's
clothes. On a real card, dropping any one of eight punches produced wrong hours every time,
and in four of eight cases **every pair came back unflagged**. The engine cannot catch this
— it has no idea what time the user starts. `scanReview()` does, by checking each pair
against the roster. That is why the reconcile layer is not optional.

**Status:** everything after the reading is proven against a real photographed card.
The browser→API call works (verified: HTTP 200, ~37 s for a full card, 549 KB upload).
It currently needs the user's own Anthropic key, stored on their device.

---

## The road ahead

### 1. WiseWage AI edition (paid tier)

Scanning moves out of the free app and into a paid, **server-side** tier using MCP and API
connections. This resolves the key problem honestly: the client understands they are paying
for a service that runs on a server, rather than being asked to obtain and paste an API key
into a web page.

**Hard rule, non-negotiable: never ask for an SSN or data of that sensitivity.** Not for
any feature, not at any tier.

### 2. Connected income

Integration with services such as Rocket Money to track real income against what the app
projects, and an open path for other apps that want to do the same.

### 3. GPS location proof

Let somebody evidence where they were when they punched. Treat location as
employee-sensitive from the first line of code: on-device by default, never in a backup
unless explicitly asked for, never transmitted without a clear and specific consent step.

### 4. Android

The app must be as good on Android as on iOS. Known differences to work through: maskable
icon treatment (already handled), install prompts, the share/install flow, and the fact
that Android's PWA storage and iOS's behave differently when an app is removed.

### 5. Deployment SOP — needs its own branch

A written, followed procedure for getting an update to users on **Windows, macOS, Linux,
iOS and Android**. Today the update path is: push to `main` → GitHub Pages → the service
worker fetches network-first → the user may need the in-app refresh button. That works but
is not written down, and the stuck-cache incident (a device pinned to an old build for over
a day) happened because of a gap in it. The SOP should cover version bumping (`APP_BUILD`
in `index.html` and `CACHE` in `sw.js` must match — nothing enforced that until the guards
landed; `tests/guards.mjs` now fails the build if they drift), the CI gate, and what a user
does on each platform when an update does not arrive.

The obvious CI check to add alongside the SOP, deliberately left out until the policy is
written: **fail a change that edits `index.html` without bumping `APP_BUILD`.** It is easy
to add — diff against the base ref in the guards job — but gating on a rule nobody has
written down yet just creates friction, so it belongs with this item rather than before it.

### 6. TimePeace

There is a desktop app called TimePeace on the owner's PC. A local session should examine
how it is built and bring across anything worth having. **This cannot be done from a cloud
session** — the app is on the owner's machine and not in this repository.

---

## Open items

- **This repository is public**, and the test fixtures contain the owner's real hourly rate
  and roster. No paystub, address, account or photo data is in here, and it must stay that
  way — but the rate is readable by anyone who finds the repo. Making it private is a
  decision the owner has not yet taken.
- **The visual overhaul.** The owner's verdict: "entirely too busy", "quirky bugs all over
  the place", "not ready for production." Both audits are finished.

  *Interaction bugs:* 12 findings, every one reproduced in a real browser at 390×844. The
  three that cost money or data are fixed and covered by `tests/ui/editguard.mjs`. Three
  more went in v90, all on the Floaters card and all with one change: a spent day is now a
  44px chip that opens the editor, instead of a 12×14px ✕ that deleted on the first tap.
  That made `openOffEditor`'s edit branch reachable (correcting a date no longer means
  giving the day back and re-booking), put the delete behind a deliberate panel, and left
  the card with fewer controls rather than more.

  The ✎ jump went in v91. `holEdit` sat below the Paid days off and Vacation sections and
  below the vacation editor — three sections from the ✎ that opens it — so the smallest
  scroll that could reveal it was ~755px and it surfaced beneath the Vacation heading. It
  now sits under its own list, the way `vacEdit` always did. Measured at 390×844: the jump
  fell 755px → 446px and the tapped row stays (just) in view.

  **It is reduced, not eliminated.** The panel is 569px in an 844px window and sits below
  the list, so some scroll is unavoidable; shortening that panel belongs to the copy pass.
  Anchoring the scroll on the tapped row was tried and is worse — the row stays visible but
  Save lands 64px below the fold, because row + list + 569px panel is 907px. Save wins.
  `holiday1.mjs` guards this by **DOM order, not pixels**, since position is the thing that
  regresses; verified failing on the old layout (`editor:12, vacList:9`).

  **The rest went in v92 and v93.** Treat what follows as the record of what was fixed, not
  a backlog. Note that the original tally of twelve was summarised rather than itemised and
  the arithmetic stopped reconciling partway through, so if a count matters, re-run the
  audit rather than trusting a remembered total.

  **Two editors open at once** — fixed in v92, and it was worse than the finding said. Disabling the fix shows **five** panels open together (`editor, absEdit, offEdit,
  holEdit, vacEdit`), with `holEditing` still holding a holiday while the user had moved to
  the vacation panel — a live Save aimed at a record they were no longer looking at, which
  is the same family as the array-index bug. One gate, `closeOtherEditors(keep)`, called at
  all eight open sites; it *closes* rather than hides, so each panel's own close routine
  runs and editing ids are cleared. It must run **before** the panel shows itself, because
  the log's two editors both hide `logActions` and whichever opens last has to win it.
  Ten assertions in `editguard.mjs`, verified failing without the gate.

  **The four remaining behavioural findings** went in v93, each verified by putting the bug
  back and watching the new test fail:

  - **"Change in Settings" collapsed the group it opened.** A race, not a stale read:
    `xSchedEdit` did `g.open = true` then `applyCfgGroups()` on the next line, and the spec
    fires `toggle` on a `<details>` *asynchronously*, so the listener that persists the new
    state had not run and `applyCfgGroups()` read the old value and shut the group. Now the
    intent is persisted directly and the `applyCfgGroups()` call is gone — the handler never
    needed it. Guarded in `cfggroups.mjs`.
  - **The 4px ✎/✕ gap was in three row types, not two** — vacation, holiday and absence —
    plus the shift log's "Delete? yes / no", where a mis-tap deletes a shift. All four wrap
    in `.rowacts`, which carries a 12px gap and nothing else so it can be dropped around an
    existing pair without disturbing the row.
  - **The 17px holiday checkbox** has a 44px label around it; the box stays 17px. The
    important half is that the rule which should have caught it is now app-wide — see the
    note on fixture coverage above.
  - **The net-setup one-way trip.** `closeNetSetup()` now returns you to where you were.
    Measured: left 5543, came back to 5543; without it you land at 101.

  **Open, and cosmetic only:** the toast overlaps editor buttons. `.toast` already carries
  `pointer-events:none`, so taps pass through and the button is *reachable* — it is obscured
  for about three seconds, not blocked. Left alone rather than contorting the layout; revisit
  only if the obscuring itself is judged worth it.

  One test was deleted rather than kept: a check in `cfggroups.mjs` that the schedule field
  was "on screen" passed *with the bug present* and the group reporting closed, so it
  discriminated nothing. Same fault as the `carryin` assertion noted above. A green
  assertion that cannot fail for the right reason is worse than no assertion.

  *Copy:* done in v94, and **the audit's headline figure was wrong**. "3,940 words on screen"
  counts text that is already folded behind the `?` disclosures, plus content inside
  collapsed sections. A first probe here reproduced it almost exactly (3,946), which looked
  like confirmation until the reason turned up: it force-opened every `<details>`, and
  `offsetParent` does not detect the rest, because **in this Chromium the contents of a
  closed `<details>` still report a layout box**. That is the same quirk that made a field
  inside a collapsed settings group read as on screen.

  Measured properly — cards expanded, help notes closed, runs of 12+ words counted as prose:

  | | before | after |
  |---|---|---|
  | whole app | 2,600 words / 1,281 prose | **2,047 / 700** |
  | Settings | 1,509 / 958 | **956 / 377** |

  Prose is down 45% app-wide and 61% in Settings, with **nothing deleted** — fourteen notes
  were cut to a line and their substance folded into the `?` that section already had, so no
  new `?` appeared anywhere. The owner rejected a `?` per category once; the design comment
  by `HELP_FOR` records that and it still holds.

  The standard that drove it: a label that names the thing is usually enough; people know
  their own employment terms; anything genuinely load-bearing goes behind the existing
  `helpnote` disclosure rather than on the screen.

  **The pass broke not one assertion**, which is the real lesson: tests check labels and
  figures, never paragraphs, so prose can grow back silently. `smoke.mjs` now carries a
  ratchet — on-screen prose must stay under 850 words, measured the careful way, verified
  firing at 881. It is a ceiling above today's figure on purpose. If a genuinely necessary
  explanation pushes past it, raise the number in the same commit and say why; the point is
  to make wordiness a decision rather than a drift.

  Order the owner asked for: bugs, then the copy pass.
- **`vacationOn()` is dead code** — the calendar uses `vacationCredits()` instead.
- Deductions/NET mode, used-allowance carry-in, and a stray 3.5-second punch remain from
  earlier work.

## Shift log on a phone, and pull to refresh (v110)

- Phone rows are date and pay, then times and hours, then tags (overtime, before shift, after
  shift). `baCells` marks empty cells `.none` so the phone layout can drop them; before v110
  those two columns had no order or label there and printed ahead of the date.
- Pull down from the top to refresh runs the same code as the ↻ button. It is off while an
  editor, sheet, full-screen view or scan is open, or a field has focus, because a reload throws
  away anything not yet saved. Off in the Android app.

## The month's earnings line (v111)

`#monthLine`, under the week rows in Pay period progress. `monthPay` (engine) takes the month the
current period is **paid** in and adds up every period paid that month: a period that is over
counts what was logged, the running and later ones add the schedule still to come
(`restOfPeriod(..., whole)`). Each cheque is listed under the total so a period with shifts
missing from the log is visible. Gross in both views. In a what-if or month estimate, a holiday
now takes the whole of a shift longer than 8 h, as booked leave does. Test: `tests/ui/monthpay.mjs`.
