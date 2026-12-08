# ArcaneForge MTG Deckbuilder

ArcaneForge is a React/Vite Magic: The Gathering deckbuilder with Scryfall search, deck analytics, format validation, opening-hand simulation, MTG Arena decklist import/export, and cloud database persistence on Neon PostgreSQL.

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

### Community page

Open **Community** to browse decks. Sharing, rating and commenting require Google sign-in; posts show the name returned by Google. Existing guest posts remain visible but their old guest credentials no longer grant access. Validation, ownership and rating rules are enforced by the server.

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

Visit `http://localhost:3001/api/health` in your browser. When connected to Neon, it returns:

```json
{
  "ok": true,
  "status": "online",
  "service": "ArcaneForge MTG Deckbuilder API",
  "storageMode": "PostgreSQL (Neon Serverless Cloud)",
  "tables": ["users", "cards", "decks", "deck_cards", "published_decks", "published_deck_cards", "deck_ratings", "deck_comments", "community_sessions"],
  "savedDecksCount": 1,
  "cachedCardsCount": 35
}
```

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
