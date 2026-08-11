# RoguePlanner

Weekly one-on-one matchmaking for a club that plays on Wednesdays.

Monday morning everyone gets a notification asking whether they are in and what
time they will arrive. Tuesday evening the answers are closed, everyone is paired
up, and each player gets a notification telling them who they are playing
against.

Pairing balances two things: you should meet someone arriving at roughly the same
time as you, and preferably someone you have not played against recently — so the
group keeps mixing instead of settling into fixed rivalries.

## How it works

| When | What happens |
| --- | --- |
| Monday 08:00 | The coming Wednesday opens for sign-up; everyone is invited |
| Monday 18:00, Tuesday 12:00 | Only those who have not answered are nudged |
| Tuesday 20:00 | Sign-up closes, pairs are formed, everyone is told their opponent |

All times are the club's local wall clock (`CLUB_TIMEZONE`), so the schedule holds
through both daylight-saving changes rather than drifting an hour twice a year.

Every job is idempotent. Re-running the Monday job invites only the people it
missed; re-running the Tuesday job never reshuffles pairs people have already been
told about, but does deliver notifications that failed the first time.

## The matching

Pairing is a **minimum-weight perfect matching** over the whole group, not a
greedy sweep. That matters: pairing people off one at a time grabs the best
individual pair first and strands whoever is left with each other.

Each candidate pair costs:

```
cost = timeWeight · (arrival gap / 120 min)
     + historyWeight · saturate(recency-weighted past meetings)
     + hardPenalty if the arrival gap exceeds MATCHING_HARD_MAX_TIME_DIFF
```

- **Recency-weighted history** — a meeting `MATCHING_HISTORY_HALF_LIFE_WEEKS` ago
  counts half as much as one today. Familiarity fades instead of banning a
  rematch forever.
- **Saturating, not capped** — the history term approaches 1 but stays strictly
  monotonic, so "played 8 times" always ranks worse than "played 6 times" while
  no single pair can dominate the objective.
- **A hard penalty, not a hard constraint** — a wide time gap is made very
  expensive rather than forbidden, so an awkward week degrades gracefully instead
  of failing to produce a matching at all.

**Odd numbers.** A virtual node joins the graph, and whoever it pairs with sits
that round out. Because the choice is part of the same optimisation, the person
benched is the one it costs the group least — biased towards players who have not
recently had a bye. Byes rotate fairly without a separate mechanism.

**Solvers.** Up to 20 nodes (19 players plus a bye) an exact dynamic program over
subsets guarantees the optimal pairing in milliseconds. Above that it switches to
a seeded heuristic — randomised greedy seeds refined by exhaustive 2- and 3-pair
local search plus perturbation kicks. Measured against the exact solver over 100
random instances at 12–20 players, the heuristic found the optimum every time.

**Reproducibility.** Tie-breaking is seeded from the play date, so equally good
pairings vary from week to week but a given week's result is deterministic — a
re-run after a crash produces the pairs that were already announced. Every run is
recorded in `matching_run` with its solver, cost and full configuration.

## Tech stack

| Piece | Choice | Why |
| --- | --- | --- |
| App | React + Vite PWA, custom service worker | Web push needs a service worker; no app store to go through |
| API | Fastify + TypeScript | Small, fast, unopinionated |
| Database | PostgreSQL + Prisma 7 | The unique constraints are doing real work here |
| Scheduler | pg-boss | Cron, retries and locking on the database you already have — no Redis |
| Auth | Better Auth (Google + Facebook) | No passwords anywhere; own your user table |
| Push | web-push (VAPID) | Direct to the browsers' push services |

The API and the web app are served from **one origin**. That keeps the session
cookie first-party, avoids CORS entirely, and lets the service worker call the API
with credentials — including when someone answers "no" straight from a
notification.

### Layout

```
apps/api            Fastify server, Prisma schema, scheduled jobs
apps/web            React PWA and service worker
packages/matching   The matching engine — pure TypeScript, no dependencies
packages/shared     Slot grid, timezone helpers, DTOs and validation schemas
```

The matching engine has no knowledge of the database or HTTP, which is what makes
it exhaustively testable.

## Running locally

Requires Node 22+, pnpm 10+ and PostgreSQL 16.

```bash
pnpm install

# Start Postgres (or point DATABASE_URL at your own)
docker compose up -d db

cp apps/api/.env.example apps/api/.env
```

Fill in `apps/api/.env`:

```bash
# A session-signing secret
openssl rand -base64 32

# Push keys
pnpm vapid:generate
```

Then:

```bash
pnpm db:migrate     # create the schema
pnpm dev            # API on :3000, web on :5173
```

Open <http://localhost:5173>. The Vite dev server proxies `/api` through to the
API, so the browser stays on one origin exactly as in production.

### Sign-in setup

Create an OAuth client with each provider you want and set the redirect URI to:

```
<APP_BASE_URL>/api/auth/callback/google
<APP_BASE_URL>/api/auth/callback/facebook
```

Providers are registered only when their credentials are present, so you can
start with Google alone — the login screen shows only what is configured.

**Facebook needs App Review** for `public_profile` and `email` before it works
for anyone but the app's own developers. It is a form to fill in, not code, but
it is worth starting early so it does not block launch.

## Notifications, and what the platforms allow

The Monday notification carries **Ja** / **Nej** quick actions. Tapping **Nej**
records the answer without opening the app. Tapping **Ja** opens the app, because
an arrival time still has to be chosen and a notification cannot offer nine
options.

**iOS only delivers web push to a site the user has added to their home screen**,
and it renders no action buttons. The app detects that situation and shows the
install instructions instead of a permission button that could not work; every
notification is also written to make sense without its buttons. This is the main
cost of the PWA approach over a native app.

Subscriptions are pruned automatically when a push service reports them gone
(404/410), and `GET /api/me` reports whether a live subscription exists — so you
can tell when someone has quietly stopped receiving notifications.

## Tests

```bash
pnpm test
```

- `packages/matching` — the engine, verified against a brute-force reference
  implementation, plus property tests (everyone paired exactly once, no
  self-pairings, no pair over the hard time limit when avoidable) and the
  heuristic benchmarked against the exact solver.
- `packages/shared` — the slot grid and the timezone helpers, including both
  daylight-saving transitions.
- `apps/api` — integration tests against a real Postgres: persistence,
  idempotency of all three jobs, bye fairness, and head-to-head tallies staying
  correct across forced re-runs.

The API tests truncate the database between cases, so point `DATABASE_URL` at a
throwaway database when running them.

## Deployment

Run as a single container with a managed Postgres. Not serverless — the scheduler
needs a process that stays alive.

```bash
pnpm build
SERVE_WEB=true pnpm --filter @rogueplanner/api start
```

Set `APP_BASE_URL` to the public origin, run `db:deploy` to apply migrations, and
put the process behind TLS (`trustProxy` is already on, so forwarded headers are
respected). If you scale to more than one replica, set `DISABLE_SCHEDULER=true` on
the extras — though pg-boss would keep jobs from running twice regardless.

## Admin

Addresses listed in `ADMIN_EMAILS` can:

- `POST /api/admin/run-invite` — send this week's invitation now
- `POST /api/admin/run-matching` — match a game day now; `force: true` replaces an
  existing result and re-derives the tallies

## Possible next steps

Deliberately left out to keep the first version to what was asked for:

- Recording who won, and using it to balance pairs by strength as well as by time
  and familiarity
- A Wednesday-morning reminder of your opponent
- Letting players give a flexibility window ("I can shift ±30 min") to give the
  engine more room
- Grouping three players into a triangle instead of benching one
