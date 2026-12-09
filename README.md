# Span

A planner on a zoomable timeline (hours to years), for a long trip or a weekend: items nest inside items, either/or groups hold options, and costs add up as you go. Runs as a single Cloudflare Worker: static UI from `public/`, a JSON API in `src/worker.ts`, plans stored in D1 and pictures in R2.

UI mockups live in [`docs/mockups.html`](docs/mockups.html) (open it locally in a browser). The main view is **Lanes** (sketch 16: rounded bubbles on a day grid, built for a plan that hasn't decided where to go next). The other views read the same plan: **Calendar**, **Map**, **Cards** and **Story**, plus **Zoom**, the original zoom timeline with the "Compare plans" chart as its cost panel.

## Using it

- **Views:** pick one under the summary (it's remembered). **Lanes** shows one row per item. A closed row shows what's inside as a chain of bubbles; an either/or group shows its pick as a stacked "deck"; a *fork* (a group whose options are whole trips, like "Thailand or Taiwan") shows one chain per trip with each trip's plan total. Open a row with its arrow or a bubble; tap an option's number to make it the pick. The buttons at the top are the trips you're choosing between, with the plan total for each. **Calendar** puts the picked trip on month grids; **Map** draws it between known cities (stays named after a city, like "Hoi An homestay", or flights with airport codes), with the other trips dashed and a day slider; **Cards** is a phone-first stack with rivals one tap away; **Story** tells it as chapters with boarding-pass stubs.
- **+ Sample** adds a plan that hasn't decided between Thailand and Taiwan after Saigon, each with flights in, room options and a flight home.
- **Items** hold items: a country holds rooms, a Saturday holds lunch and a gig. Each is measured in nights, days or hours, starts on a date, when its parent starts (plus some days), or right after another item. Leave the length empty to stretch it over what's inside. A *fixed window* (visa, lease) never moves.
- **Either/or groups** hold options; only the top-ranked one counts. Drag an option up or down (long-press first on a phone) or use its Rank buttons. Outside groups, rank is just lane order.
- **Committed or optional:** only committed items count toward totals, unless **Count optional** is on.
- **Costs:** each item has cost lines that are fixed, per night/day/hour, or a fare by date on a shared route. Tick "each person" to multiply by the plan's **People**.
- **Warnings:** inside an item, nights nothing covers are marked red and nights booked twice amber.
- **Open what's inside:** on desktop, the chevron expands in place (about three levels on screen); on a phone, it drills in, with a breadcrumb back.
- **Links and pictures:** paste a Booking, Agoda or Airbnb (or any) link onto an item and it shows as a site chip that opens in a new tab. Paste, drop or choose a picture; it's shrunk in the browser (1200 px WebP plus a thumbnail) and kept in R2.
- **Deciding how long to stay:** the first adjustable item with something after it is the one you're deciding on. Drag the end of its bar, use the slider, or tap a day in the fare strip. The compare panel shows each option's total and a chart by departure day.
- **Drag lock:** the lock button next to **+ Add** starts locked on every visit, so swiping around a view never moves a date or an item. Unlock it to drag bubble ends, bars, ranks and the stay slider.
- **Undo:** every change shows a toast saying what changed (like "Bangkok now Dec 29 – Jan 3"), with **Undo**. More of the same change while it shows (the rest of a drag, typing in one field) folds into one step.
- **Stay check** (`/check`, also in the plan menu and on every stay's sheet): give it an Airbnb, Booking.com or Agoda listing and it finds the property on Google, sums up the reviews from the last 12 months only, weighting newer ones more ("recent" is the last 3, 6 or 12 months), with the likely problems (each with the specifics guests give) and a topic-by-topic rundown (location, cleanliness, beds, hot water, air con, noise, wifi, kitchen, host, value), how many reviews it saw in the last 3, 6 and 12 months (counted by the LLM from the review dates, so treat them as close, not exact), saying how many reviews came from each site (like "from Airbnb (3) and Google (2)") and which site each problem was raised on, with a box to search those reviews for any topic (gym, breakfast, noise) that answers with quotes and their sites, with an optional tick box to also ask Google Maps through Gemini, which reads more of the place's Google reviews than the 5 the Places API gives (saved checks can search Google Maps too), and a bar of this month's Google searches against the 5,000 free, and shows gyms and restaurants as pins on a Google map. Gyms get walking and driving minutes from Google's routes; each gym opens to two Google photos (loaded ahead) and a button that loads the rest, up to 10, and any day or week pass price found in its reviews, Google info or website (its home page plus up to two linked pages that look like prices or memberships), or else by a Google Search through Gemini, marked unverified with its source. A gym with no price says why (no website, only a Facebook page, nothing stated). Those sites block servers, so the page offers a **Span import** bookmark that reads the listing in your own browser (on Airbnb it opens "Show all reviews" and scrolls it by itself until about 150k characters of reviews have loaded, which can take a minute or two; elsewhere open it first; it sends up to 200k characters, so re-add the bookmark after an update); a Booking or Agoda link alone also works, since its address carries the name, and so does pasting the page's text. **Save to this stay** keeps the result on a stay, where its sheet shows the verdict, the issues and the nearest of each.
- Plans save automatically to D1. Round-1 plans upgrade in the browser when opened (no migration). The first visit creates a sample plan (90-day Vietnam visa from Oct 20 2026, rooms in Vietnam, Bangkok/Taipei options, made-up prices).

## Layout

| Path | What |
| --- | --- |
| `wrangler.jsonc` | Worker config: assets (SPA fallback), custom domain, D1 binding `DB`, R2 binding `IMAGES` (bucket `span-images`) |
| `src/worker.ts` | API under `/api/*`; everything else is served from `public/` |
| `migrations/` | D1 schema (`0001_plans.sql`: one JSON document per plan) |
| `public/` | Static UI: `index.html`, `styles.css`, and plain ES modules in `app/` (no build step) |
| `public/app/model.js` | Plan document (v2) and v1 upgrade, layout of nested and chained items, counting, cost math, coverage, sample plan (pure, unit-tested) |
| `public/app/trip.js` | Forks, totals as if an option were picked, price ranges, where you sleep, flights, and the still-deciding sample (pure, unit-tested) |
| `public/app/places.js` | Built-in city table, place names for items, the trip as stops (pure, unit-tested) |
| `public/app/history.js` | Says what changed between two versions of a plan, for the Undo toast (pure, unit-tested) |
| `public/app/lanes.js` | Lanes view (main); `calendar.js`, `routemap.js`, `cards.js`, `story.js` the other views; `timeline.js` + `compare.js` the Zoom view; styles for the new views in `public/views.css` |
| `public/app/images.js` | Resizes pictures in the browser before upload |
| `public/check.html`, `public/app/check.js` | The stay checker page; `public/app/staycheck.js` holds its bookmarklet, link parsing and the saved check (pure, unit-tested) |
| `src/staycheck.ts` | `POST /api/check`: Google Places match, Gemini or Fireworks review summary, nearby places with travel times, gym photos and pass prices; `GET /api/check/map`: the nearby static map; `POST /api/check/photos`: a gym's remaining photos; `POST /api/check/ask`: a topic search over a check's reviews |
| `src/geminirelay.ts` | `GeminiRelay`, the Durable Object in the US jurisdiction that sends Gemini calls so Google never sees a region it refuses |
| `test/` | `node --test` unit tests for the model, trips and places |
| `docs/mockups.html` | The UI directions (mockups) |

## API

| Route | Does |
| --- | --- |
| `GET /api/health` | `{ ok, db, time }` |
| `GET /api/plans` | List plans (id, name, updated_at), newest first |
| `POST /api/plans` | Create from `{ name, body? }`; `body` is any JSON object (512 KB max) |
| `GET /api/plans/:id` | One plan with its body |
| `PUT /api/plans/:id` | Update `name` and/or `body` |
| `DELETE /api/plans/:id` | Delete, along with the plan's pictures |
| `POST /api/images` | Store a picture: multipart `full` (≤1.5 MB) and `thumb` (≤200 KB), WebP, JPEG or PNG only; returns `{ id }` |
| `GET /api/images/:id[/thumb]` | The picture or its thumbnail |
| `DELETE /api/images/:id` | Delete a picture |
| `POST /api/check` | Stay check from `{ url?, name?, area?, text?, ld?, lat?, lng?, placeId?, months? }`; returns `{ name, location, google, candidates, summary, nearby, notes }`. A missing secret or failed step becomes a note, and the rest still runs |
| `POST /api/check/ask` | Search a check's reviews for one topic from `{ topic, url?, text?, reviews?, place? }` (the imported listing text, up to 200k characters, the Google reviews the check returned, and the matched Google place for a Google Maps search); returns `{ answer, mentions: [{ site, when, tone, quote }], maps: { answer, mentions, sources } | null, notes }` |
| `GET /api/check/usage` | Google searches Gemini has made this month through the relay (gym prices and Google Maps), `{ month, used, free }`; Span's own count, kept in the `GeminiRelay` Durable Object |
| `GET /api/check/map` | `?at=lat,lng&gym=…&food=…` (points as `lat,lng` joined by `\|`): the nearby map as a Google Static Maps image; the key stays on the server |
| `POST /api/check/photos` | `{ names }` (Google photo names from a gym's `morePhotos`, up to 10): returns `{ photos: [{ name, url }] }`, one billed Place Photo call each |

## Local development

```sh
npm install
npm run db:migrate:local   # creates the local D1 database under .wrangler/
npm run dev                # http://localhost:8787
npm run typecheck          # generates worker-configuration.d.ts, then tsc (Worker + JSDoc-checked UI)
npm test                   # model unit tests
```

With Deno 2 instead of npm (it runs the same `package.json` scripts):

```sh
deno install
deno task db:migrate:local
deno task dev
```

## First deploy

1. Log in: `npx wrangler login`
2. Create the database: `npx wrangler d1 create span`
3. Paste the printed `database_id` into `wrangler.jsonc` (replacing the zeros).
4. Set your subdomain: change `plan.example.com` in `wrangler.jsonc` to the real one. The domain's zone must be on the same Cloudflare account; Wrangler creates the DNS record and certificate.
5. Create the picture bucket: `npx wrangler r2 bucket create span-images`
6. Deploy: `npm run deploy` (applies pending D1 migrations, then deploys the Worker).

## Auto-deploy with Workers Builds

Cloudflare dashboard → Workers & Pages → `span` → Settings → Builds → Connect, then pick `HungryNomad/Span`, branch `main`.

- Build command: `npm ci`
- Deploy command: `npm run deploy`

Every push to `main` then migrates D1 and deploys. If the migration step fails with a permission error, give the build's API token D1 edit access.

## Stay check secrets

Workers & Pages → `span` → Settings → Variables and Secrets → Add (type **Secret**):

- `GOOGLE_MAPS_API_KEY`: a Google Cloud key with **Places API (New)**, **Routes API** and **Maps Static API** enabled (restrict the key to those three). Per check:
  - Places: one Text Search with reviews (Enterprise + Atmosphere), one gym Nearby Search with reviews and photos (Enterprise + Atmosphere) and one restaurant Nearby Search (Enterprise). Each SKU has 1,000 free calls a month.
  - Place Photos: 2 per gym loaded ahead, 6 gyms, so up to 12 ($7 per 1,000 after 1,000 free a month: about 83 checks, then about $0.08 a check). Each "Load more photos" press adds up to 8 more calls for that gym. Set `GYM_PHOTOS` (plain variable, 0 to 10) to change how many load ahead.
  - Routes: one walking and one driving Route Matrix for up to 6 gyms, so up to 12 elements ($5 per 1,000 after 10,000 free).
  - Maps Static API: one image each time a check is shown ($2 per 1,000 after 10,000 free). Without it the page falls back to a plain drawing.
- `GEMINI_API_KEY`: a Google AI Studio (Gemini API) key for the review summary and gym pass prices. Gemini calls go through a Durable Object kept in the US (`GeminiRelay`, binding `GEMINI_RELAY`), because Gemini refuses some regions a Worker can run in, such as Hong Kong, with "User location is not supported". Gyms whose reviews and website name no price get one Google Search call per check (up to 4 gyms); that needs billing on for the key (5,000 searched prompts a month free, then $14 per 1,000 searches) and turns into a note on a free-tier key. Set `GYM_WEB_SEARCH=off` (plain variable) to skip it. Each review search with the Google Maps box ticked also makes one Grounding with Google Maps call, from the same 5,000 a month, then $14 per 1,000, and also needs billing; set `MAPS_REVIEW_SEARCH=off` to skip it. Optional `GEMINI_MODEL` (plain variable) picks the model; the default is `gemini-3.5-flash-lite`. When it's set, Gemini is used even if Fireworks is too.
- `FIREWORKS_API_KEY`: a Fireworks.ai key for the review summary, used when there's no Gemini key. One of the two is enough. Optional `FIREWORKS_MODEL` (plain variable) picks the model; the default is `accounts/fireworks/models/deepseek-v4p1-flash`.

Without them the page still runs and says which one is missing. For local development put them in `.dev.vars`.

## Keep it private with Cloudflare Access

Zero Trust → Access → Applications → Add → Self-hosted:

- Application domain: your subdomain (the one in `wrangler.jsonc`)
- Policy: Allow, include your email (and anyone you plan with)

`workers_dev` and `preview_urls` are off in `wrangler.jsonc`, so the custom domain is the only way in.

