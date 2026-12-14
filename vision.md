# Asklog LMS - product vision

Search any topic and land on the exact minute of a live stream where it is taught.

Asklog LMS is a learning hub built from live streams: a search, topic categories, and courses stitched together from stream sections. It starts with one YouTube channel (Subham's live streams) and is shaped so more channels can join later. Planned home: learn.asklog.ai.

> Status: vision agreed, v1 decisions recorded below. Nothing is built yet. The wireframes live on the brainstorm page; real designs come next.

## The problem

Today:

- Streams run for hours; the useful 8 minutes are buried inside.
- YouTube search finds videos, not moments. Chapters are coarse or missing.
- The same topic is spread over many streams (set up, break, fix, revisit).
- Viewers ask "where did you do X?" and the streamer has to remember.
- There is no path for a beginner: which stream first, which next?

With Asklog LMS:

- Type "argo cd" and get ranked **sections** with a play-from timestamp.
- Every past stream is discovered; each one with an eligible transcript is indexed: transcript, sections, topics, what got built.
- A topic page lines sections up from "start here" to "go deeper".
- Courses are ordered sets of sections, across streams.
- The shape is generic: it works for any channel later, and starts with one.

## Who it is for

| Who | Wants |
| --- | --- |
| The searcher | Lands from a search engine or a link with one question. Wants the right 5 minutes, now. |
| The learner | Wants to learn a whole area (k3s, agents, Next.js) in order. Follows a course. |
| The regular viewer | Missed a stream. Wants the highlights and what changed since last time. |
| The streamer | Finds what was already covered, links it in chat, sees which topics people search for that no stream covers yet. |

## Core journeys

1. **Search a topic** (co-equal with courses in v1): type "argo cd sync" -> ranked stream sections -> preview the matching transcript line -> play from 1:12:40 -> next or related section.
2. **Browse categories**: home -> category (DevOps) -> topic (Argo CD) -> "start here" section -> go-deeper ladder.
3. **Follow a course** (co-equal with search in v1): sign in -> course page -> lesson (a stream section, or a whole YouTube video made for the course) -> mark done -> next lesson, possibly from a different stream -> finished. Progress is saved to the viewer's account.
4. **A new stream ends** (behind the scenes): VOD published -> ingest and transcribe -> the streamer runs an agent (Claude or Codex, on the streamer's own subscriptions) that proposes sections and topics -> streamer approves or tweaks -> searchable.

## Screens

Low-fi wireframes for each of these are on the brainstorm page.

- **Home / search**: a large search box, popular topic chips, a category grid, featured courses, the latest indexed stream. One headline number ("412 hours of live coding, cut into 3,180 searchable sections") explains the product; it counts indexed streams only.
- **Search results**: each result is a section, not a video: thumbnail with its start-end range, section title, source stream and date, the transcript line that matched, topic chips, and "Play from 1:12:40". v1 returns sections only, filtered by level, length and date; "watch whole stream" is a link from each section, not a result type. Whole-stream and course results are later. No AI answer box in v1; it comes in v2, always citing timestamps.
- **Topic page**: breadcrumb, a short description, stats (sections, streams, total time, last covered), a "learn it in order" ladder, all sections, related topics, prerequisites, and the courses that include the topic.
- **Course page**: goal, lesson count, length, how many streams it draws from, level, progress, and modules of lessons. Every lesson names its source: a stream and time range, or a YouTube video.
- **Section player**: a YouTube embed that starts and stops at the section, a timeline showing the section inside the whole stream, the stream's other sections, the same topic in other streams, the transcript with the match highlighted, and "Next" for the course or topic.

## How the data works (sketch)

Pipeline:

1. **Ingest**: list the channel's videos and live archives (title, description, date, duration, privacy and embed status) from the channel's public RSS feed and oEmbed, nightly and when a new VOD appears. The YouTube Data API is not used (the streamer's decision, December 2026). Only eligible videos go further (see below).
2. **Transcribe**: word-level timestamps. The primary path is our own speech-to-text on the original stream recordings, which the channel owner holds outside YouTube. Only some recordings are kept, so streams without one need a second source (see open questions). Caption tracks fetched through the YouTube API, even with the owner's authorisation, are not a source for the public index until a check confirms YouTube's API and derived-data policies allow it; until then they are out. No scraping of audio. The exception is the streamer's own channel: by the streamer's decision (December 2026), content workers read its public stream pages and public transcript panel into one content file per stream (video, sections, summaries, topics, transcripts), kept outside the repository, and `pnpm --filter @asklog-lms/api load-content <folder>` imports them as reviewed.
3. **Segment**: cut each stream into 2 - 20 minute sections. The API has no structured chapter field, so chapters are optional input: parse timestamps from the description when they exist, and otherwise segment from the transcript alone by detecting topic shifts. Chapters, when present, only seed the cut points.
4. **Enrich**: an LLM titles and summarises each section, tags topics and level, and notes what got built. In v1 the streamer runs this step by hand with coding agents on the streamer's own Claude and Codex subscriptions, which write proposals the admin then approves. The step's inputs and outputs are files and records, not a chat, so it can later run as an automated job without changing anything downstream.
5. **Index**: embed each section and its transcript chunks for semantic search; keep a keyword index too, for exact tool names.
6. **Organise**: map sections to a topic taxonomy (category -> topic). The streamer reviews and edits.
7. **Search and rank**: hybrid search (keyword and semantic), then rerank sections with the signals below.

Which videos enter the public index:

- Only videos that are public and embeddable, from the channel being indexed. Private, unlisted, members-only and scheduled videos are skipped.
- The nightly ingest reconciles every indexed video. If one becomes private, unlisted, non-embeddable or deleted, its sections, transcript, embeddings, search entries and course lessons are removed (a course shows the lesson as unavailable rather than a dead link).
- The streamer can exclude any video or section by hand, and exclusion wins over everything else.
- A stream is indexed only once it has an eligible transcript (from a kept recording, or an approved fallback; see open questions). Streams without one are listed in the admin as waiting, not shown to viewers.
- A video shows only after the streamer confirms it plays for everyone: from outside, a members-only video looks public.
- **v1 limit (no YouTube Data API key yet):** the ingest reads the channel's RSS feed, which lists only the newest 15 videos, and checks each video with oEmbed, which answers the same for public and unlisted videos. So the nightly reconcile proves a video public only inside the feed's window. A video missing from the feed while newer than its oldest entry is marked unlisted. An older video stays visible unless oEmbed reports it deleted, private or not embeddable. If the streamer unlists an older video, they exclude it in the admin. Setting the optional API key (`asklog-lms-youtube`) closes the gap: the same nightly run then checks every video's privacy, with no code change.

Whole-video course lessons follow the same playback rule: a YouTube video can be a lesson only while it is public and embeddable. The nightly ingest reconciles every video a course references, not only indexed ones; when one turns private, unlisted, non-embeddable or deleted, its lessons show as unavailable and the streamer sees them flagged in the admin.

Data model (the atoms):

| Entity | Fields |
| --- | --- |
| Channel | id, name, source (youtube) |
| Video | channel, title, date, duration, kind (live or upload), eligibility (public and embeddable, excluded) |
| **Section** (the core unit) | video, start, end, title, summary, level, transcript, embedding |
| Topic | name, category, parent, aliases |
| Category | name, order |
| Course | title, goal, level, modules -> lessons (each a section reference or a whole YouTube video) |
| User | account, course progress |

Ranking signals, roughly in order of weight:

1. Relevance to the query.
2. Depth: how much of the section is on the topic.
3. The streamer's pin or "best explanation" flag.
4. Freshness: tools change, so newer wins on ties.
5. Engagement: retention and replays (later).

## Hub vs courses

| | Hub (search and topics) | Courses |
| --- | --- | --- |
| Answers | "Show me where X is explained" | "Teach me X from zero" |
| Built by | From the index, sections approved by the streamer | Curated by the streamer, with agent help |
| Unit | One section | Ordered sections across streams, plus YouTube videos made for the course |
| Grows with | Each new stream with an eligible transcript, after the streamer's enrichment run and approval (automated later) | The streamer's time per course |
| Needs accounts | No: search, topic and section pages are open | Yes: sign-in required, progress saved to the account |
| Generic later | Works for any channel as-is | Per creator |

Decision: both ship in v1 as equal priorities. Courses sit on the same atoms: a course is a named, ordered list of sections and YouTube videos, so it adds little once the index exists.

## Scope

**v1 - search and courses on my streams**

- One channel.
- Discover all past streams, and new ones as they are published; index those with an eligible transcript.
- Sections, transcripts, topics.
- Search results: sections with timestamps (no whole-stream or course results yet).
- Category and topic pages.
- Section player (YouTube embed).
- Courses: as many as the streamer builds, from stream sections and linked YouTube videos.
- Sign-in for courses, with progress saved to the account. Search, topic and section pages stay open.
- A small admin to approve sections, topics and courses.
- Enrichment run by the streamer with agents on the streamer's own subscriptions.

**v2 - learn here**

- Whole-stream and course results in search.
- Automated enrichment (the v1 agent step as a job).
- An answer box with cited timestamps.
- An "asked but not covered yet" list for the streamer.
- Ingest within an hour of a stream ending.

**Later - the hub**

- More channels, curated.
- "Best explanation of X" across creators.
- Per-creator pages.
- Quizzes or small exercises.
- Community requests for topics.

**Not doing**

- Hosting video ourselves.
- Hosting course videos ourselves: course videos live on YouTube and are embedded.
- Certificates, grading, classrooms.
- A generic LMS in the Moodle mould.

## Decisions (December 2026)

| Question | Decision |
| --- | --- |
| v1's front door | Search hub and courses, both priority. Courses can include YouTube videos made for them, linked in. |
| Topics and categories | AI proposes, the streamer approves. v1 runs the AI step by hand on the streamer's Claude and Codex subscriptions; the architecture allows automating it later. |
| Original recordings kept | Some of them. |
| AI answer above results | Not in v1; v2. |
| Accounts in v1 | Sign-in required for courses and saved progress. Search, topic and section pages are open without an account, so shared timestamp links and search engines reach them. |
| Which videos enter the index | Public and embeddable only. |
| Playback | YouTube embed with start and end. |
| Other channels later | Curated: the streamer adds trusted channels. |
| Domains | learn.asklog.ai (site), learn-api.asklog.ai (api) |

## Open questions

1. ~~**Does sign-in gate search too, or only courses?**~~ Decided (December 2026): only courses and progress need sign-in; search, topic and section pages stay open. See the decisions table.
2. **Transcripts for streams without a kept recording?** For the streamer's own channel, decided (December 2026): the public transcript panel, through the content files (see "Transcribe"). For other channels, options: the owner downloads the video from YouTube Studio and we run our own speech-to-text, or the channel's caption tracks through the YouTube API. Either path waits on a check that YouTube's terms and API policies allow indexing the result publicly; until then those streams stay out of the index.
3. **Public product name?** The domain is learn.asklog.ai; the name shown on the site is open.
4. **Which course ships first?** Open.
