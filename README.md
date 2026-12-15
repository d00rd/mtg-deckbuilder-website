# ArcaneForge MTG Deckbuilder

ArcaneForge is a React/Vite Magic: The Gathering deckbuilder with Scryfall search, deck analytics, format validation, opening-hand simulation, MTG Arena decklist import/export, and cloud database persistence on Neon PostgreSQL.

The production frontend runs on Vercel, the API runs on Render, and PostgreSQL runs on Neon. The Render API can use Render Key Value as a shared card cache.

## Storage Architecture (PostgreSQL on Neon)

The application uses a serverless cloud PostgreSQL database hosted on **[Neon](https://neon.tech/)**, connected through Node.js using the `pg` driver:

1. **`users`** — player accounts and profiles. Includes a built-in demo student profile for immediate out-of-the-box presentation and grading.
2. **`cards`** — local Scryfall card cache combining 3rd Normal Form (3NF) relational columns (`scryfall_id`, `name`, `mana_cost`, `cmc`, `type_line`, `color_identity`) with `JSONB` for artwork, prices, and format legalities. Stored once regardless of how many decks include the card.
3. **`decks`** — deck metadata (`id`, `user_id`, `name`, `format`, `description`, `commander_card_id`, timestamps).
4. **`deck_cards`** — many-to-many relational join table (`deck_id`, `card_id`, `quantity`, `zone`) with `ON DELETE CASCADE`.
5. **Community tables** — `published_decks`, `published_deck_cards` (snapshot of the cards at publish time), `deck_ratings`, `deck_comments` and `community_sessions` (hashed, expiring Google sign-in sessions).
6. **Offline Fallback** — if `DATABASE_URL` is not yet configured, the backend automatically falls back to local file storage (`backend/data/decks.json`, plus `backend/data/community.json` for the community page) and the browser uses `localStorage`.

Guests use the shared demo decks. Google-signed-in users start with an empty deck list and only see and edit their own decks; their decks remain available when they sign in again. In file-storage mode, account decks are stored separately under `backend/data/user-decks/`. Existing shared demo decks are not automatically copied to an account.

To import or export, open **New**, enter the new deck's name and format, and select **Import / Export**. Import creates a new deck without replacing the selected deck. Use `Commander`, `Deck` and `Sideboard` headings, followed by lines such as `1 Sol Ring` or `4 Lightning Bolt (M11) 146`; common card-type headings are also accepted. Card types and details are retrieved from Scryfall by name; set and collector numbers are accepted but do not select a specific printing. An invalid line or unknown card stops the import without saving a partial deck. Export copies the currently selected deck.

### Card cache (Redis)

Card searches and name lookups (including deck imports) go through one cache before Scryfall is contacted, making repeat lookups faster and reducing API requests. Set `REDIS_URL` to store the cache in Redis so API instances can share it; without it, the backend uses a bounded in-process cache (500 entries, per instance, lost on restart). Redis is optional: if it is unreachable, lookups continue against Scryfall and `/api/health` reports `"connected": false`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `REDIS_URL` | unset | Redis-compatible connection URL (`redis://` or `rediss://` for TLS). |
| `CARD_CACHE_TTL_SECONDS` | `21600` (6 hours) | How long an entry is fresh. Entries may be retained for another 24 hours as a stale fallback during rate limiting, so prices in stale results can be more than 24 hours old. |

#### Render setup

1. In the [Render dashboard](https://dashboard.render.com/), select **New → Key Value**. Choose the same workspace and region as the API service, select the `allkeys-lru` eviction policy, and choose a plan after checking its limits and cost.
2. Once the instance is available, open its **Connect** menu and copy its **internal URL**. The private URL works for Render services in the same workspace and region.
3. In the Render API service's **Environment** settings, set `REDIS_URL` to that internal URL. Optionally set `CARD_CACHE_TTL_SECONDS` to `21600` (the default). Keep the URL secret; never put it in a `VITE_*` variable or commit it.
4. Deploy the API changes and restart or redeploy the service after saving environment settings.
5. In Vercel, set `VITE_API_URL` to the Render API origin, for example `https://your-api.onrender.com`, and redeploy the frontend. On Render, set `FRONTEND_URL` to the Vercel frontend origin for CORS. Keep `DATABASE_URL` pointing to Neon on Render.
6. Visit `https://your-api.onrender.com/api/health` and check `cardCache` for `"backend": "redis"` and `"connected": true`. The Redis connection is lazy; if necessary, search for a card first and check again. A connection failure is logged and lookups continue without Redis.

Search entries contain up to 40 full cards. Redis keys are prefixed with `arcaneforge:cards:v1:`. See the [Render Key Value documentation](https://render.com/docs/key-value) for connection and plan details.

### Scryfall rate-limit fallback

When Scryfall returns HTTP 429, the backend first serves an expired entry from the card cache for the same query or card name. If there is none, it can use a local Oracle card snapshot for card searches and deck imports. On Render API startup, if the default `oracle-cards-20261214100159.jsonl` file in the project root is missing, the backend downloads the latest Scryfall Oracle data in the background and decompresses it to that file. Set `ORACLE_CARDS_FILE` to an absolute path to use or download the snapshot elsewhere; its parent directory must exist and be writable. Existing snapshots are not updated automatically. Delete or replace one and restart the backend to refresh it. Render's default filesystem is ephemeral, so the snapshot may need to download again after a restart or deploy. The download needs internet access and substantial disk space; failures are logged and do not prevent startup. The first fallback reads and indexes the file, which can take time and memory.

The card browser identifies live Scryfall, cached Scryfall (marked as stale when the entry has expired), and local snapshot results. Snapshot results are never written to the card cache. Imported cards retain their source, which is shown in the card inspector. Snapshot prices, legalities, and other data may be outdated, and even live or cached data can age after it is saved.

During rate limiting, snapshot imports match exact card or face names case-insensitively rather than Scryfall's fuzzy matching. If a name is missing or ambiguous in the snapshot, the import fails without saving a partial deck. Local search supports plain card-name terms, the app's color, type and USD/EUR price filters, and `f:commander`, not arbitrary Scryfall query syntax; results and ranking may differ from Scryfall. If the file is absent or a query is unsupported, the API reports the rate limit; a stale cache entry is used whether or not the file exists. When a snapshot is configured, the backend pauses new Scryfall requests for the `Retry-After` duration, or 60 seconds when it is absent.

In the card browser, set an optional minimum and/or maximum price and choose USD or EUR to filter paper-card searches. Cards without a price in the selected currency are excluded. Prices are estimates from the selected Scryfall printing or local snapshot and may be outdated.

### Community page

Open **Community** to browse decks. Sharing, rating and commenting require Google sign-in; posts show the name returned by Google. Existing guest posts remain visible but their old guest credentials no longer grant access. Validation, ownership and rating rules are enforced by the server.

The card inspector links to other decks containing the same card name: your own decks and published community snapshots. Private decks belonging to other accounts are not visible. Use **Compare** to compare the current deck with another of your decks or search and select a community deck.

**Versions** marks the most recently saved or restored snapshot as applied and flags subsequent card or format changes. A snapshot requires a card or format change relative to the applied snapshot. The graph links snapshots to their parent; saving after restoring an older snapshot creates a color-coded branch. Expand a snapshot to see changes from its parent, including card quantities and zones, or expand the applied snapshot's current changes. Restoring a snapshot restores cards and format, not the deck name or budget.

Older snapshots without recorded ancestry are shown in creation order as inferred history. If no applied version is recorded, restoring a snapshot establishes it; otherwise a new snapshot uses the latest snapshot as an inferred parent. If the deck already matches a snapshot, restore it instead. History retains up to 25 snapshots, so an older parent may no longer be available for comparison.

Use **Undo** on the applied version to restore its parent after confirmation. This replaces current card and format changes but keeps the undone snapshot and its branches in the graph; it does not delete versions. Undo is unavailable when the parent is missing.

Set `MOCK=true` in the backend environment and restart it to add demo posts and comments alongside real community posts, with either PostgreSQL or file storage. Demo decks are intentionally partial examples; ratings and comments on them are kept only in each server instance's memory and reset on restart. Real community data is not modified. Leave `MOCK` unset, or set it to `false` or `0`, to disable the demo posts.

To enable sign-in, create a Google Cloud OAuth **Web application** client and configure its consent screen. Add the exact callback `http://localhost:3001/api/community/auth/google/callback` to its authorized redirect URIs for local development. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and a unique random `AUTH_SESSION_SECRET` (at least 32 characters) in `.env`; see `.env.example`. For deployment, register the HTTPS API callback, set `FRONTEND_URL` to the frontend origin, and set `VITE_API_URL` to the API origin. The browser must permit cookies for the API origin. Without this configuration, browsing still works but Google sign-in is unavailable.

Restart the backend after updating its code or environment. If sign-in reports that the API does not support Google sign-in, stop the old API process and run `npm start` again.

### Why Neon (Cloud PostgreSQL) Instead of Local Postgres?

- **Zero Local Configuration:** No Windows service installation, no forgotten passwords, and no port 5432 conflicts.
- **Single Connection String (`DATABASE_URL`):** Works instantly across all teammate laptops and live deployments.
- **Automatic Table Creation:** When the backend starts, it runs `CREATE TABLE IF NOT EXISTS` for all tables automatically.
- **Online Table Viewer & SQL Console:** Great for classroom presentations—save a deck in the browser and watch relational rows appear in Neon in real time.

---

## 🚀 Quick Setup (3 Steps)

### Step 1: Create Free Database on Neon (30 seconds)
1. Sign up / log in with your GitHub account at **[neon.tech](https://neon.tech/)** (free, no credit card required).
2. Click **Create Project** and name it `mtg-deckbuilder`.
3. Copy the **Connection String** (`postgresql://neondb_owner:...`) displayed on your dashboard.

### Step 2: Configure Environment
Copy `.env.example` to `.env` in the project root (or inside `backend/.env`):

```powershell
Copy-Item .env.example .env
```

Open `.env` and paste your Neon connection string:

```env
DATABASE_URL="postgresql://neondb_owner:YOUR_PASSWORD@ep-xyz-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require"
PORT=3001
```

### Step 3: Install & Start
In your terminal, run:

```powershell
npm.cmd install
npm.cmd start
```

That's it!
- The backend automatically initializes all tables in Neon on boot (`users`, `cards`, `decks`, `deck_cards`, `published_decks`, `published_deck_cards`, `deck_ratings`, `deck_comments`, `community_sessions`).
- For the older OAuth-era schema, startup migrates the card identifier and legacy profile constraints in place, preserving existing decks. Back up your database before upgrading.
- Vite dev server launches at `http://localhost:5173`.
- Backend API runs at `http://localhost:3001` with `/api` proxied seamlessly.

---

## 🔍 Verification & Health Check

Visit `http://localhost:3001/api/health` locally or `https://your-api.onrender.com/api/health` on Render. When connected to Neon and Redis, it returns:

```json
{
  "ok": true,
  "status": "online",
  "service": "ArcaneForge MTG Deckbuilder API",
  "storageMode": "PostgreSQL (Neon Serverless Cloud)",
  "tables": ["users", "cards", "decks", "deck_cards", "published_decks", "published_deck_cards", "deck_ratings", "deck_comments", "community_sessions"],
  "savedDecksCount": 1,
  "cachedCardsCount": 35,
  "cardCache": { "backend": "redis", "connected": true }
}
```

`cardCache.backend` is `memory` when `REDIS_URL` is not set.

To run the PostgreSQL migration integration test against a disposable test database, set
`PG_TEST_DATABASE_URL` and run `node --test tests/postgres-legacy.test.js`. The test
creates and removes isolated schemas and requires permission to create schemas.

---

## 🎓 Presentation Queries for Neon SQL Editor

During grading or project presentations, open Neon's online **SQL Editor** tab to showcase relational database concepts:

### Query 1: Many-to-Many Relational Join
```sql
SELECT d.name AS deck, dc.zone, dc.quantity, c.name AS card, c.mana_cost, c.cmc
FROM deck_cards dc
JOIN decks d ON d.id = dc.deck_id
JOIN cards c ON c.scryfall_id = dc.card_id
ORDER BY d.name, dc.zone, c.name;
```

### Query 2: Most Popular Cards Across All Decks
```sql
SELECT c.name, COUNT(DISTINCT dc.deck_id) AS deck_count, SUM(dc.quantity) AS total_copies
FROM deck_cards dc
JOIN cards c ON c.scryfall_id = dc.card_id
GROUP BY c.name
ORDER BY deck_count DESC;
```

### Query 3: Average Converted Mana Cost (CMC) per Deck
```sql
SELECT d.name, ROUND(AVG(c.cmc), 2) AS avg_cmc
FROM deck_cards dc
JOIN decks d ON d.id = dc.deck_id
JOIN cards c ON c.scryfall_id = dc.card_id
WHERE c.type_line NOT LIKE '%Land%'
GROUP BY d.id;
```

---

## Available Scripts

- `npm.cmd start` — runs backend API (port 3001) and Vite frontend concurrently.
- `npm.cmd run dev` — runs frontend dev server only.
- `npm.cmd run api` — runs backend API only.
- `npm.cmd run build` — builds frontend for production.
- `npm.cmd run lint` — runs Oxlint.
