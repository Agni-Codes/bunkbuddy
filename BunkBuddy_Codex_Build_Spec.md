# BunkBuddy v2 — Build Spec for Codex

|              |                                                                 |
| ------------ | --------------------------------------------------------------- |
| **Version**  | 2.1                                                             |
| **Date**     | December 5, 2026                                                |
| **Repo**     | `agni-codes/bunkbuddy`                                          |
| **Audience** | Coding agent (Codex) + repo owner                               |
| **Status**   | Master specification; resume from §14.1, with open items in §17 |

---

## 0. How to use this file (read first, agent)

- Read the whole spec before writing code. This file is the source of truth. If code and spec disagree, say so in the PR description.
- Work **one milestone at a time** (§14). One small PR per task. CI must be green before merge.
- **Never guess an unknown.** Anything marked `TODO(owner)` must be implemented behind config with a clearly named placeholder, and listed in the PR.
- **Never commit** secrets, real credentials, real HAR files, or raw portal HTML.
- **Never log** passwords, tokens, cookies, or request bodies from the sync endpoint.
- **Never attempt to solve or bypass a captcha or OTP.**
- All business formulas live in `packages/core` (pure TypeScript, fully tested). UI code contains no formulas.
- Prefer boring, well-known libraries. If you want a different one, write a short ADR in `docs/adr/`.
- **Definition of done** for every PR: lint, typecheck, and tests pass; acceptance criteria met; changelog updated; the PR description says how to roll it back.

This root file, `BunkBuddy_Codex_Build_Spec.md`, is the canonical master specification. Record substantive specification changes in reviewed PRs with their version/date history. The December 5, 2026 audit corrections preserve v2.1's architecture and design direction while recording existing work, editable academic defaults, and acceptance gaps.

**Historical bootstrap prompt — M0 is already complete.** Retained for reference. Future work must resume from the current milestone and PR status in §14.1.

> Read `BunkBuddy_Codex_Build_Spec.md` fully. Do Milestone M0 only. Create branch `chore/m0-bootstrap`, set up the monorepo, CI, and rollback tooling exactly as specified, open a PR, then stop and summarise what you did and any `TODO(owner)` items you hit. Do not start M1.

---

## 1. Product summary

BunkBuddy v2 is a fast, installable student dashboard that pulls a student's real data from the university portal and turns it into decisions:

- **Attendance**, subject-wise and overall, with safe-leave and recovery numbers.
- **Semester marks** broken down by the university's marks distribution (internals, external, practicals, etc.).
- **SGPA and CGPA**, calculated from credits and the grade scale.
- **Target SGPA planner**: "I want 8.5 this semester, what do I need in each subject?"
- **Prediction and priorities**: which subject needs improvement first, and why.
- **Any device**: phone, tablet, laptop. Works offline for reading, syncs when online.
- **Warm, soft design** (cream paper, pink accent, rounded cards, inspired by jellykit.site's design language) with an optional light anime layer and sleek, light animations.

## 2. Decisions made and assumptions

| Topic            | Decision                                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audience         | Whole college, **phased rollout**. Owner-only first (see §3.2).                                                                                                                                                      |
| Portal data      | **Server-side login** through a separate gateway service.                                                                                                                                                            |
| Portal password  | **Never stored** by default. Entered per sync, used in memory, discarded.                                                                                                                                            |
| Captcha / OTP    | Unknown. Discovery spike in M7 decides. No bypass attempts, ever.                                                                                                                                                    |
| Platform         | PWA (installable, offline read, works on mobile and desktop).                                                                                                                                                        |
| Storage and sync | Supabase (Postgres + Auth + Row Level Security) + local cache in IndexedDB.                                                                                                                                          |
| Cost             | Free tiers first. Everything containerised so hosting can move.                                                                                                                                                      |
| Theme            | Light default: warm cream + pink, inspired by the design language of jellykit.site (original assets and tokens only). Optional light anime layer (original mascot, petals, sound-effect words). Dark mode available. |
| Portal name      | `TODO(owner)`: confirm what "TCS" refers to (TCS iON or your college's portal). Adapter id: `tcs`.                                                                                                                   |

## 3. Risks and guardrails (mandatory)

### 3.1 Credentials

- The portal password is entered by the user for each sync. A browser password manager can autofill it. It lives in memory for one request, is never written to disk or the database, and never reaches logs, analytics, or error trackers.
- JavaScript strings cannot be reliably zeroed. Mitigate with a short variable scope, no heap dumps, no APM or middleware that captures request bodies, and no debug logging in production.
- Do not persist portal sessions or cookies either.
- "Remember me" and background auto-sync are **out of scope** until after a security review. If ever built: opt-in, envelope encryption with a managed key, revocable, auto-expiring.
- The portal base URL comes from **server config only**, never from client input (prevents SSRF).
- The BunkBuddy account (Supabase Auth) is separate from the portal login. Never reuse one for the other.

### 3.2 Permission and law

- Before anyone other than the owner uses portal sync, the owner should get the university's written permission. Automated login may breach portal terms and can get accounts locked.
- Until then, gate portal sync with `PORTAL_SYNC_ALLOWLIST` (a list of user ids; owner only). Everyone else uses manual entry and CSV import.
- Once other students' data is stored it is personal data. Ship a privacy policy, a consent screen before the first sync, account and data deletion, and collect the minimum. The owner should check obligations under applicable law (for example India's DPDP Act, 2023) with qualified advice. This spec is not legal advice.

### 3.3 Reliability and politeness

- Scrapers break when the portal changes. Use versioned adapters, sanitized fixtures, and contract tests in CI. Live checks are manual only (no stored credentials means no scheduled live canary).
- On a parse failure, **do not overwrite the last good data**. Show "last synced <time>" and a failed status, and offer manual import.
- Limits: at most 1 sync per user per 5 minutes, a global concurrency cap (default 5), exponential backoff on 5xx, **stop immediately on invalid credentials** (avoids account lockout), and never auto-retry a login.

### 3.4 Kill switch

- `PORTAL_SYNC_ENABLED` can be flipped off without a deploy (remote config or env on the gateway). The app keeps working on cached and manual data.

## 4. Tech stack (defaults)

| Layer            | Choice                                                                                | Why                                         |
| ---------------- | ------------------------------------------------------------------------------------- | ------------------------------------------- |
| Language         | TypeScript (`strict`) everywhere                                                      | One language, safer refactors               |
| Monorepo         | pnpm workspaces                                                                       | Simple, fast                                |
| Web app          | Vite + React + React Router                                                           | SPA behind login, no SSR needed             |
| Styling          | Tailwind CSS + CSS variables (design tokens)                                          | Fast theming                                |
| Animation        | `motion` (Framer Motion) + CSS + Web Animations API                                   | Springs and gestures without heavy cost     |
| Data fetching    | TanStack Query                                                                        | Caching, retries, offline-friendly          |
| Local store      | Dexie (IndexedDB)                                                                     | Offline reads, queued edits                 |
| PWA              | `vite-plugin-pwa`                                                                     | Installable, service worker, offline shell  |
| Backend          | Supabase (Postgres, Auth, RLS)                                                        | Free tier, cross-device storage             |
| Portal gateway   | Node + Fastify, Docker                                                                | Isolated service that talks to the portal   |
| Scraping         | `undici`/`fetch` + `cheerio` first; Playwright only if discovery proves it's required | HTTP-only is faster, cheaper, more reliable |
| Validation       | Zod                                                                                   | Same schemas in client, gateway, tests      |
| Tests            | Vitest, Playwright (e2e), MSW (mocks)                                                 | Standard                                    |
| Frontend hosting | Vercel or Cloudflare Pages                                                            | Per-PR preview deploys and instant rollback |
| Gateway hosting  | Any container host with a free or cheap tier                                          | Keep it portable                            |
| CI               | GitHub Actions                                                                        | See §12                                     |

## 5. Architecture and repo layout

```
 [PWA: React]  <-->  [Dexie cache]
      |  Supabase JWT
      v
 [Supabase: Postgres + Auth + RLS]  <---- writes normalized data (service role)
                                              ^
                                              |
 [PWA] --POST /v1/sync (JWT + portal creds)--> [portal-gateway] --HTTPS--> [University portal]
```

**Sync flow:** the client posts the portal username and password over TLS with its Supabase JWT. The gateway verifies the JWT, checks the allowlist and rate limits, runs the adapter (login, fetch, parse), validates the result with Zod, writes it in one transaction under the **verified** user id (never an id from the request body), returns a summary, and discards the password.

```
bunkbuddy/
  AGENTS.md                  (copy of §0)
  apps/
    web/                     (React PWA)
    portal-gateway/          (Fastify service)
  packages/
    core/                    (calculation engine, pure TS)
    adapters/                (portal adapters, fixtures, parsers)
    shared/                  (Zod schemas, types)
  supabase/
    migrations/
    seed.sql
  docs/
    adr/
    runbook.md
  .github/workflows/
  .env.example
```

---

## 6. Features and acceptance criteria

### 6.1 Auth and profile

- Sign in with Supabase Auth (email magic link or Google). No portal credentials involved.
- Profile holds display name and `institution_id` (selects the institution config, §17).
- **Done when:** a new user can sign up, sign in on a second device, and see the same data.

### 6.2 Portal sync

- "Sync now" button with states: idle, asking for password, syncing, success, failed (with a readable reason).
- Shows "Last synced <relative time>" and the adapter version used.
- Error codes map to friendly messages (see §8).
- Visible only if the user is on the allowlist; otherwise shows manual import.
- **Done when:** against sanitized fixtures, a sync populates attendance, marks, and results, and a deliberately broken fixture leaves existing data untouched.

### 6.3 Attendance

- Subject-wise attended, held, and percentage. Overall percentage.
- Configurable requirement (overall and optionally per subject).
- Per subject: **safe leaves** and **classes needed to recover** (formulas in §10).
- Status chip uses icon + label + colour (never colour alone): Safe, Borderline, At risk.
- **Done when:** values match the test vectors in §10.

### 6.4 Marks and distribution tracker

- Each subject has configurable assessment components (internal tests, assignments, practicals, external, etc.) with `max_marks` and `weight_percent`.
- Per-subject view: a stacked bar showing **earned**, **lost**, **still available**, and **needed** for the next grade.
- Components not yet published show as "pending", not zero.
- **Done when:** changing the component config updates every calculation without code changes.

### 6.5 SGPA and CGPA

- Grade from total marks via the institution's grade scale (config, not hard-coded).
- `SGPA = Σ(credits × grade_points) / Σ(credits)`.
- CGPA mode is configurable: `credit_weighted` (default) or `mean_of_sgpa`. The owner supplied cumulative credit weighting as the provisional initial university rule (§17.1). `TODO(owner)`: verify the official regulations, rounding, repeats and backlogs.
- Semester history with a trend chart.

### 6.6 Target SGPA planner

- Input: target SGPA for the current semester.
- Output per subject: the **minimum end-sem marks** needed, the resulting grade, and an overall verdict: achievable, tough, or impossible (with the max achievable SGPA).
- Algorithm (implement in `packages/core`):
  1. For each subject and each grade `g`, compute `minEndSem(s, g)`: the smallest external marks so the total reaches `g.min`, respecting pass rules (e.g. minimum external marks). If that exceeds the external maximum, `g` is infeasible for `s`.
  2. `effort(s, g) = minEndSem(s, g) / externalMax(s)` (0 if already secured).
  3. Choose one grade per subject to **minimise total effort** subject to `Σ(credits × points) ≥ target × Σ(credits)`. Solve with dynamic programming over integer "credit-points" (scale credits by 2 if half-credits exist). Subjects are at most about 10, so this is fast.
  4. If no combination meets the target, return the maximum achievable SGPA and the assignment that reaches it.
- Supports **absolute grading** only in v1. If the university uses relative grading, show a clear "approximate" label. `TODO(owner)`: confirm grading mode.
- The existing M1 planner requires finalized non-external contributions and one external marks allocation per subject. Its configurable `toughEffortFraction` compares mean effort across pending external exams. The example value of 0.8 remains provisional. Preserve these documented limits when wiring the UI, and integrate special-course policies in M5. `TODO(owner)`: confirm the tough threshold.

### 6.7 Prediction and "needs improvement"

- Transparent rules, not machine learning, and always shown as an estimate with a range.
- Expected end-sem % = the student's average % on completed components. Range = expected ± `predictionSpread` (config, default 10 percentage points).
- Predicted grade and predicted SGPA (min, expected, max).
- **Improvement priority** per subject: `priority = gain / effort`, where
  - `gain = (credits / Σcredits) × (points(next attainable grade) − points(predicted grade))`
  - `effort = extra marks needed to reach that next grade`
  - subjects below the attendance requirement get a risk boost, because detention or exam ineligibility outweighs a grade.
- Show the top 3 with a one-line plain-language reason each, e.g. "Physics: 6 more marks lifts you from B to B+, worth +0.12 SGPA."
- `TODO(owner)`: confirm the attendance-risk boost and handling of zero additional effort before implementing priority ranking.

### 6.8 Dashboard

- Overall attendance ring, SGPA/CGPA, target progress, "at risk" subjects, and the top 3 improvement actions. The most important number on screen stays plain, large, and high contrast.

### 6.9 Settings

- Attendance requirements, grade scale and components editor (admin-level, from institution config), theme (light, dark), animation level (full, reduced, off), anime layer (light, full, off), export data (JSON/CSV), **delete account and all data**.
- Institution templates and personal overrides are separate layers. Authorized administrators maintain shared institution templates. A user's personal overrides take precedence for that user's estimates and never change another user's configuration. Preserve the source and verification status of each layer.
- PR #12 introduces a validated JSON editor for personal overrides. Structured forms and shared institution administration remain later work. The saved schema must be extended and versioned to cover attendance requirements, prediction spread, grading mode and additional pass rules before those features consume settings. Saved rules must feed the academic screens and calculations as those screens are implemented.

### 6.10 Offline, manual entry, and import

- Reads work offline from Dexie. Manual edits queue and sync when online.
- Conflict policy: portal-sourced fields are authoritative; manual values carry `source = 'manual'` and are never silently overwritten by a sync (show a "keep mine / use portal" prompt).
- CSV and paste import for attendance and marks as the fallback when portal sync is unavailable.

---

## 7. Data model (Postgres, via `supabase/migrations`)

```sql
create table profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text,
  institution_id text not null default 'default',
  created_at timestamptz not null default now()
);

create table semesters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  number int not null,
  label text,
  start_date date,
  end_date date,
  unique (user_id, number)
);

create table subjects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null references semesters on delete cascade,
  code text,
  name text not null,
  credits numeric(3,1) not null check (credits >= 0),
  source text not null default 'manual' check (source in ('portal','manual')),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table attendance (
  subject_id uuid primary key references subjects on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  attended int not null check (attended >= 0),
  held int not null,
  remaining_planned int,
  as_of timestamptz not null default now(),
  source text not null default 'manual' check (source in ('portal','manual')),
  check (held >= attended)
);

create table assessment_components (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  subject_id uuid not null references subjects on delete cascade,
  name text not null,
  kind text not null check (kind in ('internal','external','practical','other')),
  max_marks numeric not null check (max_marks > 0),
  weight_percent numeric not null check (weight_percent >= 0),
  sort int not null default 0
);

create table assessment_scores (
  component_id uuid primary key references assessment_components on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  score numeric,                 -- null = not yet published
  source text not null default 'manual' check (source in ('portal','manual')),
  updated_at timestamptz not null default now()
);

create table grade_results (
  subject_id uuid primary key references subjects on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  grade text not null,
  grade_points numeric not null,
  credits numeric(3,1) not null
);

create table targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  semester_id uuid not null references semesters on delete cascade,
  target_sgpa numeric(4,2) not null check (target_sgpa between 0 and 10),
  created_at timestamptz not null default now()
);

create table sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  adapter_id text not null,
  adapter_version text not null,
  status text not null check (status in ('success','failed')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- Normalized data only (never raw HTML, never credentials). Keep the last 10 per user.
-- This enables DATA rollback: restore a previous snapshot if a bad sync slips through.
create table sync_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  sync_run_id uuid not null references sync_runs on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
```

**Row Level Security on every table.** Users can read and write only their own rows. `sync_runs` and `sync_snapshots` are **select-only** for users; only the gateway (service role) writes them.

```sql
do $$ declare t text; begin
  foreach t in array array['semesters','subjects','attendance','assessment_components',
                           'assessment_scores','grade_results','targets'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "own rows" on %I for all
                    using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
  foreach t in array array['sync_runs','sync_snapshots'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "read own" on %I for select using (user_id = auth.uid())', t);
  end loop;
end $$;
alter table profiles enable row level security;
create policy "own profile" on profiles for all using (id = auth.uid()) with check (id = auth.uid());
```

**Migration rules:** forward-only files, each with a documented rollback script. Use expand-then-contract (add column, backfill, switch code, drop later) so code from version N-1 still works on the new schema. Back up before any destructive migration.

The SQL above remains the illustrative baseline. PR #12 adds `academic_settings` for personal configuration JSON, a revision counter and update timestamp, with user-owned RLS and revision-filtered saves. It also strengthens relationships with composite ownership foreign keys and creates profiles through an Auth trigger. Preserve these additions. The migration files are the executable schema; document any further differences here. Its isolation tests use PGlite with simulated Supabase Auth identities. Hosted migration, email delivery and cross-device sign-in still require development-project acceptance checks.

---

## 8. Portal adapter spec

```ts
export interface PortalAdapter {
  id: string; // e.g. 'tcs'
  version: string; // bump on every parser change
  login(creds: { username: string; password: string }): Promise<PortalSession>;
  fetchAttendance(s: PortalSession): Promise<RawAttendance>;
  fetchMarks(s: PortalSession): Promise<RawMarks>;
  fetchResults(s: PortalSession): Promise<RawResults>;
  logout(s: PortalSession): Promise<void>;
}
```

- Each adapter has a **normalizer** that converts raw output into the canonical Zod schemas in `packages/shared`. If validation fails, throw `PARSE_CHANGED` and write nothing.
- Error taxonomy: `INVALID_CREDENTIALS`, `CAPTCHA_REQUIRED`, `OTP_REQUIRED`, `PORTAL_DOWN`, `PARSE_CHANGED`, `RATE_LIMITED`, `LOCKOUT_RISK`, `NOT_ALLOWED`, `UNKNOWN`. Each maps to a friendly client message.
- `CAPTCHA_REQUIRED` or `OTP_REQUIRED`: stop and show the manual import path. Do not try to solve them.
- Always call `logout` in a `finally` block.

**Discovery spike (owner + agent, runs in parallel with M0 to M2):**

1. The owner logs in normally and captures what the portal shows: DevTools, Network tab, save a HAR, plus "Save page as" for the attendance, marks, and results pages.
2. The owner **redacts** cookies, tokens, passwords, names, roll numbers, and any personal data, and puts the result in `packages/adapters/tcs/fixtures/`. Raw captures go in `fixtures/raw/` which is git-ignored and must never be committed.
3. The agent builds the parsers against the sanitized fixtures only, and documents the login flow (form fields, CSRF tokens, redirects, whether a captcha or OTP appears) in `docs/adr/portal-discovery.md`.
4. If the portal needs JavaScript rendering, the agent proposes Playwright via an ADR before adopting it.

---

## 9. API surface (portal-gateway)

| Method | Path       | Notes                                                                                                                                                                                                                                           |
| ------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/v1/sync` | Body: `{ adapterId, username, password }`. Header: `Authorization: Bearer <Supabase JWT>`. Returns `{ syncRunId, summary }` or `{ errorCode }`. In-request only (timeout about 45 s). No job queue, because a queue would persist the password. |
| `GET`  | `/healthz` | Liveness. No secrets.                                                                                                                                                                                                                           |

- Verify the JWT on every request. Take `user_id` from the verified token only.
- CORS allowlist limited to the app's origins. POST only. No cookies, so no CSRF surface.
- Rate limit per user and globally (§3.3). Check the allowlist and kill switch before doing any work.
- Logging: structured logs with request id, user id, adapter id, status, duration, error code. **Request bodies and headers are never logged.** Configure the error tracker (if any) to strip bodies and headers.
- Retention: keep the last 10 `sync_snapshots` per user; delete the rest.

---

## 10. Calculation engine (`packages/core`)

Pure functions, no I/O, no framework imports. Target 100% line coverage.

Let `A` = attended, `H` = held, `R` = required fraction (75% → 0.75), `T` = remaining scheduled classes.

```
percentage      = H == 0 ? null : A / H
safeLeaves      = H == 0 ? null : max(0, floor((A - R*H) / R))
classesToAttend = R >= 1 ? (A >= H ? 0 : null)   // null = impossible at 100% once a class is missed
                         : max(0, ceil((R*H - A) / (1 - R)))
semesterBudget  = floor(A + T - R*(H + T))        // max further misses if you attend the rest; negative = already unrecoverable by this rule
sgpa            = Σ(credits_i * points_i) / Σ(credits_i)
cgpa(credit_weighted) = Σ over all semesters (credits*points) / Σ(credits)
cgpa(mean_of_sgpa)    = mean(SGPA of each semester)
```

`safeLeaves` assumes every future missed class still counts as held. Once timetable data exists, show `semesterBudget` as the headline number and `safeLeaves` as the "right now" number.

**Test vectors (must pass):**

| Case             | Input                            | Expected                             |
| ---------------- | -------------------------------- | ------------------------------------ |
| Exactly at limit | A=30, H=40, R=0.75               | safeLeaves = 0                       |
| Surplus          | A=36, H=40, R=0.75               | safeLeaves = 8 (36/48 = 75%)         |
| Recovery         | A=27, H=40, R=0.75               | classesToAttend = 12 (39/52 = 75%)   |
| Semester budget  | A=36, H=40, T=20, R=0.75         | semesterBudget = 11 (45/60 = 75%)    |
| No classes yet   | A=0, H=0                         | percentage = null, safeLeaves = null |
| 100% requirement | A=39, H=40, R=1                  | classesToAttend = null               |
| SGPA             | credits [4,3,3], points [9,8,10] | sgpa = 9.0                           |

Also test: floats and rounding (`rounding` config: `none | up | nearest`), grade boundaries (exact `min` values), pending components (excluded from "earned", counted in "available"), the planner on feasible, tight, and impossible targets, and the DP against a brute-force solver on random small inputs.

---

## 11. Design system: warm, soft, playful (Jellykit-inspired) with an optional anime layer

> **Design change (spec v2.1):** this replaces the earlier dark, thick-border, manga-panel direction. The new base is a warm, light, rounded look inspired by the design language of jellykit.site. The anime flavour is kept as an optional layer, and dark mode stays available.

**What "inspired by" means here.** Take the _design language_: warm cream paper, a soft pink accent, big rounded shapes, a calm utility-first layout, numbered sections, a small illustrated preview inside each card, and a command palette. Do **not** copy that site's code, CSS, logo, copy, or sponsor artwork. Every token, asset, and word in BunkBuddy is original. The reference was studied from its page text and meta tags, not its stylesheet, so the fonts, radii, shadows, and motion below are our own choices.

**Two layers**

1. **Base look** (always on): sections 11.1 to 11.4, 11.6, and 11.7.
2. **Anime layer** (setting: Light / Full / Off, default **Light**): original mascot, sakura petals, sound-effect-style status words, and decorative kanji (11.5). Off leaves a clean, minimal app.

### 11.1 Tokens

| Token         | Light (default)      | Dark ("matcha night")   | Use                                     |
| ------------- | -------------------- | ----------------------- | --------------------------------------- |
| `--paper`     | `#f4f0e8`            | `#121b12`               | Page background                         |
| `--card`      | `#fbf8f1`            | `#1a2818`               | Cards                                   |
| `--card-2`    | `#fffdf8`            | `#223420`               | Raised, hovered, inputs                 |
| `--ink`       | `#211c18`            | `#f6efe0`               | Text                                    |
| `--muted`     | `#6e665c`            | `#b7b09f`               | Secondary text                          |
| `--line`      | `rgba(33,28,24,.12)` | `rgba(246,239,224,.14)` | Borders, dividers                       |
| `--pink`      | `#ff86bb`            | `#ff86bb`               | Primary accent (fills, rings, focus)    |
| `--mint`      | `#7fd8a6`            | `#7fd8a6`               | Safe                                    |
| `--butter`    | `#ffd166`            | `#ffd166`               | Borderline                              |
| `--coral`     | `#ff6f61`            | `#ff6f61`               | At risk                                 |
| `--lavender`  | `#b9a4ff`            | `#b9a4ff`               | Charts, secondary                       |
| `--sky`       | `#8ecbff`            | `#8ecbff`               | Charts, info                            |
| `--on-accent` | `#211c18`            | `#211c18`               | Text on any accent fill, in both themes |

Rules:

- Accent colours are **fills** (chips, rings, buttons, bars). Text on them uses `--on-accent`.
- Never use pink, butter, or mint as _text_ on the cream background; they fail contrast.
- Status is always fill + icon + label, never colour alone.
- Verify WCAG AA for every text and background pair with tooling, especially `--muted`.

### 11.2 Type

- Display: **Outfit** (600 to 700). An alternative is Bricolage Grotesque. Body: **Figtree** (400 to 600).
- Numbers use the display face with `font-variant-numeric: tabular-nums`. The hero figure is 48 to 72px, weight 700.
- Anime layer only: **Zen Maru Gothic** (rounded) for Japanese text, subset to the few characters used.
- All are on Google Fonts. Self-host via Fontsource, subset to used glyphs, `font-display: swap`, real fallback stacks.

### 11.3 Shape and surfaces

- Radius: cards 24px, inner tiles 16px, buttons and chips fully round (pill).
- Light mode: 1px `--line` border plus a soft two-layer shadow, for example `0 1px 0 rgba(0,0,0,.04), 0 12px 28px -12px rgba(33,28,24,.18)`. Dark mode: border only, no shadow.
- No hard offset shadows and no thick ink borders (that was the dropped manga-panel direction).
- Generous whitespace. One focal number per card.

### 11.4 Layout patterns (reference pattern → BunkBuddy version)

| Pattern                                                             | BunkBuddy version                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Left sidebar, bottom nav on mobile                                  | Sidebar: Home, Attendance, Marks, Planner, Settings, with a badge for at-risk subjects. Mobile: 5-item bottom bar (Home, Attendance, Marks, Planner, Me).                                                                                                                                                           |
| Top bar with search (`Ctrl/⌘ + K`) and a status pill                | Command palette: jump to a subject; actions "Can I bunk today?", "Mark today present", "Sync now", "Set target SGPA", "Export backup". Status pill: `Synced 4 min ago`, `Offline`, `Local only`, `Sync failed`.                                                                                                     |
| Hero with one big promise                                           | Greeting plus **today's answer** in one line (for example, "You can skip 3 more classes this week") and one primary action.                                                                                                                                                                                         |
| Universal drop zone                                                 | **Quick import** zone: drop or paste a CSV or JSON backup. Parsed in the browser, with a preview before saving.                                                                                                                                                                                                     |
| Three-number stat strip                                             | Attendance, Safe leaves, SGPA (current → target).                                                                                                                                                                                                                                                                   |
| Quick-action chips                                                  | Mark all present, Bunk check, Sync now, Set target, Export.                                                                                                                                                                                                                                                         |
| Numbered "most used" list (01, 02, …)                               | **Focus list**: subjects numbered by improvement priority (§6.7), each with a one-line reason.                                                                                                                                                                                                                      |
| Numbered sections with a featured card and a compact "also in" list | Dashboard sections `01 Attendance`, `02 Marks`, `03 Planner`, `04 History`, each with 1 to 2 featured cards plus compact rows.                                                                                                                                                                                      |
| Small illustrated preview inside each card                          | Live mini-visuals: attendance ring, stacked marks bar, delta chip such as `73% → 76%`.                                                                                                                                                                                                                              |
| "Processed locally" trust panel                                     | **Your data** panel with four short points. The copy must be accurate for v2: the portal password is never stored; reads work offline; no ads or trackers; delete everything any time. Do **not** claim nothing leaves the device (data syncs to our database, and the password reaches the gateway during a sync). |
| Keyboard shortcut hints                                             | Desktop only.                                                                                                                                                                                                                                                                                                       |
| Sponsor slots                                                       | Not used. No ads.                                                                                                                                                                                                                                                                                                   |

### 11.5 Anime layer (optional; Light / Full / Off)

- **Mascot:** one **original** component with 5 states mapped to status: `calm` (safe), `smug` (well above target), `nervous` (borderline), `panic` (at risk), `cheer` (milestone). Inline SVG, each under about 6 KB. The agent ships simple placeholders. `TODO(owner)`: final art and name. Never use an existing character, likeness, or artwork.
- **Sakura petals:** ambient background (counts in 11.6).
- **Sound-effect-style status words** in the display font on chips and celebrations, for example "SAFE!", "HMM…", "NOPE!".
- **Decorative kanji**, always paired with a visible English label and marked `lang="ja"`: 出席 (attendance), 成績 (results), 目標 (target), 安全 (safe), 危険 (danger). `TODO(owner)`: have a Japanese speaker review the copy.
- Light = mascot and status words only, with few petals. Full = everything. Off = none of it.

### 11.6 Motion

All motion uses `transform` and `opacity` only, targets 60 fps, and never blocks input. Interaction animations last 150 to 400ms.

`TODO(owner)`: resolve the conflict between the transform/opacity-only rule and the colour cross-fade, shadow changes and SVG ring drawing listed below. Approve explicit exceptions or equivalent effects before their M3 implementation. The effect descriptions remain preserved pending that decision.

| Effect             | Spec                                                                                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Press ("squish")   | Scale to about 0.96 with a slight squash (X 1.03, Y 0.95), then spring back. Buttons, chips, cards.                                                                                                                           |
| Tap ripple         | Soft `--pink` radial ripple from the pointer, about 400ms.                                                                                                                                                                    |
| Card hover         | Lift 2px with a slightly deeper shadow (desktop only).                                                                                                                                                                        |
| Numbers            | Count-up (about 600ms) on first render. Rings draw in (about 800ms).                                                                                                                                                          |
| Lists              | 30ms stagger, max 10 items.                                                                                                                                                                                                   |
| Command palette    | Spring scale and fade open (about 200ms). Fully keyboard-navigable.                                                                                                                                                           |
| Theme switch       | 200ms colour cross-fade.                                                                                                                                                                                                      |
| Page transitions   | View Transitions API where supported, otherwise a 200ms fade/slide.                                                                                                                                                           |
| Celebration        | Burst in accent colours (at most 40 particles, about 1.2s) when attendance returns above the threshold or a target becomes achievable. With the anime layer on, use petals instead.                                           |
| Ambient background | Base: flat paper with faint grain (tiny SVG). Anime layer: petals on one `<canvas>`, at most 12 (Light) or 24 (Full), DPR capped at 2, paused when the tab is hidden, reduced to 8 when `navigator.hardwareConcurrency <= 4`. |
| Sound              | None by default. Optional toggle, off.                                                                                                                                                                                        |

Animation level setting: **Full / Reduced / Off**. `prefers-reduced-motion: reduce` forces Reduced: ambient effects off, motion replaced by simple fades.

### 11.7 Accessibility

- WCAG 2.2 AA. Focus ring: 2px `--ink` outline with a 2px `--pink` offset ring, visible on every interactive element.
- Full keyboard navigation, including the command palette. Touch targets at least 44px.
- Charts have text alternatives. Respect OS text-size settings. Status is never conveyed by colour alone.

---

## 12. Git workflow, rollback, and CI

### 12.1 Branching and commits

- `main` is always deployable and **protected**. All work happens on branches: `feat/…`, `fix/…`, `chore/…`, merged by PR with **squash merge** (one clean commit per change, easy to revert).
- Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`). Small PRs, one concern each.
- Husky + lint-staged run lint and format before each commit.

**Branch protection on `main` (GitHub: Settings → Branches):** require a pull request, require the `ci` checks to pass, require linear history, block force pushes and deletions, require conversation resolution. Turn on secret scanning and push protection.

### 12.2 Releases

- SemVer tags per milestone (`v0.1.0` at M0 … `v1.0.0` at M8) with GitHub Releases and a `CHANGELOG.md` (use `release-please` or Changesets to automate).
- Every release is a known-good restore point.

### 12.3 Rollback ladder (use the first rung that fixes it)

| Problem                                   | Action                                                                                                                       | Speed   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------- |
| Bad deploy (web or gateway)               | In the host dashboard, promote or redeploy the **previous deployment**. No git needed. Fix forward in git afterwards.        | Seconds |
| Bad commit on `main`                      | `git revert <sha>` (for a squash-merged PR this is a single commit). Push on a branch, PR, CI, deploy. Never rewrite `main`. | Minutes |
| Need to return to a known-good release    | Redeploy tag `vX.Y.Z` from the host, then open a revert PR so `main` matches.                                                | Minutes |
| Bad migration                             | Run the documented rollback script, or restore from backup. Never edit an applied migration; add a new corrective one.       | Minutes |
| Bad sync wrote wrong data                 | `scripts/restore-snapshot.ts <user_id> <snapshot_id>` (owner-only, service role) restores the last good normalized snapshot. | Minutes |
| Portal sync misbehaving or portal changed | Set `PORTAL_SYNC_ENABLED=false`. App keeps working on cached and manual data.                                                | Seconds |

Rules: never `git push --force` to `main`; use `git reset --hard` only on local throwaway branches. Database migrations use expand-then-contract so the previous app version still works on the new schema, which is what makes a code rollback safe.

**Drill:** at M0, the owner practises one rollback (revert a trivial change, redeploy previous) and records the exact steps in `docs/runbook.md`.

### 12.4 CI (GitHub Actions)

Example `.github/workflows/ci.yml` (use the current major versions of each action; Dependabot will keep them updated):

```yaml
name: ci
on:
  pull_request:
  push:
    branches: [main]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: lts/*, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm lint
      - run: pnpm typecheck
      - run: pnpm test --coverage
      - run: pnpm build

  e2e:
    runs-on: ubuntu-latest
    needs: verify
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: lts/*, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec playwright install --with-deps chromium
      - run: pnpm test:e2e

  secrets-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: gitleaks/gitleaks-action@v2
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
```

Also add Lighthouse CI with the budgets in §13, `pnpm audit` on a schedule, and Dependabot (weekly). `.gitignore` must include `.env*` (except `.env.example`), `*.har`, and `fixtures/raw/`.

---

## 13. Non-functional requirements and quality bars

- **Performance:** initial JS at most 180 KB gzip (lazy-load charts, planner, ambient effects). LCP under 2.0 s on a mid-range Android phone over 4G. Input latency under 100 ms. CLS under 0.1. Lighthouse Performance and Accessibility scores at least 90 in CI. Current Lighthouse tooling has no PWA category; verify installability and offline behavior through browser acceptance tests in M6. The current Lighthouse input-latency proxy complements real-device checks and does not establish the device latency target by itself.
- **Offline:** the app shell and last-synced data open with no network. Edits queue and replay.
- **Storage safety:** call `navigator.storage.persist()`; prompt iOS users to install to the home screen (Safari can evict site data after about a week of inactivity otherwise); remind users monthly to export a backup.
- **Browsers:** last 2 versions of Chrome, Edge, Firefox, Safari; iOS Safari 16+; Android Chrome.
- **Observability:** structured logs (no bodies, no secrets). If an error tracker is used, scrub request bodies, headers, and PII. No third-party trackers or analytics scripts on any screen that handles a portal password.
- **Testing:** unit (core: 100% lines), integration (RLS: a second user can never read the first user's rows), adapter contract tests on sanitized fixtures, e2e (sign in, manual entry, planner, offline, sync with mocked gateway).

---

## 14. Milestones for Codex

Do them in order. Each ends with a tagged release and a PR summary listing `TODO(owner)` items hit.

| #      | Milestone                                                                                                                                                                                                                                                                                                                                            | Done when                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **M0** | **Bootstrap.** Monorepo, strict TS, ESLint/Prettier, Husky, CI, gitleaks, Dependabot, `.env.example`, `CHANGELOG.md`, `docs/runbook.md`, preview deploys.                                                                                                                                                                                            | CI green. Owner completes the rollback drill. Tag `v0.1.0`.                                                                  |
| **M1** | **Core engine** (`packages/core`): everything in §10.                                                                                                                                                                                                                                                                                                | All test vectors pass. 100% line coverage. DP matches brute force. `v0.2.0`.                                                 |
| **M2** | **Data layer.** Migrations, RLS, seed, Zod schemas, Supabase Auth wiring.                                                                                                                                                                                                                                                                            | RLS test proves cross-user isolation. Rollback scripts exist. `v0.3.0`.                                                      |
| **M3** | **Design system and shell.** Tokens (light and dark), subset fonts, the layout patterns in §11.4 (sidebar and bottom nav, command palette, status pill, stat strip, quick-action chips, numbered sections, quick-import zone), theme / animation / anime-layer toggles, squish and ripple motion, mascot placeholders, `/dev/ui` gallery. Mock data. | Lighthouse budgets met on the shell. Reduced-motion verified. `v0.4.0`.                                                      |
| **M4** | **Attendance, marks, SGPA/CGPA screens** on real data, plus manual entry and CSV import.                                                                                                                                                                                                                                                             | Matches §6.3 to §6.5. Works on phone and desktop. `v0.5.0`.                                                                  |
| **M5** | **Planner, predictions, improvement priorities.**                                                                                                                                                                                                                                                                                                    | Matches §6.6 and §6.7 on feasible, tight, and impossible cases. `v0.6.0`.                                                    |
| **M6** | **PWA and offline.** Service worker, Dexie cache, edit queue, conflict prompt, export, delete account, install prompt, storage persistence.                                                                                                                                                                                                          | Airplane-mode e2e passes. `v0.7.0`.                                                                                          |
| **M7** | **Portal gateway and `tcs` adapter** (needs sanitized fixtures from the owner; discovery runs in parallel from the start). All §3 safeguards, allowlist, kill switch, snapshots, restore script.                                                                                                                                                     | Contract tests pass. A broken fixture leaves data untouched. No password appears in any log (test it). Owner-only. `v0.8.0`. |
| **M8** | **Hardening and pilot.** Security checklist (§15), critical-path e2e, privacy policy and consent screen, gateway rate-limit test, runbook complete.                                                                                                                                                                                                  | Widen the allowlist **only after** university permission is confirmed. `v1.0.0`.                                             |

---

### 14.1 Current development state — December 5, 2026

| Work           | Current state                                                                                                                                                                            | Next acceptance step                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| M0             | Merged and released as [v0.1.0](https://github.com/Agni-Codes/bunkbuddy/releases/tag/v0.1.0), at `0b865b424c04fde8ffec340572929f10740bfe20`. Vercel and the rollback drill are complete. | Continue from this baseline. Release automation still needs its configured token.                                                              |
| M1             | [PR #10](https://github.com/Agni-Codes/bunkbuddy/pull/10) implements the engine and planner tests with 100% core line coverage. Open, with required CI passing.                          | Review, merge and publish `v0.2.0`.                                                                                                            |
| Academic rules | [PR #11](https://github.com/Agni-Codes/bunkbuddy/pull/11) adds the provisional user-provided rules in §17.1, including editable MOOC policy. Open, with required CI passing.             | Review after M1 and retain provisional provenance.                                                                                             |
| M2             | [PR #12](https://github.com/Agni-Codes/bunkbuddy/pull/12) adds migrations, RLS, shared validation, email sign-in wiring and editable personal settings. Open, with required CI passing.  | Apply reviewed migrations to a development project and verify hosted sign-in and data retrieval on a second device before publishing `v0.3.0`. |
| M3–M8          | The minimal shell and package placeholders provide starting points. The full features remain scheduled in the table above.                                                               | Begin M3 after closing M1/M2 acceptance gaps. Use v2.1's warm light-default design.                                                            |

PR #10 targets `main`; #11 targets `feat/m1-core-engine`; #12 targets `feat/academic-rules`. Preserve the implementation order #10 → #11 → #12. After each squash merge, reconcile the dependent branch's ancestry, retarget it to `main`, inspect the diff and rerun required checks. This specification is being adopted through the existing independent documentation PR #13.

Branch implementation, merge, release and hosted acceptance are separate statuses. The latest M2 branch results contain 39 unit/integration tests and two browser tests. Supabase Preview was skipped; these results do not establish hosted Auth acceptance. The audit also recorded 11 dependency advisories through the existing ESLint/Lighthouse toolchain, requiring remediation.

Retain the existing engine, data model and editor. M3 supplies the designed shell; M4 connects real academic data, forms and import; M5 builds on the existing planner and adds predictions/priorities; M6 adds offline/PWA behavior; M7 supplies the gateway and adapters; M8 completes hardening and pilot acceptance. Portal discovery may proceed alongside the earlier milestones once sanitized material is available. Direct Supabase calls in the initial settings screen are interim; introduce the specified TanStack Query layer as data screens are connected.

---

## 15. Security checklist (verify in M8)

- [ ] Passwords are never stored, logged, or sent to third-party services (automated test greps logs).
- [ ] The service-role key exists only in the gateway environment and is never in the web bundle.
- [ ] RLS enabled on every table, with a cross-user isolation test.
- [ ] JWT verified on every gateway request; `user_id` taken from the token only.
- [ ] CORS limited to the app's origins. The portal base URL comes only from server config.
- [ ] Rate limits, concurrency cap, and the stop-on-invalid-credentials rule tested.
- [ ] Kill switch and allowlist tested.
- [ ] Zod validation before any write; failed parses never overwrite data.
- [ ] Secret scanning and push protection on; `.env*`, `*.har`, and `fixtures/raw/` ignored.
- [ ] Dependencies audited; Dependabot on.
- [ ] Account and data deletion works end to end.
- [ ] Privacy policy and consent screen shipped before any non-owner uses portal sync.

---

## 16. Environment variables (`.env.example`)

```
# apps/web  (public values only)
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_GATEWAY_URL=

# apps/portal-gateway  (SERVER ONLY: never in the web bundle)
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_JWKS_URL=            # or the legacy JWT secret, per your Supabase project settings
PORTAL_TCS_BASE_URL=          # TODO(owner)
PORTAL_SYNC_ENABLED=true
PORTAL_SYNC_ALLOWLIST=        # comma-separated user ids; owner only until permission is confirmed
ALLOWED_ORIGINS=
SYNC_MIN_INTERVAL_SECONDS=300
SYNC_MAX_CONCURRENCY=5
```

---

## 17. Open items for the owner (`TODO(owner)`)

Fill these in. Until you do, the agent builds with the placeholder config below and flags each one.

- [ ] **Portal:** URL, what "TCS" is, login fields, whether a captcha or OTP appears, and whether an official API or export exists.
- [ ] **Marks distribution:** theory and practical weights have been supplied provisionally (§17.1). Verify official pass rules and provide project and revised SEGC-V assessments.
- [ ] **Grade scale and grading mode:** initial grade boundaries have been supplied (§17.1). Verify regulations and grading mode, and provide remaining subject credits and the MOOC ESE raw maximum.
- [ ] **SGPA and CGPA rules:** credit weighting has been supplied provisionally (§17.1). Verify official treatment of rounding, repeats and backlogs.
- [ ] **Attendance rules:** overall and per-subject threshold, condonation, medical or duty leave, rounding.
- [ ] **University permission** for automated portal access (required before widening the allowlist).
- [ ] **Accounts:** Vercel and a Supabase project already exist. Complete development-project migration/Auth acceptance, release automation configuration, gateway hosting and domain decisions.
- [ ] **Branding:** mascot name and art; Japanese copy review.
- [ ] **Privacy:** policy text and a contact address for deletion requests.
- [ ] **Old v1 site** on GitHub Pages: keep or retire.

### 17.1 Provisional initial academic configuration

The owner supplied the following initial rules on December 5, 2026. They remain **user-provided, provisional and not officially verified**. PR #11 records them in `packages/shared/institution.initial.json`; PR #12 provides personal editing and persistence. Components, maxima, weights, grade boundaries, rounding, course credits, CGPA mode and MOOC policy must remain configurable. Additional pass/eligibility minima remain unconfirmed. Initial rounding is `none` to preserve precision pending confirmation.

| Course                   | CIE-I          | MSE            | CIE-II        | ESE           |
| ------------------------ | -------------- | -------------- | ------------- | ------------- |
| Theory, 100 marks        | raw / 80 × 16  | raw / 80 × 16  | raw / 40 × 8  | raw / 60 × 60 |
| Practical/Lab, 100 marks | raw / 120 × 24 | raw / 120 × 24 | raw / 60 × 12 | raw / 40 × 40 |

| Minimum total percentage | Grade | Points |
| ------------------------ | ----- | ------ |
| 90                       | O     | 10     |
| 80                       | A+    | 9      |
| 70                       | A     | 8      |
| 60                       | B+    | 7      |
| 50                       | B     | 6      |
| 40                       | C     | 5      |
| 35                       | P     | 4      |
| 0                        | F     | 0      |

Grade bands use continuous lower bounds when rounding is off. Missing assessments remain pending and prevent a final total or grade. Published zeros remain zeros. Grades calculated solely from these boundaries must indicate that additional pass rules are unverified.

- **SGPA** uses `Σ(credits × points) / Σcredits`.
- **CGPA** initially uses cumulative credit weighting; the engine retains its configurable alternative.
- **MOOC**, initially 2 credits, uses the higher of the certificate percentage and `0.2 × certificatePercent + 0.8 × esePercent`. Normalize ESE using its supplied raw maximum. The weights, certificate-only selection toggle and credits are editable. The MOOC ESE raw maximum remains `TODO(owner)`.
- **SEGC-V**, initially 1 credit, keeps `provisional: true` and unset assessment components. Require an explicitly supplied revised component definition before calculating its result. The cancelled MSE/ESE arrangement is not an approved default.

### 17.2 Legacy generic example

**Placeholder institution config (`packages/shared/institution.example.json`). EXAMPLE ONLY, replace with the real regulations.** `weightPercent` is the component's share of the 100-mark total: its contribution is `score / maxMarks × weightPercent`.

The example below is preserved from the earlier specification as an illustrative schema reference. Its grade scale, 40% pass minima and assessment weights are placeholders, not the provisional initial rules in §17.1. It is not the active academic template. Its attendance and prediction fields must be supported by the eventual complete saved-configuration schema.

```json
{
  "institutionId": "default",
  "attendance": {
    "minOverallPercent": 75,
    "minPerSubjectPercent": 75,
    "rounding": "none"
  },
  "grading": {
    "mode": "absolute",
    "scale": [
      { "grade": "O", "minPercent": 90, "points": 10 },
      { "grade": "A+", "minPercent": 80, "points": 9 },
      { "grade": "A", "minPercent": 70, "points": 8 },
      { "grade": "B+", "minPercent": 60, "points": 7 },
      { "grade": "B", "minPercent": 50, "points": 6 },
      { "grade": "C", "minPercent": 40, "points": 5 },
      { "grade": "F", "minPercent": 0, "points": 0 }
    ],
    "passRules": { "minExternalPercent": 40, "minTotalPercent": 40 }
  },
  "cgpaMode": "credit_weighted",
  "predictionSpread": 10,
  "defaultComponents": [
    {
      "name": "Internal 1",
      "kind": "internal",
      "maxMarks": 20,
      "weightPercent": 20
    },
    {
      "name": "Internal 2",
      "kind": "internal",
      "maxMarks": 20,
      "weightPercent": 20
    },
    {
      "name": "End Semester",
      "kind": "external",
      "maxMarks": 100,
      "weightPercent": 60
    }
  ]
}
```

---

_End of spec. Visual details (exact spacing scale, final mascot art) are finished during M3. Business rules, formulas, data model, safeguards, and the git and rollback process are specified precisely enough to build from directly._
