# Cue Card Fantasy, v1

A head-to-head fantasy game for sketch comedy. Players make accounts, challenge a friend, run a 6-cast snake draft, set a 4-person lineup each Saturday and score points from the season's sketch data.

It's a plain static site, so there's no build step. GitHub Pages hosts the pages. Supabase stores accounts and game data.

## Try it first (demo mode)

With `js/config.js` left empty, the site runs in **demo mode**. Everything is saved in your own browser, and a practice opponent called `demo_rival` accepts invites, drafts and answers trades instantly. A **Simulate next show** button "airs" the next Saturday with made-up results, so you can watch scores come in.

To run it on your computer, open a terminal in this folder and run `python3 -m http.server 8000`, then visit http://localhost:8000. (Opening `index.html` by double-clicking won't work, because browsers block the data files that way.)

## 1. Publish on GitHub Pages

1. On github.com, create a new **public** repository, for example `cue-card-fantasy`. Free Pages hosting needs a public repo.
2. On the new repo's page, click **uploading an existing file**. Drag in **everything inside this folder**, including the `css`, `data`, `js`, `supabase`, `tests` and `tools` folders and the `.nojekyll` file. Then click **Commit changes**.
   - `.nojekyll` is hidden on Mac and Windows. On a Mac, press Cmd+Shift+. in Finder to show it. The site still works without it.
3. Go to **Settings → Pages**. Under "Build and deployment", set Source to **Deploy from a branch**, Branch to **main** and folder to **/ (root)**, then click **Save**.
4. After a minute or two, the site is live at `https://<your-username>.github.io/cue-card-fantasy/`. It starts in demo mode.

## 2. Turn on real accounts with Supabase (about 10 minutes)

1. Sign up at https://supabase.com (free) and click **New project**. Pick any name and region, and save the database password somewhere. You won't need it for this setup.
2. In the project, open **SQL Editor → New query**. Paste in all of `supabase/schema.sql` and click **Run**. Then do the same with `supabase/seed.sql`, which loads the synthetic season.
3. Open **Authentication → URL Configuration**. Set **Site URL** to your GitHub Pages address from step 1.4. This makes the sign-up confirmation email link back to your site.
   - Optional, for quicker testing: under **Authentication → Sign In / Providers → Email**, turn off **Confirm email** so new accounts work right away. Supabase's built-in email sender only sends a few emails an hour, so for a real launch, set up custom SMTP under Authentication → Emails.
4. Open **Project Settings → API** (also labeled "Data API" / "API Keys"). Copy the **Project URL** and the **anon public** key (newer projects call it the **publishable** key). Paste both into `js/config.js`:
   ```js
   export const SUPABASE_URL = 'https://abcd1234.supabase.co';
   export const SUPABASE_ANON_KEY = 'eyJhbGciOi...';
   ```
   Both are meant to be public. **Never** put the `service_role` / secret key in the site.
5. Upload the edited `js/config.js` to the repo (open the `js` folder on GitHub → **Add file → Upload files**). Pages updates within a minute or two.

The site now uses real accounts. Add `?demo` to the address, as in `.../cue-card-fantasy/?demo`, to get demo mode back.

Free Supabase projects pause after a week with no activity. If that happens, open the dashboard and click **Restore**.

## The data

`data/sketches.csv` and the Supabase `sketches` table hold one row per cast member per sketch, for every aired show:

| column | example |
|---|---|
| episode_id | `S52E03` |
| cast_name | `Jules Okafor` |
| sketch_name | `Senate hearing` |
| sketch_number | `1` (running order in the show) |
| sketch_type | `cold_open`, `commercial`, `live_sketch`, `weekend_update`, or anything else (such as `monologue`), which scores nothing |

The `episodes` table is the season calendar: show number, date, host and the 11:29 PM ET start time when lineups lock. A show counts as aired once it has rows in `sketches`. The draft pool is everyone in `sketches` who isn't a host.

Every name in the synthetic data is invented. To regenerate it, or to "air" another synthetic show on the live site, install Node.js and run:

```
node tools/generate-dataset.mjs --show 8       # prints SQL that airs show 8; paste it into the Supabase SQL editor
node tools/generate-dataset.mjs --through 9    # rewrites data/*.csv and supabase/seed.sql with shows 1-9 aired
```

To switch to real data later, load rows with the same five columns into `sketches` (Supabase's Table Editor can import a CSV), and update `episodes` with the real schedule.

## Rules as built

- Head to head only. Short term is one show. Long term is 2 shows up to the rest of the season.
- A coin flip picks who drafts first. It's a 6-round snake draft, cast only, and it must finish before the first show starts.
- Each show, start 4 of your 6, one per multiplier (Cold Open, Commercial, Live Sketch, Weekend Update). A starter gets 1 point per sketch, or 2 instead of 1 for a sketch of their assigned type. The monologue and goodnights score nothing.
- Lineups lock at 11:29 PM ET, or as soon as that show's results are loaded. An unchanged lineup carries over to the next week.
- Long term only (Cast Change tab): free-agent pickups (add one, drop one) and even trades. Both take effect immediately and count from the next show that hasn't locked.
- The database enforces every rule (whose pick it is, roster sizes, lineup locks, trade validity), so players can't cheat from their browser.

## Files

- `index.html`, `css/app.css`: the page and styles, taken from the approved mockup
- `js/app.js`: all screens
- `js/game.js`: scoring and rules (shared and unit tested)
- `js/store-supabase.js` / `js/store-local.js`: live backend / demo backend
- `js/synth.js`, `tools/generate-dataset.mjs`: synthetic season generator
- `supabase/schema.sql`: tables, security rules and game actions. `supabase/seed.sql`: the synthetic season
- `tests/`: rule tests (`node --test tests/*.test.mjs`) and a database test that plays a full matchup (`tests/db-flow.sh`)

## Known v1 limits

- There's no draft timer. Each player picks when they're ready, and the page refreshes every few seconds to show the other player's picks.
- There are no friends lists or notifications yet. You challenge someone by their username, and they see the invite when they sign in.
- There's no password reset screen yet. If someone forgets their password, delete them under Authentication → Users and have them sign up again. That also deletes their matchups.
