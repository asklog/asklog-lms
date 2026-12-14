/*
 * Sample data in the api's shapes, for building and running the site before
 * the api serves it (lib/api.ts). The streams, their dates, lengths, view
 * counts and thumbnails are the channel's own (youtube.com/@asklogai);
 * section titles and times, transcript lines, topics, courses and progress
 * are samples shaped from the real stream topics (docs/design.md).
 */
import type {
  Category,
  CourseDetail,
  CourseProgress,
  CourseSummary,
  Lesson,
  LessonProgress,
  Level,
  Section,
  Stream,
  TopicRef,
  TranscriptLine,
} from "./types";

const TITLE = "Vibe coding an app like a senior engineer";

function stream(
  externalId: string,
  models: string,
  publishedAt: string,
  durationSeconds: number,
  viewCount: number,
  sectionCount: number,
): Stream {
  return {
    id: externalId,
    externalId,
    title: `${TITLE} | ${models} 🔴 LIVE`,
    kind: "live",
    publishedAt,
    durationSeconds,
    viewCount,
    sectionCount,
  };
}

export const streams = {
  dec5: stream("yXexD_tbW-c", "Opus 5.5", "2026-12-05", 18875, 1100, 12),
  nov25: stream("g8xYFPCz1gY", "Opus 5.5", "2026-11-25", 18663, 1300, 11),
  nov13: stream("TZhVaMHYnQg", "Fable 5.2 + Opus 5.5", "2026-11-13", 11844, 1200, 8),
  nov10: stream("k9rWnRZYcGI", "Fable 5.2 + Opus 5.5", "2026-11-10", 19326, 2500, 13),
  nov6: stream("WwLbViRL_jU", "GPT Astra + Opus 5.5", "2026-11-06", 22049, 2200, 15),
  oct23: stream("pBhwsd6CHpM", "GPT Astra + Opus 5.5", "2026-10-23", 30083, 6400, 19),
  oct18: stream("kduQiG0jPPc", "GPT Astra + Opus 5.5", "2026-10-18", 17375, 4200, 14),
} satisfies Record<string, Stream>;

/** Videos made for courses, not streams. */
export const courseVideos = {
  serverless: {
    id: "vB37UP_pzp0",
    externalId: "vB37UP_pzp0",
    title: "Serverless runs Postgres out of connections. The fix",
    kind: "upload",
    publishedAt: "2026-10-23",
    durationSeconds: 470,
    viewCount: 161,
  },
  agents: {
    id: "hNnwEBDy9YI",
    externalId: "hNnwEBDy9YI",
    title: "Run Claude Code and Codex together, on every machine and your phone",
    kind: "upload",
    publishedAt: "2026-10-02",
    durationSeconds: 129,
    viewCount: 527,
  },
} as const;

const t = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s;

function topic(slug: string, name: string): TopicRef {
  return { slug, name };
}

export const topicRefs = {
  postgres: topic("postgres", "Postgres"),
  pgbouncer: topic("pgbouncer", "pgBouncer"),
  migrations: topic("migrations", "Migrations"),
  rbac: topic("rbac", "RBAC"),
  vps: topic("vps", "VPS"),
  k3s: topic("k3s", "K3s"),
  docker: topic("docker", "Docker"),
  cloudflare: topic("cloudflare", "Cloudflare"),
  claudeCode: topic("claude-code", "Claude Code"),
  codex: topic("codex", "Codex"),
  worktrees: topic("worktrees", "Worktrees"),
  multiAgent: topic("multi-agent", "Multi-agent"),
  mastra: topic("mastra", "Mastra"),
  embeddings: topic("embeddings", "Embeddings"),
  evals: topic("evals", "Evals"),
  prompts: topic("prompts", "Prompts"),
  pagination: topic("pagination", "Pagination"),
  errorCodes: topic("error-codes", "Error codes"),
  auth: topic("auth", "Auth"),
  nextjs: topic("nextjs", "Next.js"),
  checkout: topic("checkout", "Checkout"),
  pricing: topic("pricing", "Pricing"),
  productHunt: topic("product-hunt", "Product Hunt"),
  buildInPublic: topic("build-in-public", "Build in public"),
  serverless: topic("serverless", "Serverless"),
  loadTesting: topic("load-testing", "Load testing"),
  backups: topic("backups", "Backups"),
  sqlBasics: topic("sql-basics", "SQL basics"),
} as const;

const T = topicRefs;

export const categories: Category[] = [
  { slug: "databases", name: "Databases", topics: [T.postgres, T.pgbouncer, T.migrations, T.rbac] },
  { slug: "hosting", name: "Hosting and infra", topics: [T.vps, T.k3s, T.docker, T.cloudflare] },
  { slug: "agents", name: "AI coding agents", topics: [T.claudeCode, T.codex, T.worktrees, T.multiAgent] },
  { slug: "ai-apps", name: "AI apps", topics: [T.mastra, T.embeddings, T.evals, T.prompts] },
  { slug: "apis", name: "APIs and backends", topics: [T.pagination, T.errorCodes, T.auth, T.nextjs] },
  { slug: "product", name: "Product and launch", topics: [T.checkout, T.pricing, T.productHunt, T.buildInPublic] },
];

export const topicDescriptions: Record<string, string> = {
  postgres:
    "Running Postgres yourself, for real apps. Why serverless runs it out of connections, pgBouncer in front, the database on its own server, roles, backups and regions. Covered across seven streams of the same app's build.",
  pgbouncer: "A connection pooler in front of Postgres: transaction mode, pool sizes, and what breaks without it.",
};

interface SectionSeed {
  id: string;
  stream: Stream;
  start: number;
  end: number;
  title: string;
  level: Level;
  topics: TopicRef[];
  /** A transcript line inside the section: when it is said, and the words. */
  line: [number, string];
  isPick?: boolean;
  summary?: string;
}

const S = streams;

const seeds: SectionSeed[] = [
  // 23 Oct: Postgres in production.
  { id: "oct23-aws", stream: S.oct23, start: t(1, 48, 20), end: t(1, 57), title: "Why I skip AWS managed services", level: "beginner", topics: [T.vps, T.postgres], line: [t(1, 50, 5), "RDS is lovely until the bill, and you still have to understand connections and backups yourself."] },
  { id: "oct23-serverless", stream: S.oct23, start: t(2, 14, 30), end: t(2, 23, 10), title: "Why serverless runs Postgres out of connections", level: "intermediate", topics: [T.postgres, T.serverless], line: [t(2, 15, 48), "...every request opens a new connection, and Postgres only has so many to give, around a hundred on RDS..."], isPick: true },
  { id: "oct23-pgbouncer", stream: S.oct23, start: t(2, 23, 10), end: t(2, 38, 45), title: "pgBouncer in front of Postgres, on the VPS", level: "intermediate", topics: [T.pgbouncer, T.postgres], line: [t(2, 25, 30), "...the app thinks it has a thousand connections, but Postgres only ever sees the twenty in the pool..."] },
  { id: "oct23-own-server", stream: S.oct23, start: t(2, 38, 45), end: t(2, 46, 20), title: "Why the database gets its own server", level: "beginner", topics: [T.postgres, T.vps], line: [t(2, 40, 12), "...the API pods can restart all day, but Postgres and its connections live on a box nothing else touches..."] },
  { id: "oct23-pool-modes", stream: S.oct23, start: t(2, 46, 20), end: t(2, 55), title: "pgBouncer pool modes: session or transaction", level: "intermediate", topics: [T.pgbouncer, T.postgres], line: [t(2, 48, 40), "Transaction mode hands the connection back after every commit, which is why prepared statements need care."] },
  { id: "oct23-hosting", stream: S.oct23, start: t(3, 40, 5), end: t(3, 51, 30), title: "Hosting a 100-user app for under $10 a month", level: "beginner", topics: [T.vps, T.docker], line: [t(3, 42, 10), "One small VPS, Docker Compose, Postgres on the same box for now. That is ten dollars."] },
  { id: "oct23-migrations", stream: S.oct23, start: t(4, 30), end: t(4, 41, 15), title: "Migrations that never lock the table", level: "advanced", topics: [T.migrations, T.postgres], line: [t(4, 33, 2), "Add the column nullable, backfill in batches, then add the constraint as not valid and validate it."] },
  // 18 Oct: roles.
  { id: "oct18-rbac", stream: S.oct18, start: t(1, 5, 10), end: t(1, 16, 40), title: "RLS or your own RBAC for three roles", level: "advanced", topics: [T.rbac, T.postgres], line: [t(1, 7, 30), "Row level security is great until three roles each need a slightly different view of the same Postgres table."] },
  { id: "oct18-jwt", stream: S.oct18, start: t(1, 16, 40), end: t(1, 29, 5), title: "Your own JWT auth instead of Cognito", level: "intermediate", topics: [T.auth], line: [t(1, 18, 2), "A signed token with a short life and a refresh cookie is all Cognito was doing for us."] },
  { id: "oct18-roles-table", stream: S.oct18, start: t(1, 29, 5), end: t(1, 38, 50), title: "A roles table you can read in one query", level: "intermediate", topics: [T.rbac, T.postgres], line: [t(1, 31, 10), "One join from users to roles to permissions, and Postgres answers it from an index."] },
  // 6 Nov: K3s and regions.
  { id: "nov6-docker-vps", stream: S.nov6, start: t(3, 20, 10), end: t(3, 34, 10), title: "Postgres in Docker on its own VPS", level: "intermediate", topics: [T.postgres, T.docker, T.vps], line: [t(3, 22, 40), "A named volume, a pinned image, and connections only from the private network."] },
  { id: "nov6-k3s", stream: S.nov6, start: t(3, 34), end: t(3, 45, 30), title: "K3s runs the API and UI, never the database", level: "intermediate", topics: [T.k3s, T.postgres], line: [t(3, 36, 15), "K3s can reschedule the API anywhere; Postgres stays put with its disk and its connections."] },
  { id: "nov6-regions", stream: S.nov6, start: t(4, 12, 5), end: t(4, 24, 40), title: "Serving the nearest region from one cluster", level: "advanced", topics: [T.k3s, T.postgres], line: [t(4, 15, 40), "...Germany, India and Singapore all hold connections open to one Postgres primary, so reads go to a replica close by..."] },
  { id: "nov6-cloudflare", stream: S.nov6, start: t(4, 40), end: t(4, 52, 20), title: "Cloudflare in front of the cluster", level: "beginner", topics: [T.cloudflare, T.k3s], line: [t(4, 42, 30), "Proxied DNS, a tunnel, and the origin never has a public port."] },
  // 10 Nov: backups.
  { id: "nov10-backups", stream: S.nov10, start: t(2, 41, 30), end: t(2, 55, 50), title: "Postgres backups you have actually restored", level: "intermediate", topics: [T.postgres, T.backups], line: [t(2, 43, 10), "A backup you have never restored is a hope. So we restore last night's dump into a fresh Postgres, live."] },
  { id: "nov10-worktrees", stream: S.nov10, start: t(0, 40, 10), end: t(0, 52), title: "One worktree per agent", level: "beginner", topics: [T.worktrees, T.claudeCode], line: [t(0, 42, 5), "Each agent gets its own worktree and its own branch, so two of them never edit the same file."] },
  // 13 Nov: agents.
  { id: "nov13-team", stream: S.nov13, start: t(0, 20), end: t(0, 34, 30), title: "Claude Code and Codex as one team", level: "beginner", topics: [T.claudeCode, T.codex, T.multiAgent], line: [t(0, 22, 15), "Claude writes, Codex reviews, and neither merges without me."] },
  { id: "nov13-evals", stream: S.nov13, start: t(1, 40), end: t(1, 52, 10), title: "Evals before you change the prompt", level: "intermediate", topics: [T.evals, T.prompts], line: [t(1, 42, 30), "Twenty real questions with expected answers, run on every prompt change."] },
  // 25 Nov: load test.
  { id: "nov25-plan", stream: S.nov25, start: 0, end: t(0, 12, 30), title: "Plan for the day", level: "beginner", topics: [T.buildInPublic], line: [t(0, 3, 10), "Today we load test the invoices API and see what breaks first."] },
  { id: "nov25-migration", stream: S.nov25, start: t(0, 12, 30), end: t(0, 41), title: "An invoices table migration", level: "intermediate", topics: [T.migrations, T.postgres], line: [t(0, 15, 20), "The invoices table gets its index before the data, not after."] },
  { id: "nov25-seed", stream: S.nov25, start: t(0, 41), end: t(1, 10, 20), title: "Seeding test data with an agent", level: "beginner", topics: [T.claudeCode], line: [t(0, 44), "Ten thousand invoices that look real, written by Claude Code in one go."] },
  { id: "nov25-k6", stream: S.nov25, start: t(1, 10, 20), end: t(1, 38, 45), title: "Writing a k6 load test with Codex", level: "intermediate", topics: [T.loadTesting, T.codex], line: [t(1, 13), "Codex writes the k6 script; we ramp to three hundred virtual users."] },
  { id: "nov25-chat", stream: S.nov25, start: t(1, 38, 45), end: t(2, 5, 10), title: "Questions from chat", level: "beginner", topics: [T.buildInPublic], line: [t(1, 40), "Someone asks whether serverless Postgres solves this. Short answer: it moves the problem."] },
  { id: "nov25-n1", stream: S.nov25, start: t(2, 5, 10), end: t(2, 36, 30), title: "Fixing an N+1 in the invoices list", level: "intermediate", topics: [T.postgres, T.pagination], line: [t(2, 8, 45), "One query per invoice for its customer. Postgres is fast, but not two hundred round trips fast."] },
  { id: "nov25-first-run", stream: S.nov25, start: t(2, 36, 30), end: t(3, 2, 15), title: "Load test, first run", level: "intermediate", topics: [T.loadTesting], line: [t(2, 40), "Fifty users fine, a hundred fine, and then the error rate climbs."] },
  { id: "nov25-too-many", stream: S.nov25, start: t(3, 2, 15), end: t(3, 11, 50), title: "\"Too many clients\" under a load test", level: "intermediate", topics: [T.postgres, T.loadTesting], summary: "A k6 load test on the app's API hits Postgres' connection limit at about two hundred users. Subham reads the error, explains why raising max_connections only moves the wall, and puts pgBouncer in transaction mode in front.", line: [t(3, 4, 2), "...at two hundred virtual users Postgres says sorry, too many clients, so the pool is opening connections it never gives back..."] },
  { id: "nov25-transaction", stream: S.nov25, start: t(3, 11, 50), end: t(3, 48), title: "pgBouncer in transaction mode", level: "intermediate", topics: [T.pgbouncer, T.postgres], line: [t(3, 14, 20), "Transaction mode, twenty real connections, and the same three hundred users get zero errors."] },
  { id: "nov25-review", stream: S.nov25, start: t(3, 48), end: t(4, 30, 10), title: "Reviewing the agent's pull request", level: "intermediate", topics: [T.claudeCode, T.codex], line: [t(3, 52), "Read the diff like a reviewer who has to own it in production."] },
  { id: "nov25-wrap", stream: S.nov25, start: t(4, 30, 10), end: t(5, 5), title: "Wrap-up and what is next", level: "beginner", topics: [T.buildInPublic], line: [t(4, 33), "Next time: backups, and restoring them for real."] },
  // 5 Dec: invoices API, just indexed.
  { id: "dec5-plan", stream: S.dec5, start: t(0, 9, 40), end: t(0, 22), title: "Planning the invoices endpoints with Opus 5.5", level: "beginner", topics: [T.claudeCode, T.pagination], line: [t(0, 11), "Two endpoints, a cursor, and error codes we can promise."], isPick: true },
  { id: "dec5-setup", stream: S.dec5, start: t(0, 22), end: t(0, 47, 20), title: "Reading the old invoices code", level: "beginner", topics: [T.nextjs], line: [t(0, 25), "The page parameter is everywhere, so it cannot just disappear."] },
  { id: "dec5-cursor", stream: S.dec5, start: t(0, 47, 20), end: t(1, 2, 5), title: "Cursor pagination for GET /invoices", level: "intermediate", topics: [T.pagination, T.postgres], line: [t(0, 50, 10), "An opaque cursor of created-at and id, so the next page never skips or repeats a row."], isPick: true },
  { id: "dec5-page", stream: S.dec5, start: t(1, 2, 5), end: t(1, 31, 10), title: "Keeping ?page working for old clients", level: "intermediate", topics: [T.pagination], line: [t(1, 5), "Old clients still send page equals three; we translate it to a cursor and warn in a header."], isPick: true },
  { id: "dec5-errors", stream: S.dec5, start: t(1, 31, 10), end: t(1, 58), title: "Structured error codes on every 4xx", level: "intermediate", topics: [T.errorCodes], line: [t(1, 33, 30), "Every 4xx gets a code a client can switch on, not just a message."], isPick: true },
  { id: "dec5-tests", stream: S.dec5, start: t(1, 58), end: t(2, 18, 45), title: "Tests for the error shapes", level: "intermediate", topics: [T.errorCodes, T.evals], line: [t(2, 0, 30), "One test per code, so a refactor cannot quietly change what clients see."] },
  { id: "dec5-review", stream: S.dec5, start: t(2, 18, 45), end: t(2, 50), title: "Reviewing the agent's diff before merging", level: "intermediate", topics: [T.claudeCode, T.codex], line: [t(2, 21), "Codex flags the missing index on created-at before Postgres does."], isPick: true },
  { id: "dec5-index", stream: S.dec5, start: t(2, 50), end: t(3, 12), title: "The index the cursor needs", level: "advanced", topics: [T.postgres, T.pagination], line: [t(2, 52, 40), "A composite index on created-at and id, in the same order as the cursor."] },
  { id: "dec5-docs", stream: S.dec5, start: t(3, 12), end: t(3, 40, 30), title: "Documenting the endpoints", level: "beginner", topics: [T.nextjs], line: [t(3, 15), "The docs page is generated from the same schema the API validates with."] },
  { id: "dec5-chat", stream: S.dec5, start: t(3, 40, 30), end: t(4, 10), title: "Questions from chat: Claude Code or Codex?", level: "beginner", topics: [T.claudeCode, T.codex], line: [t(3, 42), "Both. One writes, the other reviews, and they switch when one gets stuck."], isPick: true },
  { id: "dec5-deploy", stream: S.dec5, start: t(4, 10), end: t(4, 45), title: "Shipping it behind a flag", level: "intermediate", topics: [T.k3s], line: [t(4, 12, 30), "The new endpoints go out dark, then on for one customer, then everyone."] },
  { id: "dec5-wrap", stream: S.dec5, start: t(4, 45), end: t(5, 10), title: "Wrap-up", level: "beginner", topics: [T.buildInPublic], line: [t(4, 47), "Next week: checkout."] },
];

export interface FixtureSection extends Section {
  line: { at: number; text: string };
}

export const sections: FixtureSection[] = seeds.map((s) => ({
  id: s.id,
  video: s.stream,
  startSeconds: s.start,
  endSeconds: s.end,
  title: s.title,
  summary: s.summary,
  level: s.level,
  topics: s.topics,
  isPick: s.isPick,
  line: { at: s.line[0], text: s.line[1] },
}));

export const sectionById = (id: string) => sections.find((s) => s.id === id);

export const courses: CourseSummary[] = [
  {
    slug: "postgres-in-production",
    title: "Run Postgres in production on your own server",
    summary: "Connection pooling, a database on its own server, roles and backups, without AWS managed services.",
    level: "intermediate",
    coverVideoId: courseVideos.serverless.externalId,
    lessonCount: 14,
    durationSeconds: 8700,
    streamCount: 5,
    videoCount: 1,
    modules: [
      { title: "Why Postgres runs out", lessonCount: 3 },
      { title: "Pooling", lessonCount: 3 },
      { title: "Access and roles", lessonCount: 3 },
      { title: "Running it", lessonCount: 5 },
    ],
  },
  {
    slug: "agents-as-one-team",
    title: "Run Claude Code and Codex as one team",
    summary: "Agents on every machine, each in its own worktree, with a boss agent and reviews you can trust.",
    level: "beginner",
    coverVideoId: courseVideos.agents.externalId,
    lessonCount: 9,
    durationSeconds: 6600,
    streamCount: 3,
    videoCount: 2,
    modules: [
      { title: "One agent", lessonCount: 3 },
      { title: "Many agents", lessonCount: 3 },
      { title: "Reviews", lessonCount: 3 },
    ],
  },
  {
    slug: "an-api-that-holds-up",
    title: "Build an API that holds up",
    summary: "Cursor pagination, structured errors, and the three things every API ships with.",
    level: "intermediate",
    coverVideoId: streams.dec5.externalId,
    lessonCount: 8,
    durationSeconds: 5100,
    streamCount: 3,
    videoCount: 0,
    modules: [
      { title: "Pages", lessonCount: 3 },
      { title: "Errors", lessonCount: 3 },
      { title: "Shipping", lessonCount: 2 },
    ],
  },
];

/** The sample learner's progress: five lessons into the Postgres course. */
export const progress: CourseProgress[] = [
  {
    slug: "postgres-in-production",
    doneByModule: [3, 2, 0, 0],
    done: 5,
    total: 13,
    next: {
      id: "lesson-6",
      number: 6,
      title: "\"Too many clients\" under a load test",
      module: "Pooling",
      kind: "section",
      videoId: streams.nov25.externalId,
      publishedAt: streams.nov25.publishedAt,
      startSeconds: t(3, 2, 15),
      endSeconds: t(3, 11, 50),
      durationSeconds: t(0, 9, 35),
    },
  },
];

export const viewer = { name: "Riya Nair" };

export const overview = { streams: 29, totalSeconds: 143 * 3600, sections: 412 };

/** Sections the sample learner has watched. */
export const watched = ["oct23-own-server", "oct23-serverless", "nov25-first-run", "nov25-migration"];

// ---------------------------------------------------------------------------
// The Postgres course in full, for the course page and the player. Its
// lessons are the sections above, a course video, and one lesson whose
// stream was withdrawn, so every lesson state shows.
// ---------------------------------------------------------------------------

function sectionLesson(number: number, sectionId: string): Lesson {
  const section = sectionById(sectionId)!;
  return { kind: "section", id: `lesson-${number}`, title: section.title, section };
}

export const courseDetails: CourseDetail[] = [
  {
    ...courses[0]!,
    shortTitle: "Postgres in production",
    goal:
      "Why serverless runs Postgres out of connections, how pgBouncer fixes it, and how to run the database on its own server with roles, backups and regions. No AWS managed services. All of it built live on stream.",
    level: "beginner",
    levelTo: "intermediate",
    publishedAt: "2026-11-20",
    updatedAt: "2026-11-26",
    outcomes: [
      "pgBouncer pooling in front of Postgres",
      "The database on its own server, apps on K3s",
      "Roles you own, without RLS sprawl",
      "Backups you have restored at least once",
      "A 100-user app hosted for under $10 a month",
    ],
    modules: [
      {
        id: "why",
        title: "Why Postgres runs out",
        lessons: [
          {
            kind: "video",
            id: "lesson-1",
            title: courseVideos.serverless.title,
            video: courseVideos.serverless,
            summary:
              "Serverless opens a new Postgres connection for every request, and Postgres only has so many to give. How Subham runs Postgres in production: pgBouncer in front, the database on its own server, and no AWS managed services. Cut from a live build.",
            level: "beginner",
            cutFrom: streams.oct23,
            chapters: [
              { startSeconds: 0, title: "Intro" },
              { startSeconds: t(0, 1, 59), title: "The database gets its own server" },
              { startSeconds: t(0, 2, 42), title: "Why I skip AWS managed services" },
              { startSeconds: t(0, 4, 8), title: "A 100-user app for under $10" },
              { startSeconds: t(0, 5, 49), title: "RLS or your own RBAC?" },
              { startSeconds: t(0, 6, 39), title: "Serving the nearest region" },
            ],
          },
          sectionLesson(2, "oct23-own-server"),
          sectionLesson(3, "oct23-hosting"),
        ],
      },
      {
        id: "pooling",
        title: "Pooling",
        lessons: [
          sectionLesson(4, "oct23-pgbouncer"),
          sectionLesson(5, "oct23-pool-modes"),
          sectionLesson(6, "nov25-too-many"),
        ],
      },
      {
        id: "access",
        title: "Access and roles",
        lessons: [
          sectionLesson(7, "oct18-rbac"),
          sectionLesson(8, "oct18-jwt"),
          {
            kind: "unavailable",
            id: "lesson-9",
            title: "A roles table you can read in one query",
            reason: "the source stream is no longer public on YouTube",
          },
        ],
      },
      {
        id: "running",
        title: "Running it",
        lessons: [
          sectionLesson(10, "oct23-aws"),
          sectionLesson(11, "nov6-docker-vps"),
          sectionLesson(12, "nov6-k3s"),
          sectionLesson(13, "nov10-backups"),
          sectionLesson(14, "nov6-regions"),
        ],
      },
    ],
  },
];

/** The sample learner's place in each course's lessons, as `progress/course` answers it. */
export const lessonProgress: Record<string, LessonProgress> = {
  "postgres-in-production": {
    done: ["lesson-1", "lesson-2", "lesson-3", "lesson-4", "lesson-5"],
    // Seconds from the start of the video: 3:04:02, inside lesson 6's section.
    resume: { lessonId: "lesson-6", positionSeconds: t(3, 4, 2) },
  },
};

/** Transcripts for the sections that have one in the sample, by section id. */
export const transcripts: Record<string, TranscriptLine[]> = {
  "nov25-too-many": [
    { startSeconds: t(3, 2, 15), text: "Okay, k6 is ramping. Fifty users, a hundred, still fine." },
    { startSeconds: t(3, 3, 10), text: "Two hundred\u2026 and there it is. Errors all over the API logs." },
    {
      startSeconds: t(3, 4, 2),
      text: "At two hundred virtual users Postgres says sorry, too many clients already, so every request is opening its own connection.",
    },
    { startSeconds: t(3, 5, 20), text: "Our Next.js routes behave like serverless here: each one grabs a connection and never shares it." },
    { startSeconds: t(3, 6, 45), text: "We could raise max_connections, but every connection costs Postgres memory. That only moves the wall." },
    { startSeconds: t(3, 8, 30), text: "So the pool goes in the middle. pgBouncer, transaction mode, twenty real connections." },
    { startSeconds: t(3, 10, 55), text: "Run it again\u2026 three hundred users, zero errors. That is the fix." },
  ],
};
