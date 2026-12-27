# life-kit

Personal life-tracking webapp. First feature: a workout planner/tracker, built and
editable by both a human (web UI) and AI agents (via MCP).

Monorepo (npm workspaces):
- `apps/backend` — REST API + SQLite (the only thing that writes to the DB)
- `apps/frontend` — React/Vite SPA
- `apps/mcp-server` — MCP server, a thin HTTP client of the backend, for agent access
- `packages/shared` — TypeScript types shared across all three

## Running locally

Prereqs: Node 22+, npm.

```
npm install
```

Each app needs its own `.env` (gitignored — copy from the matching `.env.example`
and fill in real values):

```
cp apps/backend/.env.example apps/backend/.env
cp apps/mcp-server/.env.example apps/mcp-server/.env
```

`apps/backend/.env` needs:
- `ADMIN_PASSWORD_HASH` — generate with `npm run hash-password -w apps/backend -- 'your password'`
- `API_TOKEN` — any random string, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

`apps/mcp-server/.env` needs:
- `BACKEND_API_TOKEN` — same value as `API_TOKEN` above
- `MCP_AUTH_TOKEN` — a separate random string, generated the same way

Then, in separate terminals from the repo root:

```
npm run dev:backend    # API on :3001
npm run dev:frontend   # SPA on :5173, proxies /api to the backend
npm run dev:mcp        # MCP server on :3002 (only needed for agent testing)
```

Open **http://localhost:5173** and log in with the password you hashed above.
The SQLite file is created automatically on first run at
`apps/backend/data/life-kit.sqlite`.

### Useful scripts (from repo root)

```
npm run typecheck   # typecheck every workspace
npm run build        # build every workspace
npm test             # backend API + MCP end-to-end tests (temp DBs, no .env needed)
```

### Tests

Two suites, both using Node's built-in test runner (`node:test`) via `tsx`:

- `apps/backend/test/` — the REST API, driven in-process with Fastify's
  `inject()`. Each test file gets its own fresh temp SQLite database.
- `apps/mcp-server/test/` — end-to-end: starts a real backend and the real MCP
  HTTP server on free ports, then calls every tool through an MCP client, just
  like an agent does. `coverage.test.ts` fails if a backend route has no MCP
  tool (or vice versa) — when you add either, update its `TOOL_ROUTES` map.

Neither needs a `.env` or a running server, and neither touches your real
database. From the repo root:

```
npm run build -w packages/shared   # first time, or after changing shared types
npm test                           # both suites
npm test -w apps/backend           # just the backend suite
npm test -w apps/mcp-server        # just the MCP suite
```

To run one file or filter by test name, from inside the app's directory:

```
cd apps/backend
node --import tsx --test test/plans.test.ts
node --import tsx --test --test-name-pattern="placeholder" "test/**/*.test.ts"
```

CI runs `npm run typecheck` and `npm test` before every deploy; a failure
blocks the deploy (see `.github/workflows/deploy.yml`).

## Running on the GCP instance (production)

The app runs there via Docker Compose: `caddy` (reverse proxy + auto-HTTPS +
serves the built frontend), `backend`, and `mcp-server`. It runs as the
dedicated `deploy` user from `/home/deploy/life-kit` — automation never runs
as a human user.

**Deploy:** push to `main` — the "Deploy to production" workflow runs
automatically on every push to `main` (plus it can be re-run manually from the
Actions tab). The workflow gates on the test job (build shared, `npm run
typecheck`, `npm test`), then pulls `main`, rebuilds the images, and restarts
the stack. Pushing to `main` is a deploy — never push without an explicit go.

**SSH in** (tunnels through IAP — SSH is not open to the public internet):
```
gcloud compute ssh life-kit --zone=us-central1-a --tunnel-through-iap
```

**Manual deploy / maintenance** (as the `deploy` user):
```
sudo -iu deploy
cd ~/life-kit
git fetch origin main
git reset --hard origin/main
docker compose up -d --build
```

**Check status / logs:**
```
sudo -iu deploy
cd ~/life-kit
docker compose ps
docker compose logs -f caddy      # watch for successful cert issuance
docker compose logs -f backend
docker compose logs -f mcp-server
```

**Stop everything:**
```
docker compose down
```
(add `-v` only if you intentionally want to wipe the SQLite volume — don't do
this casually, it deletes all workout data)

### Phone app and offline logging

The web app installs from the browser: Share → Add to Home Screen on iPhone,
or menu → Install app on Android. An installed app keeps its own login and data.

- **The app itself** is saved by a service worker (`apps/frontend/sw.template.js`,
  filled in by `vite.config.ts`). A deploy shows as "A new version is ready".
- **Workouts** save on the device first and then sync in order
  (`apps/frontend/src/offline.ts`). POSTs carry an `Idempotency-Key` so retries
  can't add duplicates (`apps/backend/src/middleware/idempotency.ts`).
- Editing templates still needs a connection.

The service worker only runs in a production build, so to try it locally use
`npm run build -w apps/frontend && npm run preview -w apps/frontend`.

### Backups

`.github/workflows/backup.yml` copies the live database to a Google Cloud
Storage bucket every night at 09:17 UTC. The bucket deletes nightly copies
after 30 days and monthly ones after a year (`infra/backup-lifecycle.json`).
Each copy is checked before it's uploaded, and a failed run shows red in the
Actions tab. Run it by hand from the Actions tab → "Nightly backup".

GitHub pauses scheduled workflows in public repos after 60 days without a
commit. It emails first; re-enable it from the Actions tab.

**One-time setup** (from a machine logged in to `gcloud` as the project owner).
`SA` must match the repo's `GCP_SERVICE_ACCOUNT` variable:
```
BUCKET=life-kit-509418-backups
SA=github-deploy@life-kit-509418.iam.gserviceaccount.com

gcloud storage buckets create gs://$BUCKET --project=life-kit-509418 \
  --location=us-central1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update gs://$BUCKET --lifecycle-file=infra/backup-lifecycle.json
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member=serviceAccount:$SA --role=roles/storage.objectCreator
gcloud storage buckets add-iam-policy-binding gs://$BUCKET \
  --member=serviceAccount:$SA --role=roles/storage.objectViewer
```
Those roles let the workflow add and read copies, but not delete or overwrite
them. Then set the repo variable `BACKUP_BUCKET` to the bucket's name (Settings →
Secrets and variables → Actions → Variables); until then the workflow is skipped.

**Restore** (the app is down for a few seconds). On your own machine:
```
gcloud storage ls "gs://life-kit-509418-backups/**"
gcloud storage cp gs://life-kit-509418-backups/nightly/<file> .
gcloud compute scp <file> life-kit:/tmp/ --zone=us-central1-a --tunnel-through-iap
```
Then SSH in, and as the `deploy` user:
```
cd ~/life-kit
infra/restore.sh /tmp/<file>
```
It asks before replacing anything, refuses a damaged backup, and keeps the
replaced database in the data volume as `life-kit.sqlite.before-restore-<time>`.
Delete the file from `/tmp` afterwards.

Production secrets live in `apps/backend/.env`, `apps/mcp-server/.env`, and the
root `.env` (all gitignored, created by hand on the box — never committed).
One gotcha: any `$` in a value in `apps/backend/.env` or `apps/mcp-server/.env`
(e.g. inside the bcrypt password hash) must be doubled to `$$`, since Docker
Compose's `env_file` loader interpolates `$` otherwise.

Once running, the app is live at `https://life.bawgz.com`.
