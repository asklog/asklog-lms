# Asklog LMS - v1 design notes

The v1 UI design for the learner site, made from [vision.md](../vision.md) and its v1 decisions.

- Status: high-fidelity pass, for review. No app code yet.
- Reference: this file and the screenshots in [docs/design/](design/). Together they are enough to build the layout from.
- Source: the design source is kept privately. The screenshots here are exported from it after each change.

## Content on the screens

The screens use real content from the channel, [youtube.com/@asklogai](https://www.youtube.com/@asklogai): stream titles, dates, durations, view counts and thumbnails are the channel's own, and so are the course video "Serverless runs Postgres out of connections. The fix" and its chapters.

Still sample, shaped from the real stream topics: section titles, timestamps inside streams, transcript lines, section and topic counts, the courses and the learner's progress.

Stream titles repeat on the channel ("Vibe coding an app like a senior engineer", with the models in the suffix), so the stream date is always shown next to a stream's title and is part of how a learner tells streams apart.

## The look: Timecode

The minute is the product. Every stream is drawn as a ribbon of its whole length, and the section you want is the one bright span on it.

Principles:

1. **The minute, not the video.** A result is a section with a start and an end. Whole streams are context, never the answer.
2. **Timecode is the interface.** Timestamps are set in mono, are always clickable, and are shown as a range on the stream ribbon.
3. **Amber means "the moment".** Amber is reserved for the section span, the play-from action and matched words. Teal means progress and done. Everything else is paper and ink. Colour is never the only signal: every state also has a shape, a marker or a word (see Accessibility).

## Colour tokens

Same names in both themes. Every screen is designed in both themes.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--bg` | `#F6F5F1` | `#0F1113` | Page ground |
| `--surface` | `#FFFFFF` | `#171A1D` | Cards, header |
| `--surface-2` | `#EEECE5` | `#1F2327` | Chips, inputs, ribbon track |
| `--line` | `#E2DFD7` | `#2A2F34` | Borders, dividers |
| `--line-strong` | `#C8C4B9` | `#3A4046` | Outlined controls (with a text label) |
| `--text` | `#16181B` | `#ECEDE9` | Primary text, ribbon "now" outline |
| `--text-2` | `#54585E` | `#A5AAAE` | Secondary text |
| `--text-3` | `#65686D` | `#959CA1` | Meta, captions, hollow ribbon and ring outlines |
| `--amber` | `#F2A93B` | `#F4B24C` | The moment: section span, play-from fill |
| `--amber-soft` | `#FBEACB` | `#3A2D14` | Matched words, current row |
| `--amber-ink` | `#8A5300` | `#F4B24C` | Amber text on the ground |
| `--on-amber` | `#1C1305` | `#1C1305` | Text on amber |
| `--teal` | `#0E7C7B` | `#3DB5AE` | Progress, done, watched |
| `--teal-soft` | `#D6EDEA` | `#15302E` | Progress backgrounds |
| `--on-teal` | `#FFFFFF` | `#0F1113` | Text and icons on teal (Mark done, done check) |
| `--danger` | `#B43A26` | `#F07A63` | Errors only |
| `--danger-soft` | `#F7E0DA` | `#3A1D17` | Error backgrounds |
| `--ink` | `#16181B` | `#ECEDE9` | Commit buttons (start, sign in) |
| `--on-ink` | `#F6F5F1` | `#0F1113` | Text on ink |
| `--thumb` | `#1A1E22` | `#0A0C0E` | Ground behind a thumbnail while it loads |
| `--mark-tile` | `#16181B` | `#F6F5F1` | Logo tile: ink on light grounds, paper on dark |
| `--mark-track` | `#2A2F34` | `#E2DFD7` | Logo progress track on its tile |

### Contrast

Checked against every surface each role sits on (`--bg`, `--surface`, `--surface-2`, `--amber-soft`); the table gives the worst case.

| Role | Light | Dark | WCAG 2.2 AA needs |
| --- | --- | --- | --- |
| `--text-2`, any surface | 6.0:1 | 5.7:1 | 4.5:1 |
| `--text-3` (14 px meta, 11-13 px captions), any surface | 4.7:1 | 4.8:1 | 4.5:1 |
| `--amber-ink` on `--amber-soft` (timecode pill) | 5.3:1 | 7.2:1 | 4.5:1 |
| `--on-teal` on `--teal` (Mark done) | 5.0:1 | 7.6:1 | 4.5:1 |
| Ribbon "now" outline (`--text`) on the track | 15:1 | 13:1 | 3:1 |
| Ribbon "not watched" outline (`--text-3`) on `--surface` | 5.6:1 | 6.3:1 | 3:1 |
| Ribbon "watched" fill (`--teal`) on `--surface` | 5.0:1 | 7.0:1 | 3:1 |

`--line` and `--line-strong` are decoration only: they never carry a state on their own.

## Type

| Role | Font | Size / line |
| --- | --- | --- |
| Display | Space Grotesk 600, -2% | 56 / 60 |
| Heading 1 | Space Grotesk 600 | 40 / 44 |
| Heading 2 | Space Grotesk 600 | 28 / 34 |
| Heading 3, section titles | Space Grotesk 600 | 20 / 26 |
| Body | Inter 400 | 16 / 24 |
| Small: meta, transcript | Inter 400 | 14 / 20 |
| Timecodes, counts | JetBrains Mono 500 | 13 / 18 |

## Space and shape

- Spacing on a 4 px base: 4, 8, 12, 16, 24, 32, 48, 64.
- Radius: 6 for chips, 10 for inputs, buttons and thumbnails, 14 for cards.
- Shadow only on popovers and overlays.
- Thumbnails are the video's own YouTube thumbnail, 16:9, `object-fit: cover`, with the length or time range in a mono badge on a 78% black plate.

## Accessibility

- **Hit areas.** Every interactive element has a hit area of at least 44 x 44 px. Buttons and inputs are 44 px tall (48-52 on mobile). Anything drawn smaller (chips at 26-32 px, filter toggles, timecode pills, the clear-search button, inline links) keeps its visual size and gets an invisible 44 x 44 px target centred on it (the `.hit` rule: a `::after` of `max(100%, 44px)` each way). Neighbours are spaced so targets do not overlap; where a row of chips is too tight for that, the chips grow to 44 px instead.
- **State is never colour alone.** Ribbon segments, lesson rows and filters each pair colour with a shape and a word; see the components below.
- **Text equivalents.** Each ribbon has a text line next to it ("section 8 of 11 · 2 watched", or the section's range "2:14:30 - 2:23:10 of 8:21:23"), and each segment is a link with an accessible name such as "Section 8, 3:02:15, "Too many clients" under a load test, playing now".
- Every control is a real `<button>`, `<a href>` or `<input>` with a label. Focus shows a 2 px teal outline.

## Components

- **Buttons.** Amber "Play from 2:14:30" plays a moment (one per view). Ink commits (Start course, Sign in). Outline for secondary. Teal "Mark done" with `--on-teal` text; once done it turns into an outlined "Done · undo" toggle (`aria-pressed`). Ghost for low-weight actions.
- **Search field.** Hero size (64 px, 2 px ink border) on home; 44 px bar elsewhere, with a `/` shortcut.
- **Chips and filters.** Topic chips link to topic pages. Filter chips are toggle buttons; selected is ink and also carries a check mark.
- **Level signal.** Three bars (beginner, intermediate, advanced) plus the word, not a colour, so it reads in both themes and in greyscale.
- **Timecode pill.** Mono on amber-soft; always a link to that moment.
- **Stream ribbon.** The signature element. Three states, three shapes:

  | State | Look | Also |
  | --- | --- | --- |
  | Now / this section | Amber fill with a 2 px `--text` outline | A "NOW ▾" marker above it; "Now" in the chapter list |
  | Watched | Solid teal fill | "Watched" in the chapter list |
  | Not watched | Hollow: `--surface` with a 1.5 px `--text-3` outline | Nothing extra |

  In a search result the ribbon is the whole stream as an outlined track with the section span drawn as "now"; the range is printed under it. In the player every section is a segment (44 px tall hit area, 18 px bar) with a legend that names the three shapes. In a course the same shapes make one cell per lesson, with a dashed outline for an unavailable lesson.
- **Section card.** The search result: the stream's thumbnail with the section length, title, stream title and date, level, the matched transcript line with highlights, the ribbon, Play from, topic chips, and a "Whole stream" link. An optional "Subham's pick" badge (star icon and words) marks the streamer's chosen best explanation.
- **Lesson row.** Number, thumbnail, title, source and length, with a state ring:

  | State | Ring | Also |
  | --- | --- | --- |
  | Done | Teal disc with an `--on-teal` check | Title in `--text-2` |
  | Up next | Amber-ink ring with a play glyph | Amber-soft row and an "Up next" tag |
  | Not started | Empty `--text-3` ring | Nothing extra |
  | Unavailable | Dashed `--text-3` ring | Title struck through, faded thumbnail, the reason in words |

  Each ring carries its state as hidden text for screen readers. A lesson is a stream section (stream, date and time range) or a whole YouTube video (a "Course video" tag).
- **Progress.** A bar on cards, a per-lesson cell strip on the course page, always with the count in words ("5 of 13 done").

## Screens

Learner-facing screens only. Desktop is 1440 wide and fluid down to phone width; mobile is 390 wide.

| Screen | Screenshot | What it shows |
| --- | --- | --- |
| Home | [home.png](design/home.png) | Search hero and "Continue your course" (thumbnail, progress, up next, Resume) side by side; courses with cover thumbnails; the latest indexed stream with its sections; recent streams; topic categories |
| Search results | [search.png](design/search.png) | Ranked section cards for "postgres connections", filters for level, length and date, sort, a topic card, the course that covers it and related searches |
| Topic page | [topic.png](design/topic.png) | Breadcrumb, description, prerequisites, stats, the streams that cover it, a "learn it in order" ladder, courses with the topic, related topics, all sections as a table |
| Course page | [course.png](design/course.png) | Cover, goal, stats, progress strip, resume, modules of lessons in all four states, what you build, the streams it draws from |
| Section player | [player.png](design/player.png) | YouTube embed held to the section's start and end, the section in its stream, transcript with the current line, Mark done, up next, the stream's sections, the topic in other streams (dark theme) |
| Course video lesson | [player-video.png](design/player-video.png) | A lesson that is a whole YouTube video (see below) |
| States | [states.png](design/states.png) | Search loading, no results, search error, lesson video no longer available, section reached its end, first visit with no course |
| Search gating | [gate.png](design/gate.png) | Option A (the v1 decision) beside option B (kept for later) |
| Sign in | [sign-in.png](design/sign-in.png) | Value statement beside sign-in: GitHub, Google, or an emailed link |
| Design system | [design-system.png](design/design-system.png) | Tokens, contrast, type, space, components and their states |
| Mobile | [home](design/mobile-home.png), [search](design/mobile-search.png), [player](design/mobile-player.png), [course](design/mobile-course.png) | The same screens at 390, with a bottom tab bar and a sticky Resume button on the course |

Not designed yet: the **streamer admin** that v1 also needs (approving sections, topics and courses; flagging unavailable lessons; the enrichment runs). It is a separate signed-in area for the streamer only, with no entry point in the learner navigation, and will get its own design pass.

### Whole-video lesson

A course lesson can be a whole YouTube video instead of a stream section ([vision.md](../vision.md): "modules -> lessons (each a section reference or a whole YouTube video)"). Its player ([player-video.png](design/player-video.png)) keeps everything that belongs to the course and drops what belongs to a stream section:

- Kept: the course bar (course name, module and lesson number, progress), Done, Up next in course, the module's lesson list, Watch on YouTube.
- Changed: the embed plays the whole video with no start or end; a "Course video" tag replaces the stream title, date and time range.
- Replaced: the stream ribbon becomes a chapter ribbon built from the chapters in the video's YouTube description, with the same now / watched / not watched shapes, plus a chapter list. With no chapters, the ribbon is left out.
- Dropped: the section transcript and "in this stream" sections. If the video was cut from a stream, a "Where this was cut from" card links to that stream.
- Completion: the lesson counts as done when the learner presses Done, or when the video plays to its end; the next lesson is offered there, as for a section.

## Decisions recorded here

- **Search gating: option A for v1** (also recorded in [vision.md](../vision.md)). Search, topic and section pages are open without an account; sign-in is required for courses and progress, asked at the first "Start course" or "Mark done" and returning there. This keeps shared timestamp links and search engines working. It is reversible: option B (everything behind sign-in) is designed too ([gate.png](design/gate.png)) and can be switched to later.
- **No AI answer box in v1.** Results are sections only.
- **Playback** is the YouTube embed with start and end; when a section ends, the player offers the next lesson or to keep watching the stream. Course videos play whole (see above).
- **Unavailable videos** show as unavailable lessons with the reason, and do not count against progress.
- **Progress writes** (`progress/position`, `progress/mark`) keep to a simple contract, with the request shapes unchanged:
  - **The place to resume is best effort, last write wins.** A place a few seconds off, or the lesson before when two tabs play at once, is harmless: the learner lands near where they were. The web sends a learner's writes one at a time, in order (`apps/web/lib/progressWriter.ts`), and a waiting place is replaced by a newer one in the same lesson. There is no server-side ordering of writes.
  - **Done is set, not toggled.** `progress/mark` sets a lesson done or not done to the state asked for; asking twice is the same as once. It answers the stored state, and the web always shows that answer. The player goes on to the next lesson only when the answer is the state it asked for.
  - **Writes belong to a session.** When the learner signs out (or another learner signs in), the writes still waiting are dropped. If sign-out fails, the learner is still signed in and their writes go on.

## Assumptions to confirm

- Sign-in providers: GitHub, Google and an emailed sign-in link.
- "asklog learn" is a placeholder wordmark; the public product name is still open.
- The sample parts listed under "Content on the screens".
