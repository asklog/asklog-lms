# Asklog LMS

Asklog LMS is a learning platform for asklog users and stream viewers. It is built in the open, live on stream, so anyone can follow along, read the code and use it as a reference.

The project is at the very start: this commit is only the monorepo skeleton. There are no API routes and no UI yet.

## Structure

```
asklog-lms/
├── apps/
│   ├── api/          Backend: Node.js, Express, TypeScript (run with tsx)
│   │   └── src/server.ts
│   └── web/          Frontend: Next.js (App Router), React, TypeScript
│       └── app/      layout.tsx and page.tsx, the minimum Next.js needs
├── packages/
│   └── contracts/    Types and value lists the api and web share
├── eslint.config.js  One lint config for the whole repo
├── tsconfig.base.json  Shared TypeScript settings each app extends
├── pnpm-workspace.yaml  Tells pnpm which folders are workspace packages
└── package.json      Root scripts that run across every app
```

It is a [pnpm workspace](https://pnpm.io/workspaces): one install at the root sets up every app, and each app keeps its own `package.json` and dependencies.

## Getting started

You need Node.js 22.13 or newer and pnpm 11 (`corepack enable` picks the pinned version from `package.json`).

```sh
pnpm install
pnpm dev:api   # api on http://localhost:5021
pnpm dev:web   # web on http://localhost:5020
```

The api's database is Postgres 18, with the same roles as production (`deployment/README.md`, "Postgres"). Locally it runs from nix, with no Docker:

```sh
pnpm --filter @asklog-lms/api db:start   # Postgres on localhost:5022, migrated (data in apps/api/.pgdata)
pnpm --filter @asklog-lms/api db:seed    # replace its catalog with sample data
pnpm --filter @asklog-lms/api db:stop
```

`pnpm dev:api` applies pending migrations first, and the api's tests create a fresh, migrated database per test file (dropped afterwards), so both need it running.

The schema is `apps/api/src/db/schema.ts` (Drizzle). After changing it, `pnpm --filter @asklog-lms/api db:generate` writes the migration into `apps/api/drizzle/`; commit both.

## The api's functions

The api is a set of functions, called as `POST /<group>/<name>` with the input as a JSON body (or several at once as `POST /api` with `[{ "function": "<group>/<name>", "data": {...} }]`). Every answer is HTTP 200 with an envelope from `@asklog-lms/contracts`: `{ "status": "ok", "output": ... }`, or `{ "status": "error", "errorMessage": "...", "errorCode": "..." }` with a code a client can branch on (`UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `UNKNOWN_FUNCTION`).

A function lives in `apps/api/src/functions/<group>/` with zod schemas for its input and output and who may call it (`auth: "none"`, a signed-in account by default, or `"admin"`), and is listed in `apps/api/src/functions/index.ts`. Clients call it through `createApiClient` from `@asklog-lms/contracts`.

The `bruno/` collection holds requests for each function. With the api running (`pnpm dev:api`):

```sh
cd bruno && pnpm dlx @usebruno/cli run --env local
```

Signed out, functions that need an account answer `UNAUTHENTICATED`. To run them as a learner, pass a session cookie (and a lesson id) as secret variables, never written into the collection, for example from 1Password: `op run -- sh -c 'pnpm dlx @usebruno/cli run --env local --env-var "sessionCookie=$SESSION_COOKIE" --env-var "lessonId=$LESSON_ID"'`.

## Proposing section topics

Run this by hand with a signed-in local Codex or Claude CLI. The command sends the taxonomy, section titles, summaries and video metadata to the selected agent. It selects untagged, non-rejected sections of confirmed, available videos that the streamer has not excluded.

```sh
pnpm --filter @asklog-lms/api topics propose --agent codex --limit 20 --dry-run
pnpm --filter @asklog-lms/api topics propose --agent claude --limit 20
```

Both commands save the answer under `apps/api/.topics/`. A dry run stops before writing proposals. To work with the files yourself, export the input and import the answer using paths relative to `apps/api`.

```sh
pnpm --filter @asklog-lms/api topics export --out .topics-input.json --limit 20
# Give the exported instructions and data to the agent and save its JSON answer.
pnpm --filter @asklog-lms/api topics import .topics-answer.json --by codex
```

To continue even when the agent skips an entire batch, pass `--after CURSOR` to the next `propose` or `export` command. Use the cursor printed by `propose` or the exported JSON's `nextCursor`. A null cursor means the last batch was reached. Omit `--after` to revisit skipped sections from the beginning.

Each answer must copy the exported `sectionId` and `revision` together. Re-export older batches that lack revisions. Both workflows recheck the section under lock and skip it if its content changed, it already has a tag or it is no longer eligible. A rewritten section remains available for a fresh export.

Import keeps existing topics, skips rejected topics and reports naming conflicts. New topics and tags stay private pending review. When reviewed content promotes a topic, the loader uses the reviewed name and description and clears generated aliases and category assignments. A display name alone gets a slug derived from that spelling, with a numeric suffix if needed.

## Commit convention

Every commit and every pull request title follows [Conventional Commits](https://www.conventionalcommits.org/). Pull requests are squash merged, so the title becomes the commit on `main`.

```
<type>(<optional scope>): <short summary>
```

| Type    | Use it for                                  |
| ------- | ------------------------------------------- |
| `feat`  | A new feature                               |
| `fix`   | A bug fix                                   |
| `docs`  | Documentation only                          |
| `chore` | Tooling, dependencies and housekeeping      |
| `ci`    | GitHub Actions and other CI changes         |

Scopes name the app or package a change touches, such as `web` or `api`. For example: `feat(web): add the course list page`, `fix(api): reject empty titles`, `chore: bump typescript`.

## Commands

| Command          | What it does                                   |
| ---------------- | ---------------------------------------------- |
| `pnpm typecheck` | Type-checks every app                          |
| `pnpm lint`      | Lints the whole repo with ESLint               |
| `pnpm test`      | Runs every app's tests                         |
| `pnpm build`     | Builds every app                               |
| `pnpm check`     | Typecheck, lint, test and build in one go      |

## Contributing

Pull requests are welcome. Fork the repo, make your change on a branch, and open a pull request against `main`.

- Pull requests must target `main`. Pull requests against any other branch are closed without review.
- `main` is protected: every change goes through a pull request, and nothing is pushed to it directly.
- Pull requests are squash merged, so each one lands on `main` as a single commit named after the pull request.
- Run `pnpm check` (typecheck, lint, test, build) before you open one: GitHub Actions is used for deployment only, so pull requests run no checks.
- The `deploy` branch is written only by the deploy workflow after a merge to `main`; nobody else can push to it or merge into it.

## Security

Please do not report security issues in public issues or pull requests. Report them privately through [GitHub's private vulnerability reporting](https://github.com/asklog/asklog-lms/security/advisories/new) instead.

## License

[MIT](LICENSE)
