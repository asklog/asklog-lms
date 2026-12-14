# Server setup

The one-time setup of the server Asklog LMS runs on: an Ubuntu 24.04 arm64
machine with a public IP, running a single-node k3s cluster. Every step is
typed by hand on the server, in order. How changes reach the server after
this: `deployment/README.md`.

Placeholders: `<server>` is your SSH host alias for the machine and
`<SERVER_IP>` its public IP. Never paste real addresses, host names,
passwords or keys into this file; the repo is public.

What we end up with:

```
GitHub (main) --Actions--> GHCR images + `deploy` branch
                                   |
                     Argo CD pulls | (HTTPS, read-only)
                                   v
k3s --> Traefik :443 --> learn.asklog.ai      -> asklog-lms-web
                     --> learn-api.asklog.ai  -> asklog-lms-api --> asklog-lms-postgres
        cert-manager: Let's Encrypt certificates for both hosts
```

Steps 1-5 prepare the machine and k3s; skip any whose **Check** already
passes. Before step 10 the deployment PR must be merged and the **Deploy**
workflow on `main` must have finished, so the `deploy` branch and the images
exist.

---

## 0. Before you start (off screen)

**Why:** two things can show the server's address or change it under you.

- **Static public IP.** If the provider gave the machine a temporary
  (ephemeral) public IP, switch it to a static (reserved) one now, before
  DNS points at it. On most providers this releases the old address, which
  drops any SSH session: update `HostName` in the alias below and reconnect.
- **First SSH connection.** OpenSSH's first-use host key prompt can print the
  resolved IP even when you connect through an alias. Make the first
  connection off stream and compare the fingerprint with the one the
  provider's console shows, so later connections are silent.

On your laptop, once, in `~/.ssh/config`:

```
Host <server>
  HostName <SERVER_IP>
  User <user>
  ForwardAgent no
  PreferredAuthentications publickey
```

---

## 1. SSH in

**Why:** everything below runs on the server. The alias means the IP never
has to be typed (or shown).

```sh
ssh <server>
```

**Check:**

```sh
uname -m                                  # aarch64
grep PRETTY_NAME /etc/os-release          # Ubuntu 24.04.x LTS
```

---

## 2. Update the OS

**Why:** start from current security patches before installing anything.

```sh
sudo apt update
sudo apt full-upgrade -y
[ -f /var/run/reboot-required ] && sudo reboot
```

After a reboot, wait a minute and `ssh <server>` again.

**Check:**

```sh
apt list --upgradable 2>/dev/null | tail -n +2   # prints nothing
```

---

## 3. Firewall

**Why:** web traffic (80 for the certificate challenge and the redirect, 443
for the site) may have to get through two firewalls: the provider's network
firewall in front of the machine, and host `iptables` rules some cloud images
ship that reject everything except SSH. Do this **before** installing k3s:
reloading the host rules later would wipe the rules k3s adds.

### 3a. Network firewall (provider console)

Allow inbound TCP `80` and `443` from `0.0.0.0/0` in the firewall, security
group or security list attached to the machine.

### 3b. Host iptables (on the server)

Look at what's there first:

```sh
command -v ufw >/dev/null && sudo ufw status       # if ufw exists: Status: inactive
sudo iptables -S INPUT
sudo iptables -S FORWARD
```

Inbound and forwarded traffic are separate problems; handle each on its own.

**Inbound (INPUT).** Any `REJECT` or `DROP` rule, or a `-P INPUT DROP`
policy, blocks 80 and 443. Put the two ACCEPT rules at positions 1 and 2,
so they match before any deny rule and before the policy, whatever the
chain looks like. Any copy already in the chain is removed first: it might
sit below a deny rule, and a rerun must still end with them on top.

```sh
for port in 443 80; do
  rule=(-p tcp -m state --state NEW -m tcp --dport "$port" -j ACCEPT)
  while sudo iptables -D INPUT "${rule[@]}" 2>/dev/null; do :; done
  sudo iptables -I INPUT 1 "${rule[@]}"
done
```

**Forwarding (FORWARD).** Pod traffic is forwarded. k3s adds its own
ACCEPT rules for the pod network, so a `DROP` policy is fine, but an
unscoped catch-all `-A FORWARD -j REJECT` (no interface, address or port,
as some cloud images ship) would be hit first for anything k3s does not
cover. Remove that rule only; REJECT rules scoped to an interface, address
or port are someone's deliberate restriction and stay:

```sh
catch_all='^-A FORWARD -j REJECT( --reject-with [a-z0-9-]+)?$'
sudo iptables -S FORWARD | grep -E "$catch_all" | sed 's/^-A /-D /' \
  | while read -r rule; do sudo iptables $rule; done
```

**Keep it across reboots.** If the image restores saved rules at boot
(`/etc/iptables/rules.v4` exists), save the new ones over them; without
that file nothing is restored at boot, so there is nothing to save:

```sh
[ -f /etc/iptables/rules.v4 ] && sudo netfilter-persistent save
```

Save before installing k3s (step 4): saving afterwards would also store
k3s' own rules, which it recreates at every start.

**Check:**

```sh
sudo iptables -S INPUT | grep -- '^-A' | head -2       # the ACCEPT rules for 80, then 443
sudo iptables -S FORWARD | grep -cE "$catch_all"      # 0: no catch-all REJECT left
```

From your laptop, before k3s is installed (off screen: curl's error names
the address):

```sh
curl -sSI --connect-timeout 5 http://<SERVER_IP>
```

**Expect:** `Connection refused` right away (the port is reachable, nothing
listens yet). A `Connection timed out` after 5 seconds means a firewall
still drops it.

---

## 4. Install k3s

**Why:** k3s is a complete Kubernetes in one small binary, made for small
servers and ARM. It brings Traefik (the ingress on ports 80/443), a load
balancer for a single node, CoreDNS, network policies and local storage.

```sh
curl -sfL https://get.k3s.io | INSTALL_K3S_VERSION=v1.36.7+k3s1 sh -
```

(Kubernetes 1.36: the newest version cert-manager 1.21, step 6, supports.
Move to a newer k3s only together with a cert-manager release that supports
it: https://cert-manager.io/docs/releases/.)

**Check:**

```sh
sudo systemctl is-active k3s     # active
k3s --version                    # k3s version v1.36.7+k3s1
```

---

## 5. kubectl access

**Why:** `kubectl` is how we talk to the cluster. k3s writes its admin
kubeconfig as root-only; we give our user its own copy instead of making
that file world-readable.

```sh
mkdir -p ~/.kube
sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
sudo chown "$USER:" ~/.kube/config
chmod 600 ~/.kube/config
grep -q KUBECONFIG ~/.bashrc || echo 'export KUBECONFIG=~/.kube/config' >> ~/.bashrc
export KUBECONFIG=~/.kube/config
```

**Screen warning:** never `cat` that file on stream: it holds the cluster's
admin credentials.

**Check:**

```sh
kubectl get nodes                       # one node, STATUS Ready
kubectl get pods -n kube-system         # coredns, local-path-provisioner, metrics-server, traefik, svclb-traefik-... Running
kubectl get storageclass                # local-path (default)
curl -sI http://localhost | head -1     # HTTP/1.1 404 Not Found  (Traefik answers; no routes yet)
```

---

## 6. Install cert-manager

**Why:** cert-manager gets the Let's Encrypt certificates for both hosts
and renews them before they expire. The app's `Issuer` and Ingresses (in
git) tell it what to request; this step installs cert-manager itself.

```sh
kubectl apply --server-side \
  -f https://github.com/cert-manager/cert-manager/releases/download/v1.21.3/cert-manager.yaml
kubectl -n cert-manager rollout status deploy/cert-manager-webhook
```

**Expect:** a list of `... serverside-applied`, then
`deployment "cert-manager-webhook" successfully rolled out`.

**Check:**

```sh
kubectl -n cert-manager get pods     # cert-manager, cert-manager-cainjector, cert-manager-webhook: Running
```

---

## 7. The app's namespace and Secrets

**Why:** the namespace holds everything the app runs. It is created by hand
(not by Argo CD), so the Argo CD project can forbid all cluster-wide
resources. Its Pod Security level `restricted` makes Kubernetes refuse any
pod that runs as root.

```sh
kubectl apply -f https://raw.githubusercontent.com/asklog/asklog-lms/main/deployment/argocd/namespace.yaml
```

Postgres has three logins, each with its own Secret: `postgres`, the
superuser, for administration only (`asklog-lms-postgres-admin`);
`asklog`, the api's login, which may only read and write rows in the
`asklog` database (`asklog-lms-postgres-app`); and `asklog_migrator`,
which runs the api's migrations as the schema owner
(`asklog-lms-postgres-migrator`; deployment/README.md, "Postgres"). The
passwords are generated **on the server** and go straight into the
Secrets, so they are never shown, typed or committed:

```sh
for login in admin app migrator; do
  kubectl -n asklog-lms create secret generic "asklog-lms-postgres-$login" --save-config \
    --from-literal=password="$(openssl rand -hex 32)"
done
```

Postgres reads all three when it first creates its data (and creates
`asklog` and `asklog_migrator` then); the api reads the `app` one and its
migration step the `migrator` one. Changing a password later is
"Rotating a database password" below, not just editing the Secret.

**Check:**

```sh
kubectl get namespace asklog-lms --show-labels    # pod-security.kubernetes.io/enforce=restricted
kubectl -n asklog-lms get secret                  # asklog-lms-postgres-admin, -app and -migrator, Opaque 1
```

---

## 8. Install Argo CD and log in

**Why:** Argo CD runs inside the cluster and keeps it identical to what git
says. Deploying becomes "merge a PR"; the server needs no GitHub credentials
because it only *reads* the public repo.

```sh
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.4/manifests/install.yaml
kubectl -n argocd rollout status deploy/argocd-server
```

(`--server-side`: Argo CD's resource definitions are too large for a plain
`kubectl apply`.)

**Check:**

```sh
kubectl -n argocd get pods     # all Running: application-controller, applicationset-controller,
                               # dex-server, notifications-controller, redis, repo-server, server
```

### Open the UI (not exposed to the internet)

On the server:

```sh
kubectl -n argocd port-forward svc/argocd-server 8080:443
```

In a second terminal on your laptop:

```sh
ssh -N -L 8080:localhost:8080 <server>
```

Then open https://localhost:8080 (accept the self-signed certificate
warning). User: `admin`.

**Screen warning:** the initial password is a secret. Copy it straight to
your laptop's clipboard without printing it, run on the **laptop**:

```sh
ssh <server> "KUBECONFIG=~/.kube/config kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d" | pbcopy
```

Log in, change the password (User Info -> Update password), then delete the
initial one from the server:

```sh
kubectl -n argocd delete secret argocd-initial-admin-secret
```

**Check:** the UI shows **Applications** with nothing in it yet.

---

## 9. DNS

**Why:** Let's Encrypt checks each host over plain HTTP before it issues a
certificate, so both names must already point at this server.

The `asklog.ai` zone is managed by hand in the Cloudflare dashboard (DNS ->
Records); no Cloudflare API token is used anywhere. Add two `A` records,
**DNS only** (grey cloud, not proxied): the challenge has to reach Traefik
directly, and certificates come from Let's Encrypt, not Cloudflare.

| Name | Type | Value |
|---|---|---|
| `learn.asklog.ai` | A | `<SERVER_IP>` |
| `learn-api.asklog.ai` | A | `<SERVER_IP>` |

**Check** (laptop). It compares the records with the alias' address without
printing either:

```sh
ip=$(ssh -G <server> | awk '/^hostname /{print $2}')
for h in learn.asklog.ai learn-api.asklog.ai; do
  [ "$(dig +short "$h" A)" = "$ip" ] && echo "$h: ok" || echo "$h: does not point at the server"
done
```

If the server's public IP ever changes (for example when a temporary IP is
replaced by a reserved one, step 0), update both records in the dashboard.

---

## 10. Point Argo CD at the repo

**Why:** the AppProject fences the app in: it may read only this repo, write
only into `asklog-lms`, only the kinds the app is made of, and nothing
cluster-wide. The Application says "keep that namespace in sync with the
`deploy` branch", which the Deploy workflow writes with the exact image
digests it built.

Before this step, on GitHub:

- **Actions** -> the **Deploy** run on `main` is green, and the repo has a
  `deploy` branch.
- **Packages** -> `asklog-lms-api` and `asklog-lms-web` are **Public**, so the
  cluster pulls them with no credentials.

```sh
kubectl apply -f https://raw.githubusercontent.com/asklog/asklog-lms/main/deployment/argocd/project.yaml
kubectl apply -f https://raw.githubusercontent.com/asklog/asklog-lms/main/deployment/argocd/asklog-lms.yaml
```

**Expect:** `appproject.argoproj.io/asklog-lms created` and
`application.argoproj.io/asklog-lms created`.

---

## 11. First sync

**Why:** the Application syncs automatically (with `prune` and `selfHeal`:
anything changed by hand on the cluster is put back to what git says).
Watch it happen.

```sh
kubectl -n argocd get application asklog-lms -w
```

**Expect:** within about three minutes `SYNC STATUS Synced` and
`HEALTH STATUS Healthy` (Ctrl-C to stop watching). The UI shows the tree:
two Deployments, the Postgres StatefulSet, Services, Ingresses, the Issuer.

To make it look now instead of on its next poll:

```sh
kubectl -n argocd annotate application asklog-lms argocd.argoproj.io/refresh=hard --overwrite
```

---

## 12. Verify

**Why:** prove each hop works: pods run, the database is up, certificates
are issued, and both sites answer over HTTPS from the internet.

```sh
kubectl -n asklog-lms get pods,pvc,ingress
kubectl -n asklog-lms get certificate
kubectl -n asklog-lms exec asklog-lms-postgres-0 -- pg_isready -h 127.0.0.1 -U postgres
```

**Expect:**

- `asklog-lms-api-...`, `asklog-lms-web-...` and `asklog-lms-postgres-0`
  `1/1 Running`; the PVC `data-asklog-lms-postgres-0` `Bound`.
- Two certificates, `learn-asklog-ai-tls` and `learn-api-asklog-ai-tls`,
  `READY True` (allow a minute or two after the first sync).
- `127.0.0.1:5432 - accepting connections`.

From the laptop:

```sh
curl -sS https://learn.asklog.ai/ | head -c 200; echo     # the web page's HTML
curl -sS https://learn-api.asklog.ai/health; echo         # {"status":"ok"}
curl -sSI http://learn.asklog.ai/ | grep -iE "^(HTTP|location)"   # a permanent redirect to https://
```

From now on, every merge to `main` that touches the apps, their
dependencies or `deployment/` (other than its Markdown) deploys by itself:
Actions builds, the `deploy` branch moves and Argo CD rolls the pods, with no
manual approval. Docs-only merges do not start a deploy.

---

## Sign-in

Learners sign in with GitHub, Google or a link sent by email. The api needs
one Secret, `asklog-lms-auth`, with up to seven keys. Every key is optional:
without `auth-secret` sign-in is off (the api answers 503 under `/auth/`),
and without a provider's keys only that way of signing in is off. The api
logs which ones are off when it starts.

### GitHub OAuth app (off screen)

github.com -> the `asklog` organization -> Settings -> Developer settings ->
OAuth Apps -> New OAuth App:

| Field | Value |
|---|---|
| Application name | asklog learn |
| Homepage URL | `https://learn.asklog.ai` |
| Authorization callback URL | `https://learn-api.asklog.ai/auth/callback/github` |

Generate a client secret. The client ID and secret go into 1Password (below).

### Google OAuth client (off screen)

Google Cloud console -> a project for asklog learn -> Google Auth Platform:

1. **Branding:** app name "asklog learn", support email, home page
   `https://learn.asklog.ai`, authorized domain `asklog.ai`.
2. **Audience:** External, then **Publish app** (in "Testing" only listed
   test users can sign in). The default scopes (`openid`, `email`,
   `profile`) need no Google review.
3. **Clients -> Create client:** Web application, authorized redirect URI
   `https://learn-api.asklog.ai/auth/callback/google`. No JavaScript origins
   are needed: the browser never talks to Google directly.

The client ID and secret go into 1Password (below).

### Email (off screen)

Sign-in emails go through [Resend](https://resend.com) (free tier: 3,000
emails a month, 100 a day). Add the domain `learn.asklog.ai`, put the DNS
records it shows (DKIM `TXT`, the `send` subdomain's `MX` and SPF `TXT`) in
the DNS provider as **DNS only**, and wait until Resend shows it Verified.
Then create an API key with **Sending access** for that domain only; it
goes into 1Password (below). Mail is sent from
`asklog learn <sign-in@learn.asklog.ai>`.

### The values, in 1Password (off screen)

Everything above goes into one 1Password item, **asklog-learn-sign-in** in
the Personal vault, with one field per key of the Secret. The field names
are the keys:

| Field | Value |
|---|---|
| `auth-secret` | a generated password: 64 characters, letters and digits |
| `github-client-id` | the GitHub OAuth app's client ID |
| `github-client-secret` | its client secret |
| `google-client-id` | the Google OAuth client's client ID |
| `google-client-secret` | its client secret |
| `resend-api-key` | the Resend API key (`re_...`) |
| `admin-emails` | the addresses whose accounts are admins, comma-separated |

`auth-secret` signs the session cookies; it is kept in 1Password (not only
in the cluster) so the Secret can be rebuilt without signing everyone out.
`admin-emails` is in the item only to keep the address out of this public
repo: the api applies it at every start and when such an account is first
created, and every other account is a learner.

### The Secret

From a machine with `op` signed in and SSH to the server. `op inject` fills
the template in memory and kubectl reads it on stdin, so the values never
reach a command line, the shell history or a file; if any value is missing
from 1Password, nothing is sent. The same command creates the Secret and,
after a value changes in 1Password, replaces it:

```sh
values=$(op inject <<'TEMPLATE'
auth-secret={{ op://Personal/asklog-learn-sign-in/auth-secret }}
github-client-id={{ op://Personal/asklog-learn-sign-in/github-client-id }}
github-client-secret={{ op://Personal/asklog-learn-sign-in/github-client-secret }}
google-client-id={{ op://Personal/asklog-learn-sign-in/google-client-id }}
google-client-secret={{ op://Personal/asklog-learn-sign-in/google-client-secret }}
resend-api-key={{ op://Personal/asklog-learn-sign-in/resend-api-key }}
admin-emails={{ op://Personal/asklog-learn-sign-in/admin-emails }}
TEMPLATE
) && printf '%s\n' "$values" | ssh <server> 'export KUBECONFIG=~/.kube/config
  kubectl -n asklog-lms create secret generic asklog-lms-auth --from-env-file=/dev/stdin --dry-run=client -o yaml |
    kubectl apply -f - && kubectl -n asklog-lms rollout restart deploy/asklog-lms-api'
unset values
```

Leave out the lines of a way of signing in that is not set up yet.
Changing `auth-secret` signs everyone out.

### Client addresses

Sign-in emails are rate limited per client address, which the api reads
from `X-Real-Ip` as set by Traefik. k3s's default Traefik service uses
`externalTrafficPolicy: Cluster`, which hides the client's address behind
the node's, so every learner would share one limit. Keep the real address:

```sh
cat <<'YAML' | sudo tee /var/lib/rancher/k3s/server/manifests/traefik-config.yaml
apiVersion: helm.cattle.io/v1
kind: HelmChartConfig
metadata:
  name: traefik
  namespace: kube-system
spec:
  valuesContent: |-
    service:
      spec:
        externalTrafficPolicy: Local
YAML
```

**Check:**

```sh
kubectl -n kube-system get svc traefik -o jsonpath='{.spec.externalTrafficPolicy}'; echo   # Local
kubectl -n asklog-lms logs deploy/asklog-lms-api | grep -i "is off"                         # nothing
curl -sS https://learn-api.asklog.ai/auth/get-session; echo                                # null
```

---

## Rotating a database password

Postgres reads the Secrets only when it first creates its data, so a new
password goes into Postgres and the Secret together. For the api's login
(`app`; for the superuser use `admin` and `postgres`, for the migration
login `migrator` and `asklog_migrator`), on the server:

```sh
new=$(openssl rand -hex 32)
kubectl -n asklog-lms exec -i asklog-lms-postgres-0 -- \
  psql -v ON_ERROR_STOP=1 -U postgres -v pw="$new" <<'SQL'
ALTER ROLE asklog PASSWORD :'pw';
SQL
kubectl -n asklog-lms create secret generic asklog-lms-postgres-app \
  --from-literal=password="$new" --dry-run=client -o yaml | kubectl apply -f -
unset new
kubectl -n asklog-lms rollout restart deploy/asklog-lms-api
```

Nothing is printed. The password is generated on the server, passed to
`psql` as a variable and never echoed. Running `psql` as `postgres` inside
the pod uses the local socket, which needs no password.

---

## Adding the migration login

Only for a server whose Postgres first started before `asklog_migrator`
existed: there, `init-app-role.sh` has already run, so the login and its
Secret are created by hand, **before** the release that adds the api's
migration step is deployed (without them the api pod waits in `Init` and
the old one keeps serving).

The Secret is the source of the password: it is created once, and the
database is then made to match it, so running this again (after a failure
halfway, or by mistake) is safe and changes nothing that is already right.
It runs in a subshell that stops at the first failure, and never reaches
the database without a non-empty password (an empty one would clear the
login's password). On the server:

```sh
(
  set -euo pipefail
  kubectl -n asklog-lms get secret asklog-lms-postgres-migrator >/dev/null 2>&1 ||
    kubectl -n asklog-lms create secret generic asklog-lms-postgres-migrator --save-config \
      --from-literal=password="$(openssl rand -hex 32)"
  pw=$(kubectl -n asklog-lms get secret asklog-lms-postgres-migrator -o jsonpath='{.data.password}' | base64 -d)
  [ -n "$pw" ] || { echo "the Secret's password is empty; stopping" >&2; exit 1; }
  kubectl -n asklog-lms exec -i asklog-lms-postgres-0 -- \
    psql -v ON_ERROR_STOP=1 -U postgres -v pw="$pw" <<'SQL'
SELECT 'CREATE ROLE asklog_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT IN ROLE asklog_owner'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'asklog_migrator')
\gexec
ALTER ROLE asklog_migrator PASSWORD :'pw';
GRANT CONNECT ON DATABASE asklog TO asklog_migrator;
SQL
)
```

**Check:**

```sh
kubectl -n asklog-lms get secret asklog-lms-postgres-migrator    # Opaque 1
kubectl -n asklog-lms exec asklog-lms-postgres-0 -- \
  psql -U postgres -tAc "SELECT rolcanlogin, rolinherit FROM pg_roles WHERE rolname = 'asklog_migrator'"   # t|f
```

After the next deploy, the api pod's `migrate` init container logs the
migrations it applied:

```sh
kubectl -n asklog-lms logs deploy/asklog-lms-api -c migrate
```

## Allowing the nightly ingest

The Argo CD project lists every kind the app may create, and is applied by
hand (step 10). The release that adds the YouTube ingest also adds `CronJob`
to it, so re-apply it once, **before** that release syncs (Argo CD does not
sync a kind its project does not permit):

```sh
kubectl apply -f https://raw.githubusercontent.com/asklog/asklog-lms/main/deployment/argocd/project.yaml
```

**Check:** `kubectl -n argocd get appproject asklog-lms -o yaml | grep -A1 'group: batch'`
shows `kind: CronJob`. After the next sync,
`kubectl -n asklog-lms get cronjob asklog-lms-ingest` lists it.

---

## Loading stream content

The content workers write one JSON file per stream (video, sections,
summaries, topics, transcripts) into a folder on the laptop, never into
the repository. `load-content` (`apps/api/scripts/load-content.ts`)
imports them as the api's login, which may write rows only; no schema
change is involved. It runs on the laptop against the cluster's Postgres
through a tunnel, so the files never leave the laptop and Postgres is not
exposed: `kubectl port-forward` reaches the pod directly, past the
`NetworkPolicy`.

On the laptop, from a checkout of `main` that includes the loader:

```sh
git pull && pnpm install --frozen-lockfile
```

In a first terminal on the laptop, forward local port 15432 to Postgres
(leave it running):

```sh
ssh -L 15432:localhost:15432 <server> \
  "KUBECONFIG=~/.kube/config kubectl -n asklog-lms port-forward svc/asklog-lms-postgres 15432:5432"
```

In a second terminal on the laptop, check the files, then load them. It
runs in a subshell that stops at the first failure, so the password and the
connection settings vanish with it, and it never loads without a password:

- **Connection:** the api's login, through the tunnel. `DATABASE_URL` is
  unset first: it would win over the `PG*` variables and send the load to
  another database.
- **Password:** read from the Secret straight into a variable, with shell
  tracing off so it is never printed.
- **Channel:** the channel the files come from, by its YouTube id (`UC...`),
  name and handle. The repository names no channel; take them from the
  channel's page (or the CronJob's `YOUTUBE_CHANNEL_ID`).
- **Folder:** an absolute path (`pnpm --filter` runs in `apps/api`).

```sh
(
  set +x
  set -euo pipefail
  unset DATABASE_URL
  export PGHOST=127.0.0.1 PGPORT=15432 PGDATABASE=asklog PGUSER=asklog
  PGPASSWORD=$(ssh <server> "KUBECONFIG=~/.kube/config kubectl -n asklog-lms get secret asklog-lms-postgres-app -o jsonpath='{.data.password}'" | base64 -d)
  [ -n "$PGPASSWORD" ] || { echo "no password from the Secret; stopping" >&2; exit 1; }
  export PGPASSWORD
  export YOUTUBE_CHANNEL_ID='<UC...>' YOUTUBE_CHANNEL_TITLE='<channel name>' YOUTUBE_CHANNEL_HANDLE='<@handle>'
  content=/absolute/path/to/content
  pnpm --filter @asklog-lms/api load-content "$content" --check   # N file(s), M section(s): valid.
  pnpm --filter @asklog-lms/api load-content "$content"           # prints the counts as JSON
)
```

If any file is invalid, the check names each file and field (never what the
file holds) and nothing is written; fix the files and run it again. If a
load fails partway, the files before the failing one stay loaded; run it
again once the cause is fixed.

Before writing, the load reads the channel's public Live and Videos tabs
and asks oEmbed about each video. A video is published only when the
channel lists it publicly (not members-only) and it embeds; any other one
goes in unpublished, and one already published is withdrawn. A video held
only because embedding was off is published again once it embeds, left
unconfirmed: confirm it in the admin. If the tabs cannot be read, nothing
is loaded.

Then stop the tunnel (Ctrl-C in the first terminal). Loading again is safe:
the same files change nothing, and changed files update only what changed.
What the streamer excluded, rejected or edited in the admin stays that way,
and a video the ingest withdrew stays withdrawn.

**Check**, on the server:

```sh
kubectl -n asklog-lms exec asklog-lms-postgres-0 -- psql -U postgres -d asklog -tAc \
  "SELECT (SELECT count(*) FROM videos WHERE playback_confirmed_by = 'stream-content'),
          (SELECT count(*) FROM sections WHERE proposed_by = 'stream-content' AND status = 'approved'),
          (SELECT count(*) FROM sections WHERE proposed_by = 'stream-content' AND transcript_text IS NOT NULL),
          (SELECT count(*) FROM topics WHERE status = 'approved')"   # videos|sections|transcripts|topics
```

---

## If something is wrong

| Symptom | Likely cause | Look with |
|---|---|---|
| Pod `ImagePullBackOff` | GHCR package still private | `kubectl -n asklog-lms describe pod <pod>` |
| Postgres pod `CreateContainerConfigError` | Secret `asklog-lms-postgres-admin`, `-app` or `-migrator` missing | step 7 |
| Api pod stuck in `Init` | Secret `asklog-lms-postgres-migrator` missing, or a migration failed | "Adding the migration login"; `kubectl -n asklog-lms logs deploy/asklog-lms-api -c migrate` |
| Application `Unknown` / repo error | `deploy` branch does not exist yet | Actions -> Deploy run on `main` |
| Application sync error "not permitted in project" | project not applied, or a new kind missing from it | `deployment/argocd/project.yaml` |
| Pod rejected by Pod Security | a container runs as root | `kubectl -n asklog-lms get events` |
| Certificate stuck `READY False` | DNS not pointing here yet, or port 80 closed | `kubectl -n asklog-lms describe challenge` |
| Browser times out, `curl localhost` works | 80/443 closed in a firewall | step 3 |
| `/auth/...` answers 503 | Secret `asklog-lms-auth` or its `auth-secret` key missing | "Sign-in" |
| A sign-in button answers "not available" | that provider's keys missing from `asklog-lms-auth` | `kubectl -n asklog-lms logs deploy/asklog-lms-api` |
| Pods cannot resolve DNS | `FORWARD` reject still in iptables | `sudo iptables -S FORWARD` |
