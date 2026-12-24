# Deployment

Asklog LMS runs on one server as a single-node [k3s](https://k3s.io) cluster:
the web, the api and their Postgres database. Argo CD on that server keeps the
cluster in step with git.

| What | Where |
|---|---|
| Web | https://learn.asklog.ai |
| Api | https://learn-api.asklog.ai |
| Postgres | in the cluster only, reachable from the api alone |

```
deployment/
  docker/        api.Dockerfile, web.Dockerfile (+ web.nginx.conf)
  kubernetes/    what Argo CD applies (kustomize): web, api, Postgres, ingresses, TLS issuer
  argocd/        namespace, Argo CD project and Application, applied once by hand
  promote.sh     writes the `deploy` branch (run by CI)
  SETUP.md       the one-time server setup
```

## How a change reaches the server

1. Before a pull request is opened, `pnpm check` (typecheck, lint, test,
   build) runs locally; the pull request says so. GitHub Actions is used for
   deployment only, so pull requests and forks run no workflows.
2. **Review is the gate.** A merge to `main` deploys with nobody approving
   the deploy, so everything rides on what may reach `main`. Its ruleset
   (`main protection`) allows changes only through a pull request, squash
   merged, with linear history and every review thread resolved; it requires
   zero approving reviews. Every pull request also gets a Codex review, and
   is merged only once that review reports nothing remains on its current
   head, with no open threads. Pull requests from forks follow the same path,
   and their workflows never see a secret.
3. Merging to `main` runs `.github/workflows/deploy.yml` if the merge touches
   the apps, their dependencies or `deployment/` (other than its Markdown). It
   builds both images on GitHub's arm64 runners and pushes them to
   `ghcr.io/asklog/asklog-lms-{api,web}:sha-<commit>`.
4. Its promote job runs right after, with no manual approval (step 2 is
   the review, and forks never reach the `production` environment or its
   key). It runs `promote.sh`, which commits to the
   `deploy` branch:
   `base/` (a copy of `deployment/kubernetes/` from that main commit) and a
   `kustomization.yaml` pinning each image to its digest.
5. Argo CD on the server watches `deploy` and applies it. The repo is public,
   so it reads over HTTPS without credentials; nothing connects in to the
   server and the server holds no GitHub token.

Deploy runs one at a time and each deploys `main`'s tip when it starts, so a
burst of merges ends with the newest one live, never an older one.

Why a separate `deploy` branch: `main` is protected (pull requests only, no
bypass), so CI cannot commit image bumps there. Every rollout is still a git
commit, written only by CI, and `main` stays the source of truth.

### Admin editor and review queue compatibility

Roll out the API and web changes together. If staged, finish the API rollout
first. Pause course edits until the old API instances have drained. They can
still accept writes from older tabs without the new checks. No database
migration is needed for these checks.

The API now requires the reviewed `revision` for publication changes and
deletion, `expectedStatus` for details and outline saves, and the displayed
topic name as `expectedName` for topic and section decisions, with the
displayed section title as `expectedSectionTitle`. Older requests
return `INVALID_INPUT`. Keep any unsaved work in its tab and open a fresh tab
to compare it with the saved course before reapplying edits. A new editor
will not open a course returned without a revision.

The queues still accept offsets for older clients. Reload older review tabs
to use `nextCursor` paging, which tolerates decisions made in another tab.

### Who can write `deploy`

Whatever lands on `deploy` goes live, so two rulesets guard it:

- **`deploy branch history`**: nobody may delete `deploy` or force-push to
  it. There is no bypass at all, so its history can only grow, and every
  rollout stays on record.
- **`deploy branch writes`**: nobody may create `deploy`, push to it or
  merge a pull request into it, admins included, except deploy keys. The
  only deploy key with write access belongs to the Deploy workflow: its
  private half is the `DEPLOY_BRANCH_KEY` secret of the `production`
  environment, which only jobs on `main` can use. The key lives in an ssh-agent for the length of the
  promote step only and never touches the runner's disk.

Every other branch and every tag has its own ruleset that only admins
bypass, so the deploy key can write `deploy` and nothing else. Pull requests
target `main` only.

To rotate the key: generate a new ed25519 key pair, add the public half as a
deploy key with write access, store the private half as `DEPLOY_BRANCH_KEY`
in the `production` environment, then delete the old deploy key.

### Rolling back a bad release

1. **Stop it from spreading.** Pause promotion first, so no new run can
   start: Actions -> Deploy -> Disable workflow (`gh workflow disable
   deploy.yml`). Disabling does not stop runs that already exist, so then
   drain them: cancel every queued or running Deploy run (`gh run cancel
   <id>`). Check the queue is empty before going on:

   ```sh
   # Every unfinished Deploy run, filtered by GitHub and paged through to
   # the end (not just the newest page). Three outcomes: "queue empty"
   # (exit 0), the unfinished runs and "queue NOT empty" (exit 2), or
   # "queue UNKNOWN" (exit 1) if any GitHub call fails. Go on only on the first.
   (
     found=0
     for state in requested queued pending waiting in_progress; do
       runs=$(gh api --paginate \
         "repos/asklog/asklog-lms/actions/workflows/deploy.yml/runs?status=$state&per_page=100" \
         --jq '.workflow_runs[] | "\(.id) \(.status) \(.head_sha)"') ||
         { echo "queue UNKNOWN: listing '$state' runs failed; do not go on" >&2; exit 1; }
       if [ -n "$runs" ]; then printf '%s\n' "$runs"; found=1; fi
     done
     if [ "$found" -eq 0 ]; then
       echo "queue empty" >&2
     else
       echo "queue NOT empty: cancel the runs above, then check again" >&2
       exit 2
     fi
   )
   ```
2. **Revert on `main`.** Open and merge a pull request that reverts the bad
   change.
3. **Deploy the fix.** Enable the workflow again (`gh workflow enable
   deploy.yml`) and start it by hand (`gh workflow run deploy.yml`). It
   promotes `main`'s tip, now without the bad change.

**Emergency, when the cluster cannot wait for step 2:** once step 1 shows an
empty queue, the repository owner adds themselves to the bypass list of
`deploy branch writes`, pushes a commit to `deploy` that reverts its newest
one (a normal, fast-forward push: `deploy branch history` still forbids
force-pushes, also for them), and removes the bypass again. Argo CD rolls back within minutes.
Keep promotion paused until step 2 has landed, or the next deploy would
promote the bad revision again; then do step 3.

The Argo CD project (`argocd/project.yaml`) limits the damage of a bad
`deploy` commit further: it can only touch the `asklog-lms` namespace, only
the kinds the app is made of, and nothing cluster-wide.

## Images

- **api**: `apps/api` compiled with `tsc`, run by `node dist/server.js` on
  port 8080 as the non-root `node` user, with a production-only
  `node_modules` installed frozen from the lockfile and its SQL migrations
  (`drizzle/`). `/health` answers
  without touching the database.
- **web**: the static export of `apps/web` (`output: "export"`), served by
  `nginx-unprivileged` on port 8080 as uid 101. `/health` answers from nginx.

Base images are pinned by digest and the workflow actions by commit SHA;
bump them by hand. The repository's Actions settings require full-SHA pins,
so a workflow step that uses a tag or branch fails to start. The GHCR packages are public, so the
cluster pulls them without credentials.

Build one locally from the repo root:

```sh
docker build -f deployment/docker/api.Dockerfile -t asklog-lms-api .
```

## Postgres

A `StatefulSet` running the official `postgres` image (alpine, digest
pinned) as its non-root `postgres` user, with a 10 Gi volume on the node's
disk (k3s `local-path`).

- **Logins:** three, each with its own Secret (key `password`), created by
  hand on the server (`SETUP.md`) and never committed:
  - `postgres`, the superuser, for administration only. Secret
    `asklog-lms-postgres-admin`, read by Postgres alone.
  - `asklog`, the api's login: may connect to the `asklog` database only
    and read and write rows in its tables (current and future), but cannot
    create or change tables, roles or databases. Secret
    `asklog-lms-postgres-app`. The api gets it as `PGPASSWORD`, next to
    `PGHOST`, `PGPORT`, `PGDATABASE` and `PGUSER`.

  - `asklog_migrator`, the migration login: a member of `asklog_owner`
    with no privileges of its own (`NOINHERIT`). Secret
    `asklog-lms-postgres-migrator`.

  The `asklog` database and everything in it belong to `asklog_owner`, a
  role that cannot log in. Schema changes run as that role, so the api is
  granted every new table automatically. The maintenance databases
  `postgres` and `template1` admit only the superuser.
  `postgres/init-app-role.sh` sets all of this up when Postgres first
  creates its data.
- **Migrations:** SQL written by drizzle-kit from
  `apps/api/src/db/schema.ts` into `apps/api/drizzle/`, forward only. The
  api pod's `migrate` init container (`node dist/db/migrate.js`, the api
  image) applies them before the api starts, as `asklog_migrator`
  connected with `role=asklog_owner`, in one transaction under an advisory
  lock, so two pods starting together never both migrate. A failed
  migration applies nothing and leaves the pod in `Init`, while the
  previous pod keeps serving. The migration history is in its own
  `migrations` schema, which the api's login cannot read. A migration must
  keep working with the api version still running during the rolling
  update.
- **Rotating a password:** the Secrets are read on first start only, so a
  new password goes into Postgres and the Secret together (`SETUP.md`,
  "Rotating a database password"), then the api restarts to pick it up.
- **Network:** a `NetworkPolicy` lets only the api's pods and the nightly
  ingest's connect. k3s
  applies it a few seconds after a pod starts, so the api must retry its
  first connection rather than exit.
- **Resources:** requests 100m CPU / 256 Mi, limit 1 Gi memory.
- **Backups:** not set up yet. Follow-up: a nightly `pg_dump` CronJob to
  storage off the server.

The volume outlives the pod and Argo CD syncs: deleting the StatefulSet keeps
the data. Deleting the PVC (or the namespace) deletes it.

## YouTube ingest

`ingest/cronjob.yaml` runs the api image as `node dist/scripts/ingest.js
reconcile --nightly` at 21:30 UTC (03:00 IST): it brings the channel's videos
and their chapter sections up to date and flags videos that can no longer
play (`apps/api/src/ingest`). Each run is a row in `ingest_runs`, with its
counts or its error; a second run while one is running is refused.

- The public RSS feed supplies the newest 15 videos. Each video must
  appear on its channel's public Live or Videos tab and pass oEmbed.
  Reconciliation checks older videos and course videos too. A failed or
  empty listing stops the run before catalog changes. No YouTube API key
  is needed.
- **Login:** the api's own, `asklog` (rows only). Its pods carry their own
  label, `app: asklog-lms-ingest`, so the api's Service never routes to them.
- **When it stops succeeding:** `ingest/check-cronjob.yaml` runs at 23:30 UTC
  and emails `ADMIN_EMAILS` through Resend when no reconcile has succeeded
  for 25 hours. It looks for the missing success, so it also covers a job
  that never started or died before its `ingest_runs` row. The admin's
  overview shows the same warning. Neither can report the whole cluster
  being down.
- **Test the alert:** `kubectl -n asklog-lms create job --from=cronjob/asklog-lms-ingest-check check-now`,
  then `kubectl -n asklog-lms logs job/check-now`: `check ok`, or the problem
  and an email. Before the first nightly run it reports that the ingest has
  never succeeded, which tests the email too.
- **Run it now:** `kubectl -n asklog-lms create job --from=cronjob/asklog-lms-ingest ingest-now`,
  then `kubectl -n asklog-lms logs job/ingest-now`.

## Routing and TLS

k3s ships Traefik as its ingress. Each app has its own host:

- `learn.asklog.ai` goes to the web.
- `learn-api.asklog.ai` goes to the api.

Plain HTTP is redirected to HTTPS (Traefik Middleware `redirect-https`).

Certificates come from Let's Encrypt through cert-manager (installed once,
`SETUP.md`): each Ingress names the namespace's `letsencrypt` Issuer, and
cert-manager answers the HTTP-01 challenge through Traefik, stores the
certificate in a Secret and renews it 30 days before it expires.

Why this and not a proxy's origin certificate: everything stays on the
server and in git, renewal is automatic, no certificate or key is ever
copied by hand, and the DNS provider's account-wide TLS settings stay
untouched. The DNS records are plain `A` records (not proxied), because the
HTTP-01 challenge must reach the server directly.

## Server setup (once)

Done by hand on the server, step by step: `SETUP.md`.
