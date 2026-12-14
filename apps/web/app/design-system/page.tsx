import { dark, light, type Colors } from "@asklog-lms/design";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { ShortcutSwitch } from "@/components/site/ShortcutSwitch";
import { ThemeSwitch } from "@/components/site/ThemeSwitch";
import { Button, ButtonTime } from "@/components/ui/Button";
import { Chip, FilterChip, SelectChip } from "@/components/ui/Chip";
import { CourseCard } from "@/components/ui/CourseCard";
import { LessonRow } from "@/components/ui/LessonRow";
import { Level } from "@/components/ui/Level";
import { Progress } from "@/components/ui/Progress";
import { LessonCells, RibbonLegend, SegmentRibbon, SpanRibbon } from "@/components/ui/Ribbon";
import { SearchField } from "@/components/ui/SearchField";
import { SectionCard } from "@/components/ui/SectionCard";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { PickBadge } from "@/components/ui/Tag";
import { Timecode } from "@/components/ui/Timecode";
import { cssName } from "@/lib/themeCss";
import type { Quote, Section } from "@/lib/types";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "Design system",
  robots: { index: false },
};

/** The swatches: every token but those that only repeat another. */
const COLOURS = (Object.keys(light) as (keyof Colors)[]).filter(
  (k) => !["ink", "onInk", "thumb", "dangerSoft", "tealHover", "markTile", "markTrack"].includes(k),
);

const CONTRAST = [
  ["--text-2 on any surface", "6.0:1", "5.7:1", "4.5:1"],
  ["--text-3 (meta, captions) on any surface", "4.7:1", "4.8:1", "4.5:1"],
  ["--amber-ink on --amber-soft (timecode pill)", "5.3:1", "7.2:1", "4.5:1"],
  ["--on-teal on --teal (Mark done)", "5.0:1", "7.6:1", "4.5:1"],
  ["Ribbon now: --text outline on track", "15:1", "13:1", "3:1"],
  ["Ribbon not watched: --text-3 outline on --surface", "5.6:1", "6.3:1", "3:1"],
];

const TYPE = [
  ["t-display", "Display", "Space Grotesk 600", "56 / 60 · -2%"],
  ["t-h1", "Heading 1", "Space Grotesk 600", "40 / 44"],
  ["t-h2", "Heading 2", "Space Grotesk 600", "28 / 34"],
  ["t-h3", "Heading 3 · section titles", "Space Grotesk 600", "20 / 26"],
  ["t-body", "Body. Sections are 2 to 20 minutes long.", "Inter 400", "16 / 24"],
  ["t-small c-2", "Small. Meta, descriptions, transcript.", "Inter 400", "14 / 20"],
  ["t-mono", "2:14:30 - 2:23:10", "JetBrains Mono 500", "13 / 18 · timecodes, counts"],
];

const SPACE = [4, 8, 12, 16, 24, 32, 48, 64];

const STREAM = {
  id: "pBhwsd6CHpM",
  externalId: "pBhwsd6CHpM",
  title: "Vibe coding an app like a senior engineer | GPT Astra + Opus 5.5 🔴 LIVE",
  kind: "live" as const,
  publishedAt: "2026-10-23",
  durationSeconds: 30083,
};

const SECTION: Section = {
  id: "s-serverless",
  video: STREAM,
  startSeconds: 8070,
  endSeconds: 8590,
  title: "Why serverless runs Postgres out of connections",
  level: "intermediate",
  topics: [
    { slug: "postgres", name: "Postgres" },
    { slug: "serverless", name: "Serverless" },
  ],
  isPick: true,
};

const QUOTE: Quote = {
  at: 8148,
  parts: [
    { text: "...every request opens a new ", matched: false },
    { text: "connection", matched: true },
    { text: ", and ", matched: false },
    { text: "Postgres", matched: true },
    { text: " only has so many to give...", matched: false },
  ],
};

const SEGMENTS = [
  [0, 740, "Plan for the day", "unwatched"],
  [740, 2460, "An invoices table migration", "watched"],
  [2460, 4220, "Seeding test data with an agent", "unwatched"],
  [4220, 5925, "Writing a k6 load test with Codex", "unwatched"],
  [5925, 7510, "Questions from chat", "unwatched"],
  [7510, 9390, "Fixing an N+1 in the invoices list", "unwatched"],
  [9390, 10935, "Load test, first run", "watched"],
  [10935, 11510, "\"Too many clients\" under a load test", "now"],
  [11510, 13680, "pgBouncer in transaction mode", "unwatched"],
  [13680, 16210, "Reviewing the agent's pull request", "unwatched"],
  [16210, 18663, "Wrap-up and what is next", "unwatched"],
] as const;

export default function DesignSystem() {
  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.intro}>
          <div className={styles.introTop}>
            <p className="t-eyebrow" style={{ color: "var(--amber-ink)" }}>
              The look: Timecode
            </p>
            <div className={styles.switches}>
              <ThemeSwitch />
              <ShortcutSwitch />
            </div>
          </div>
          <h1 className="t-display">The minute is the product.</h1>
          <p className={styles.lede}>
            Every stream is drawn as a ribbon of its whole length, and the part you want is the one bright span on
            it. Calm paper and ink everywhere else, so that span, the play-from timecode and the matched words are
            what the eye finds first.
          </p>
          <div className={styles.grid3}>
            <Principle n="01" title="The minute, not the video">
              A result is a section with a start and an end. Whole streams are context, never the answer.
            </Principle>
            <Principle n="02" title="Timecode is the interface">
              Timestamps are set in mono, always clickable, and always shown as a range on the stream ribbon.
            </Principle>
            <Principle n="03" title="Amber means “the moment”">
              Amber is reserved for the section span, play-from and matched words. Teal means progress and done.
              Nothing else is coloured.
            </Principle>
          </div>
        </header>

        <Heading title="Colour tokens" note="same names, two themes · every text role at least 4.5:1 on every surface it sits on" />
        <div className={styles.grid2}>
          <Palette theme="light" />
          <Palette theme="dark" />
        </div>
        <div className={`${styles.card} ${styles.contrast}`}>
          <h3 className={styles.cardTitle}>Contrast, worst case per role (WCAG 2.2 AA)</h3>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">Role</th>
                <th scope="col">Light</th>
                <th scope="col">Dark</th>
                <th scope="col">Needs</th>
              </tr>
            </thead>
            <tbody>
              {CONTRAST.map(([role, light, dark, needs]) => (
                <tr key={role}>
                  <td>{role}</td>
                  <td className="t-mono">{light}</td>
                  <td className="t-mono">{dark}</td>
                  <td className="t-mono">{needs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className={styles.grid2}>
          <section>
            <Heading title="Type" />
            <div className={`${styles.card} ${styles.typeCard}`}>
              {TYPE.map(([cls, sample, font, size]) => (
                <div key={cls} className={styles.typeRow}>
                  <span className={cls}>{sample}</span>
                  <span className={`${styles.spec} t-mono`}>
                    {font}
                    <br />
                    {size}
                  </span>
                </div>
              ))}
            </div>
          </section>
          <section>
            <Heading title="Space and shape" />
            <div className={styles.card}>
              <p className={`${styles.label} t-mono`}>spacing · 4 px base</p>
              <ul className={styles.space}>
                {SPACE.map((px) => (
                  <li key={px}>
                    <span className="t-mono">s-{px / 4}</span>
                    <span className={styles.spaceBar} style={{ width: px }} />
                    <span className="t-mono c-2">{px}px</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className={`${styles.card} ${styles.shapes}`}>
              <Shape radius={6} label="r-sm 6 · chips" />
              <Shape radius={10} label="r-md 10 · inputs, thumbs" />
              <Shape radius={14} label="r-lg 14 · cards" />
              <Shape radius={10} label="shadow · popovers only" shadow />
            </div>
          </section>
        </div>

        <Heading title="Components" />
        <div className={styles.grid2}>
          <Panel label="buttons · 44 px tall · compact 32-40 px visuals keep a 44 px hit area">
            <div className={styles.row}>
              <Button variant="amber" icon="play">
                Play from <ButtonTime>2:14:30</ButtonTime>
              </Button>
              <Button variant="ink">Start course</Button>
              <Button variant="outline">Watch whole stream</Button>
              <Button variant="teal" icon="check">
                Mark done
              </Button>
              <Button variant="outline" icon="check" aria-pressed="true">
                Done · undo
              </Button>
              <Button variant="soft" iconEnd="arrowRight">
                Next lesson
              </Button>
              <Button variant="ghost">Ghost</Button>
            </div>
            <p className={styles.note}>
              Hit area: anything drawn smaller than 44 px (chips, filter toggles, timecode pills, clear buttons) gets
              an invisible 44 × 44 px target centred on it (the <code>.hit</code> rule), and neighbours are spaced so
              targets do not overlap.
            </p>
            <p className={styles.note}>
              Amber: play a moment. Ink: commit to something (start, sign in). Outline: secondary. Teal: progress.
              One amber button per view.
            </p>
          </Panel>
          <Panel label="search field · hero 64 px, bar 44 px">
            <div className={styles.stack}>
              <SearchField variant="hero" defaultValue="postgres connections" />
              <SearchField />
            </div>
          </Panel>
          <Panel label="chips, filters, level, timecode">
            <div className={styles.row}>
              <Chip href="/topics/postgres">Postgres</Chip>
              <Chip href="/topics/pgbouncer">pgBouncer</Chip>
              <FilterChip selected>Intermediate</FilterChip>
              <FilterChip selected={false}>Advanced</FilterChip>
              <SelectChip label="Length" defaultValue="any">
                <option value="any">Length</option>
                <option value="short">Under 10 min</option>
              </SelectChip>
            </div>
            <div className={styles.row} style={{ marginTop: 16 }}>
              <Level level="beginner" />
              <Level level="intermediate" />
              <Level level="advanced" />
              <Timecode seconds={8070} href="/sections/s-serverless" />
              <PickBadge />
            </div>
            <p className={styles.note}>
              Level is a three-step signal, not a colour, so it reads in both themes and in greyscale. A selected
              filter is ink and also carries a check mark.
            </p>
          </Panel>
          <Panel label="stream ribbon · the signature element · state never by colour alone">
            <p className={styles.sub}>Result: where the section sits in its stream</p>
            <SpanRibbon duration={30083} start={8070} end={8590} showRange />
            <p className={styles.sub} style={{ marginTop: 20 }}>
              Player: every section of the stream. Three states, three shapes
            </p>
            <SegmentRibbon
              ticks
              duration={18663}
              segments={SEGMENTS.map(([start, end, title, state], i) => ({
                id: String(i),
                start,
                end,
                title,
                state,
              }))}
            />
            <div style={{ marginTop: 4 }}>
              <RibbonLegend nowLabel="Now (outlined, marked NOW)" />
            </div>
            <p className={styles.sub} style={{ marginTop: 20 }}>
              Course progress
            </p>
            <Progress done={5} total={13} />
            <div style={{ marginTop: 14 }}>
              <LessonCells
                label="5 of 13 done, lesson 6 up next, 1 unavailable"
                cells={[
                  "done",
                  "done",
                  "done",
                  "done",
                  "done",
                  "next",
                  "todo",
                  "todo",
                  "unavailable",
                  "todo",
                  "todo",
                  "todo",
                  "todo",
                  "todo",
                ]}
              />
            </div>
          </Panel>
          <Panel label="section card · the search result" wide>
            <SectionCard
              section={SECTION}
              quote={QUOTE}
              href="/sections/s-serverless"
              streamHref="/streams/pBhwsd6CHpM"
              topicHref={(slug) => `/topics/${slug}`}
              pickLabel=" for this topic"
            />
          </Panel>
          <Panel label="lesson row · done, up next, not started, unavailable · icon shape + words, not colour alone">
            <div className={styles.lessons}>
              <LessonRow state="done" title="pgBouncer in front of Postgres, on the VPS" length="15:35" stateWord />
              <LessonRow state="next" title={"\"Too many clients\" under a load test"} length="9:35" stateWord />
              <LessonRow state="todo" title="RLS or your own RBAC for three roles" length="11:30" />
              <LessonRow
                state="unavailable"
                title="A roles table you can read in one query"
                meta="Video no longer public"
              />
            </div>
          </Panel>
          <Panel label="course card · cover, module strip, sources, progress in words">
            <div className={styles.courseDemo}>
              <CourseCard
                href="/courses/postgres-in-production"
                course={{
                  slug: "postgres-in-production",
                  title: "Run Postgres in production on your own server",
                  summary:
                    "Connection pooling, a database on its own server, roles and backups, without AWS managed services.",
                  coverYoutubeId: "vB37UP_pzp0",
                  lessonCount: 14,
                  durationSeconds: 8700,
                  streamCount: 5,
                  videoCount: 1,
                  modules: ["done", "todo", "todo", "todo"],
                  done: 5,
                  total: 13,
                }}
              />
            </div>
          </Panel>
          <Panel label="states · loading, no results, error">
            <div className={styles.stack}>
              <LoadingState label={'Searching every section for "postgres connections"'} rows={2} />
              <EmptyState
                title="No stream covers “terraform drift” yet"
                note="Searches with no answer are counted, so Subham can see what to stream next."
              >
                Nothing in 143 hours of streams matches it.
              </EmptyState>
              <ErrorState
                title="Search did not answer"
                actions={
                  <>
                    <Button variant="ink">Try again</Button>
                    <Button variant="outline" href="/topics">
                      Browse topics
                    </Button>
                  </>
                }
              >
                That is on us, not your query. Try again in a moment; topics and courses still work.
              </ErrorState>
            </div>
          </Panel>
        </div>

        <Heading title="The same card, dark" />
        <div data-theme="dark" className={styles.forcedDark}>
          <SectionCard
            section={{ ...SECTION, isPick: false }}
            quote={QUOTE}
            href="/sections/s-serverless"
            streamHref="/streams/pBhwsd6CHpM"
            topicHref={(slug) => `/topics/${slug}`}
          />
        </div>
      </div>
    </main>
  );
}

function Heading({ title, note }: { title: string; note?: string }) {
  return (
    <div className={styles.heading}>
      <h2 className="t-h2">{title}</h2>
      {note && <p className="t-mono c-2">{note}</p>}
    </div>
  );
}

function Principle({ n, title, children }: { n: string; title: string; children: ReactNode }) {
  return (
    <div className={styles.card}>
      <p className={`${styles.label} t-mono`}>{n}</p>
      <h3 className="t-h3" style={{ marginTop: 12 }}>
        {title}
      </h3>
      <p className="t-small c-2" style={{ marginTop: 12 }}>
        {children}
      </p>
    </div>
  );
}

function Palette({ theme }: { theme: "light" | "dark" }) {
  return (
    <div data-theme={theme} className={styles.palette} style={{ colorScheme: theme } as CSSProperties}>
      <p className="t-eyebrow">{theme}</p>
      <ul className={styles.swatches}>
        {COLOURS.map((name) => (
          <li key={name}>
            <span className={styles.swatch} style={{ background: `var(${cssName(name)})` }} />
            <span className="t-mono">{cssName(name)}</span>
            <span className="t-mono c-3">{(theme === "light" ? light : dark)[name]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Shape({ radius, label, shadow }: { radius: number; label: string; shadow?: boolean }) {
  return (
    <div className={styles.shape}>
      <span
        style={{
          borderRadius: radius,
          background: shadow ? "var(--surface)" : "var(--surface-2)",
          boxShadow: shadow ? "var(--shadow-pop)" : "inset 0 0 0 1px var(--line-strong)",
        }}
      />
      <span className="t-mono c-2">{label}</span>
    </div>
  );
}

function Panel({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`${styles.card} ${wide ? styles.wide : ""}`}>
      <p className={`${styles.label} t-mono`}>{label}</p>
      <div style={{ marginTop: 20 }}>{children}</div>
    </section>
  );
}
