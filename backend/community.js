import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { createCommunityMockData } from './community-mock.js';

// ============================================================================
// COMMUNITY: published decks, star ratings and comments.
// Every rule (validation, ownership, rating math, ranking, pagination) lives
// here on the server; the React client only renders what these routes return.
// ============================================================================

const PAGE_SIZE = 12;
const MAX_COMMENTS = 200;
const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'];
const SORTS = new Set(['recent', 'top', 'discussed']);
// Bayesian prior so a single 5-star vote does not outrank a well-reviewed deck.
const PRIOR_MEAN = 3;
const PRIOR_WEIGHT = 3;

const LIMITS = {
  title: { min: 3, max: 100 },
  description: { max: 5000 },
  comment: { min: 1, max: 1000 },
  tags: { count: 8, length: 24 }
};

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanLine(value) {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTitle(value) {
  const title = cleanLine(value);
  const { min, max } = LIMITS.title;
  if (title.length < min || title.length > max) {
    throw new HttpError(400, `Title must be ${min}-${max} characters.`);
  }
  return title;
}

function parseDescription(value) {
  const description = cleanText(value);
  if (description.length > LIMITS.description.max) {
    throw new HttpError(400, `Description can be at most ${LIMITS.description.max} characters.`);
  }
  return description;
}

function parseTags(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  const tags = [];
  for (const item of raw) {
    const tag = cleanLine(item).replace(/^#+/, '').toLowerCase();
    if (!tag) continue;
    if (tag.length > LIMITS.tags.length) {
      throw new HttpError(400, `Each tag can be at most ${LIMITS.tags.length} characters.`);
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > LIMITS.tags.count) {
    throw new HttpError(400, `Use at most ${LIMITS.tags.count} tags.`);
  }
  return tags;
}

function parseComment(value) {
  const body = cleanText(value);
  const { min, max } = LIMITS.comment;
  if (body.length < min || body.length > max) {
    throw new HttpError(400, `Comment must be ${min}-${max} characters.`);
  }
  return body;
}

function parseStars(value) {
  const stars = Number(value);
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new HttpError(400, 'Rating must be a whole number from 1 to 5.');
  }
  return stars;
}

function parseId(value) {
  const id = String(value ?? '');
  if (!id || id.length > 80) throw new HttpError(400, 'Invalid id.');
  return id;
}

function parseListQuery(query) {
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  return {
    q: cleanLine(query.q).slice(0, 80),
    card: cleanLine(query.card).slice(0, 200),
    format: cleanLine(query.format).toLowerCase().slice(0, 32),
    sort: SORTS.has(query.sort) ? query.sort : 'recent',
    page,
    pageSize: PAGE_SIZE,
    mine: query.mine === '1' || query.mine === 'true'
  };
}

// ---------------------------------------------------------------------------
// Shared presentation helpers
// ---------------------------------------------------------------------------
function pickImage(card) {
  const uris = card?.image_uris || card?.card_faces?.[0]?.image_uris || {};
  return uris.art_crop || uris.normal || uris.large || uris.small || null;
}

function isLand(card) {
  return String(card?.type_line || '').toLowerCase().includes('land');
}

// Derives list-card details (cover art, colours, size) from deck entries.
function summarizeEntries(entries) {
  const counted = entries.filter((entry) => entry.zone !== 'sideboard');
  const commander = counted.find((entry) => entry.zone === 'commander');
  const ranked = [...counted].sort((a, b) =>
    Number(isLand(a.card)) - Number(isLand(b.card)) ||
    (Number(b.card.cmc) || 0) - (Number(a.card.cmc) || 0) ||
    String(a.card.name).localeCompare(String(b.card.name))
  );
  const cover = commander || ranked[0] || entries[0] || null;
  const colors = new Set();
  counted.forEach((entry) =>
    (entry.card.color_identity || []).forEach((color) => colors.add(color))
  );

  return {
    commanderName: commander?.card?.name || null,
    coverName: cover?.card?.name || null,
    coverImage: cover ? pickImage(cover.card) : null,
    colors: COLOR_ORDER.filter((color) => colors.has(color)),
    cardCount: counted.reduce((sum, entry) => sum + entry.quantity, 0)
  };
}

function ratingSummary({ sum, count }) {
  return {
    average: count > 0 ? Math.round((sum / count) * 10) / 10 : 0,
    count
  };
}

function bayesianScore({ sum, count }) {
  return (sum + PRIOR_MEAN * PRIOR_WEIGHT) / (count + PRIOR_WEIGHT);
}

const deckSorters = {
  recent: (a, b) => toIso(b.createdAt).localeCompare(toIso(a.createdAt)),
  top: (a, b) =>
    bayesianScore({ sum: b.ratingSum, count: b.ratingCount }) -
      bayesianScore({ sum: a.ratingSum, count: a.ratingCount }) ||
    toIso(b.createdAt).localeCompare(toIso(a.createdAt)),
  discussed: (a, b) => b.commentCount - a.commentCount || toIso(b.createdAt).localeCompare(toIso(a.createdAt))
};

function toIso(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function presentDeckRow(row, viewerId) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    format: row.format,
    tags: row.tags,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    author: { id: row.authorId, displayName: row.authorName },
    isOwner: Boolean(viewerId) && viewerId === row.authorId,
    rating: ratingSummary({ sum: row.ratingSum, count: row.ratingCount }),
    commentCount: row.commentCount,
    ...row.summary
  };
}

function presentComment(comment, deck, viewerId) {
  return {
    id: comment.id,
    body: comment.body,
    createdAt: toIso(comment.createdAt),
    author: { id: comment.authorId, displayName: comment.authorName },
    canDelete: Boolean(viewerId) && (viewerId === comment.authorId || viewerId === deck.authorId)
  };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function escapeLike(value) {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

// ============================================================================
// POSTGRESQL SCHEMA
// ============================================================================
export async function initCommunitySchema(client) {
  await client.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_google_id_idx
      ON users(provider_id) WHERE provider = 'google';
    CREATE TABLE IF NOT EXISTS community_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS published_decks (
      id TEXT PRIMARY KEY,
      author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_deck_id TEXT REFERENCES decks(id) ON DELETE SET NULL,
      title VARCHAR(100) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      format VARCHAR(32) NOT NULL,
      tags TEXT[] NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS published_deck_cards (
      id SERIAL PRIMARY KEY,
      published_deck_id TEXT NOT NULL REFERENCES published_decks(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(scryfall_id) ON DELETE RESTRICT,
      zone VARCHAR(32) NOT NULL CHECK (zone IN ('commander', 'mainboard', 'sideboard')),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      UNIQUE (published_deck_id, card_id, zone)
    );

    CREATE TABLE IF NOT EXISTS deck_ratings (
      published_deck_id TEXT NOT NULL REFERENCES published_decks(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (published_deck_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS deck_comments (
      id TEXT PRIMARY KEY,
      published_deck_id TEXT NOT NULL REFERENCES published_decks(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS published_decks_created_idx ON published_decks(created_at DESC);
    CREATE INDEX IF NOT EXISTS published_decks_author_idx ON published_decks(author_id);
    CREATE INDEX IF NOT EXISTS published_deck_cards_deck_idx ON published_deck_cards(published_deck_id);
    CREATE INDEX IF NOT EXISTS deck_comments_deck_idx ON deck_comments(published_deck_id, created_at DESC);
  `);
}

// ============================================================================
// POSTGRESQL STORE
// ============================================================================
function createPostgresStore(pool) {
  const DECK_SELECT = `
    SELECT
      p.id, p.title, p.description, p.format, p.tags, p.created_at, p.updated_at,
      p.author_id, p.source_deck_id, u.display_name AS author_name,
      COALESCE(r.count, 0)::int AS rating_count,
      COALESCE(r.sum, 0)::int AS rating_sum,
      COALESCE(cm.count, 0)::int AS comment_count
    FROM published_decks p
    JOIN users u ON u.id = p.author_id
    LEFT JOIN (
      SELECT published_deck_id, COUNT(*) AS count, SUM(stars) AS sum
      FROM deck_ratings GROUP BY published_deck_id
    ) r ON r.published_deck_id = p.id
    LEFT JOIN (
      SELECT published_deck_id, COUNT(*) AS count
      FROM deck_comments GROUP BY published_deck_id
    ) cm ON cm.published_deck_id = p.id`;

  const ORDER = {
    recent: 'p.created_at DESC',
    top: `(COALESCE(r.sum, 0) + ${PRIOR_MEAN * PRIOR_WEIGHT}.0) / (COALESCE(r.count, 0) + ${PRIOR_WEIGHT}) DESC, p.created_at DESC`,
    discussed: 'COALESCE(cm.count, 0) DESC, p.created_at DESC'
  };

  const mapRow = (row) => ({
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    sourceDeckId: row.source_deck_id,
    title: row.title,
    description: row.description,
    format: row.format,
    tags: row.tags,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ratingCount: row.rating_count,
    ratingSum: row.rating_sum,
    commentCount: row.comment_count
  });

  async function attachSummaries(rows) {
    if (rows.length === 0) return rows;
    const { rows: cardRows } = await pool.query(
      `SELECT pc.published_deck_id, pc.zone, pc.quantity,
              c.name, c.type_line, c.cmc, c.color_identity, c.image_uris
       FROM published_deck_cards pc
       JOIN cards c ON c.scryfall_id = pc.card_id
       WHERE pc.published_deck_id = ANY($1::text[])`,
      [rows.map((row) => row.id)]
    );
    const byDeck = new Map();
    for (const card of cardRows) {
      const list = byDeck.get(card.published_deck_id) || [];
      list.push({
        zone: card.zone,
        quantity: card.quantity,
        card: {
          name: card.name,
          type_line: card.type_line,
          cmc: Number(card.cmc),
          color_identity: card.color_identity,
          image_uris: card.image_uris
        }
      });
      byDeck.set(card.published_deck_id, list);
    }
    return rows.map((row) => ({ ...row, summary: summarizeEntries(byDeck.get(row.id) || []) }));
  }

  async function replaceEntries(client, deckId, entries) {
    await client.query('DELETE FROM published_deck_cards WHERE published_deck_id = $1', [deckId]);
    await client.query(
      `INSERT INTO published_deck_cards (published_deck_id, card_id, zone, quantity)
       SELECT $1, t.card_id, t.zone, SUM(t.quantity)::int
       FROM unnest($2::text[], $3::text[], $4::int[]) AS t(card_id, zone, quantity)
       GROUP BY t.card_id, t.zone`,
      [
        deckId,
        entries.map((entry) => String(entry.card.id)),
        entries.map((entry) => entry.zone),
        entries.map((entry) => entry.quantity)
      ]
    );
  }

  async function inTransaction(work) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    async createGoogleSession({ googleId, displayName, tokenHash, expiresAt }) {
      return inTransaction(async (client) => {
        const id = crypto.randomUUID();
        const { rows } = await client.query(
          `INSERT INTO users (id, email, display_name, provider, provider_id)
           VALUES ($1, $2, $3, 'google', $4)
           ON CONFLICT (provider_id) WHERE provider = 'google'
           DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = NOW()
           RETURNING id, display_name`,
          [id, `${id}@google.arcaneforge.local`, displayName, googleId]
        );
        await client.query('DELETE FROM community_sessions WHERE expires_at <= NOW()');
        await client.query(
          'INSERT INTO community_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
          [tokenHash, rows[0].id, expiresAt]
        );
        return { id: rows[0].id, displayName: rows[0].display_name };
      });
    },

    async findProfileByTokenHash(tokenHash) {
      const { rows } = await pool.query(
        `SELECT u.id, u.display_name FROM community_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.provider = 'google'`,
        [tokenHash]
      );
      return rows[0] ? { id: rows[0].id, displayName: rows[0].display_name } : null;
    },

    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM community_sessions WHERE token_hash = $1', [tokenHash]);
    },

    async listDecks({ q, card, format, sort, page, pageSize, authorId }) {
      const params = [];
      const where = [];
      const add = (value) => {
        params.push(value);
        return `$${params.length}`;
      };
      if (format) where.push(`p.format = ${add(format)}`);
      if (authorId) where.push(`p.author_id = ${add(authorId)}`);
      if (card) {
        const name = add(card);
        where.push(`EXISTS (
          SELECT 1 FROM published_deck_cards pc
          JOIN cards c ON c.scryfall_id = pc.card_id
          WHERE pc.published_deck_id = p.id AND LOWER(c.name) = LOWER(${name})
        )`);
      }
      if (q) {
        const like = add(escapeLike(q));
        const tag = add(q.toLowerCase());
        where.push(`(
          p.title ILIKE ${like} OR p.description ILIKE ${like}
          OR u.display_name ILIKE ${like} OR ${tag} = ANY(p.tags)
          OR EXISTS (
            SELECT 1 FROM published_deck_cards pc
            JOIN cards c ON c.scryfall_id = pc.card_id
            WHERE pc.published_deck_id = p.id AND c.name ILIKE ${like}
          )
        )`);
      }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countParams = [...params];
      const limit = add(pageSize);
      const offset = add((page - 1) * pageSize);

      const [{ rows }, { rows: countRows }, { rows: formatRows }] = await Promise.all([
        pool.query(
          `${DECK_SELECT} ${filter} ORDER BY ${ORDER[sort]} LIMIT ${limit} OFFSET ${offset}`,
          params
        ),
        pool.query(
          `SELECT COUNT(*)::int AS total
           FROM published_decks p JOIN users u ON u.id = p.author_id ${filter}`,
          countParams
        ),
        pool.query(
          'SELECT format FROM published_decks GROUP BY format ORDER BY COUNT(*) DESC, format'
        )
      ]);

      return {
        items: await attachSummaries(rows.map(mapRow)),
        total: countRows[0].total,
        formats: formatRows.map((row) => row.format)
      };
    },

    async getDeck(id) {
      const { rows } = await pool.query(`${DECK_SELECT} WHERE p.id = $1`, [id]);
      if (!rows[0]) return null;
      const { rows: entryRows } = await pool.query(
        `SELECT jsonb_build_object(
           'card', CASE
                     WHEN c.data IS NOT NULL AND c.data != '{}'::jsonb THEN c.data
                     ELSE jsonb_build_object(
                       'id', c.scryfall_id, 'name', c.name, 'mana_cost', c.mana_cost,
                       'cmc', c.cmc, 'type_line', c.type_line,
                       'color_identity', c.color_identity, 'image_uris', c.image_uris,
                       'prices', c.prices, 'legalities', c.legalities
                     )
                   END,
           'quantity', pc.quantity,
           'zone', pc.zone
         ) AS entry
         FROM published_deck_cards pc
         JOIN cards c ON c.scryfall_id = pc.card_id
         WHERE pc.published_deck_id = $1
         ORDER BY pc.zone, c.name`,
        [id]
      );
      const entries = entryRows.map((row) => row.entry);
      return { ...mapRow(rows[0]), entries, summary: summarizeEntries(entries) };
    },

    createDeck({ id, authorId, sourceDeckId, title, description, format, tags, entries }) {
      return inTransaction(async (client) => {
        await client.query(
          `INSERT INTO published_decks
             (id, author_id, source_deck_id, title, description, format, tags)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [id, authorId, sourceDeckId, title, description, format, tags]
        );
        await replaceEntries(client, id, entries);
      });
    },

    updateDeck(id, { title, description, tags, format, entries }) {
      return inTransaction(async (client) => {
        await client.query(
          `UPDATE published_decks
           SET title = $2, description = $3, tags = $4, format = COALESCE($5, format), updated_at = NOW()
           WHERE id = $1`,
          [id, title, description, tags, format ?? null]
        );
        if (entries) await replaceEntries(client, id, entries);
      });
    },

    async deleteDeck(id) {
      await pool.query('DELETE FROM published_decks WHERE id = $1', [id]);
    },

    async getRatingStats(deckId, userId) {
      const [{ rows: spread }, { rows: mine }] = await Promise.all([
        pool.query(
          `SELECT stars, COUNT(*)::int AS count
           FROM deck_ratings WHERE published_deck_id = $1 GROUP BY stars`,
          [deckId]
        ),
        userId
          ? pool.query(
              'SELECT stars FROM deck_ratings WHERE published_deck_id = $1 AND user_id = $2',
              [deckId, userId]
            )
          : Promise.resolve({ rows: [] })
      ]);
      const breakdown = [0, 0, 0, 0, 0];
      spread.forEach((row) => {
        breakdown[row.stars - 1] = row.count;
      });
      return { breakdown, mine: mine[0]?.stars ?? null };
    },

    async setRating(deckId, userId, stars) {
      await pool.query(
        `INSERT INTO deck_ratings (published_deck_id, user_id, stars)
         VALUES ($1, $2, $3)
         ON CONFLICT (published_deck_id, user_id)
         DO UPDATE SET stars = EXCLUDED.stars, updated_at = NOW()`,
        [deckId, userId, stars]
      );
    },

    async removeRating(deckId, userId) {
      await pool.query(
        'DELETE FROM deck_ratings WHERE published_deck_id = $1 AND user_id = $2',
        [deckId, userId]
      );
    },

    async listComments(deckId) {
      const { rows } = await pool.query(
        `SELECT c.id, c.body, c.created_at, c.user_id, u.display_name,
                COUNT(*) OVER()::int AS total
         FROM deck_comments c
         JOIN users u ON u.id = c.user_id
         WHERE c.published_deck_id = $1
         ORDER BY c.created_at DESC
         LIMIT ${MAX_COMMENTS}`,
        [deckId]
      );
      return {
        items: rows.map((row) => ({
          id: row.id,
          body: row.body,
          createdAt: row.created_at,
          authorId: row.user_id,
          authorName: row.display_name
        })),
        total: rows[0]?.total ?? 0
      };
    },

    async addComment({ id, deckId, userId, body, authorName }) {
      const { rows } = await pool.query(
        `INSERT INTO deck_comments (id, published_deck_id, user_id, body)
         VALUES ($1, $2, $3, $4) RETURNING created_at`,
        [id, deckId, userId, body]
      );
      return { id, body, createdAt: rows[0].created_at, authorId: userId, authorName };
    },

    async getComment(deckId, commentId) {
      const { rows } = await pool.query(
        'SELECT id, user_id FROM deck_comments WHERE id = $1 AND published_deck_id = $2',
        [commentId, deckId]
      );
      return rows[0] ? { id: rows[0].id, authorId: rows[0].user_id } : null;
    },

    async deleteComment(commentId) {
      await pool.query('DELETE FROM deck_comments WHERE id = $1', [commentId]);
    }
  };
}

// ============================================================================
// JSON FILE STORE (used when DATABASE_URL is not configured)
// ============================================================================
function createFileStore(filePath, initialData = null) {
  let memoryData = initialData;
  const read = () => {
    if (memoryData) return memoryData;
    try {
      return {
        profiles: [], sessions: [], decks: [], ratings: [], comments: [],
        ...JSON.parse(fs.readFileSync(filePath, 'utf-8'))
      };
    } catch (error) {
      if (error.code === 'ENOENT') return { profiles: [], sessions: [], decks: [], ratings: [], comments: [] };
      throw error;
    }
  };
  const write = (data) => {
    if (memoryData) {
      memoryData = data;
      return;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  };

  const profileName = (data, id) =>
    data.profiles.find((profile) => profile.id === id)?.displayName || 'Unknown player';

  const ratingStats = (data, deckId) => {
    const ratings = data.ratings.filter((rating) => rating.deckId === deckId);
    return { count: ratings.length, sum: ratings.reduce((sum, rating) => sum + rating.stars, 0) };
  };

  const toRow = (data, deck) => {
    const stats = ratingStats(data, deck.id);
    return {
      id: deck.id,
      authorId: deck.authorId,
      authorName: profileName(data, deck.authorId),
      sourceDeckId: deck.sourceDeckId,
      title: deck.title,
      description: deck.description,
      format: deck.format,
      tags: deck.tags,
      createdAt: deck.createdAt,
      updatedAt: deck.updatedAt,
      ratingCount: stats.count,
      ratingSum: stats.sum,
      commentCount: data.comments.filter((comment) => comment.deckId === deck.id).length,
      summary: summarizeEntries(deck.entries)
    };
  };

  const matches = (data, deck, q) => {
    const needle = q.toLowerCase();
    return (
      deck.title.toLowerCase().includes(needle) ||
      deck.description.toLowerCase().includes(needle) ||
      profileName(data, deck.authorId).toLowerCase().includes(needle) ||
      deck.tags.includes(needle) ||
      deck.entries.some((entry) => entry.card.name.toLowerCase().includes(needle))
    );
  };

  return {
    async createGoogleSession({ googleId, displayName, tokenHash, expiresAt }) {
      const data = read();
      let profile = data.profiles.find((item) => item.provider === 'google' && item.providerId === googleId);
      if (!profile) {
        profile = { id: crypto.randomUUID(), provider: 'google', providerId: googleId, createdAt: new Date().toISOString() };
        data.profiles.push(profile);
      }
      profile.displayName = displayName;
      data.sessions = data.sessions.filter((session) => Date.parse(session.expiresAt) > Date.now());
      data.sessions.push({ tokenHash, userId: profile.id, expiresAt: expiresAt.toISOString() });
      write(data);
      return { id: profile.id, displayName };
    },

    async findProfileByTokenHash(tokenHash) {
      const data = read();
      const session = data.sessions.find((item) => item.tokenHash === tokenHash && Date.parse(item.expiresAt) > Date.now());
      const profile = session && data.profiles.find((item) => item.id === session.userId && item.provider === 'google');
      return profile ? { id: profile.id, displayName: profile.displayName } : null;
    },

    async deleteSession(tokenHash) {
      const data = read();
      data.sessions = data.sessions.filter((session) => session.tokenHash !== tokenHash);
      write(data);
    },

    async listDecks({ q, card, format, sort, page, pageSize, authorId }) {
      const data = read();
      const filtered = data.decks
        .filter((deck) => !format || deck.format === format)
        .filter((deck) => !authorId || deck.authorId === authorId)
        .filter((deck) => !card || deck.entries.some((entry) => entry.card.name.toLowerCase() === card.toLowerCase()))
        .filter((deck) => !q || matches(data, deck, q))
        .map((deck) => toRow(data, deck))
        .sort(deckSorters[sort]);

      const formatCounts = {};
      data.decks.forEach((deck) => {
        formatCounts[deck.format] = (formatCounts[deck.format] || 0) + 1;
      });
      const formats = Object.keys(formatCounts).sort(
        (a, b) => formatCounts[b] - formatCounts[a] || a.localeCompare(b)
      );

      return {
        items: filtered.slice((page - 1) * pageSize, page * pageSize),
        total: filtered.length,
        formats
      };
    },

    async getDeck(id) {
      const data = read();
      const deck = data.decks.find((item) => item.id === id);
      return deck ? { ...toRow(data, deck), entries: deck.entries } : null;
    },

    async createDeck({ id, authorId, sourceDeckId, title, description, format, tags, entries }) {
      const data = read();
      const now = new Date().toISOString();
      data.decks.push({
        id, authorId, sourceDeckId, title, description, format, tags, entries,
        createdAt: now, updatedAt: now
      });
      write(data);
    },

    async updateDeck(id, { title, description, tags, format, entries }) {
      const data = read();
      const deck = data.decks.find((item) => item.id === id);
      Object.assign(deck, {
        title, description, tags,
        ...(format ? { format } : {}),
        ...(entries ? { entries } : {}),
        updatedAt: new Date().toISOString()
      });
      write(data);
    },

    async deleteDeck(id) {
      const data = read();
      data.decks = data.decks.filter((deck) => deck.id !== id);
      data.ratings = data.ratings.filter((rating) => rating.deckId !== id);
      data.comments = data.comments.filter((comment) => comment.deckId !== id);
      write(data);
    },

    async getRatingStats(deckId, userId) {
      const data = read();
      const breakdown = [0, 0, 0, 0, 0];
      let mine = null;
      for (const rating of data.ratings) {
        if (rating.deckId !== deckId) continue;
        breakdown[rating.stars - 1] += 1;
        if (rating.userId === userId) mine = rating.stars;
      }
      return { breakdown, mine };
    },

    async setRating(deckId, userId, stars) {
      const data = read();
      const existing = data.ratings.find(
        (rating) => rating.deckId === deckId && rating.userId === userId
      );
      if (existing) existing.stars = stars;
      else data.ratings.push({ deckId, userId, stars, createdAt: new Date().toISOString() });
      write(data);
    },

    async removeRating(deckId, userId) {
      const data = read();
      data.ratings = data.ratings.filter(
        (rating) => !(rating.deckId === deckId && rating.userId === userId)
      );
      write(data);
    },

    async listComments(deckId) {
      const data = read();
      const all = data.comments
        .filter((comment) => comment.deckId === deckId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return {
        items: all.slice(0, MAX_COMMENTS).map((comment) => ({
          id: comment.id,
          body: comment.body,
          createdAt: comment.createdAt,
          authorId: comment.userId,
          authorName: profileName(data, comment.userId)
        })),
        total: all.length
      };
    },

    async addComment({ id, deckId, userId, body, authorName }) {
      const data = read();
      const createdAt = new Date().toISOString();
      if (memoryData && !data.profiles.some((profile) => profile.id === userId)) {
        data.profiles.push({ id: userId, displayName: authorName });
      }
      data.comments.push({ id, deckId, userId, body, createdAt });
      write(data);
      return { id, body, createdAt, authorId: userId, authorName };
    },

    async getComment(deckId, commentId) {
      const comment = read().comments.find(
        (item) => item.id === commentId && item.deckId === deckId
      );
      return comment ? { id: comment.id, authorId: comment.userId } : null;
    },

    async deleteComment(commentId) {
      const data = read();
      data.comments = data.comments.filter((comment) => comment.id !== commentId);
      write(data);
    }
  };
}

function withMockCommunity(store, mockStore, mockIds) {
  const forDeck = (id) => mockIds.has(id) ? mockStore : store;
  return {
    ...store,
    async listDecks(query) {
      const limit = query.page * query.pageSize;
      const [real, mock] = await Promise.all([
        store.listDecks({ ...query, page: 1, pageSize: limit }),
        mockStore.listDecks({ ...query, page: 1, pageSize: limit })
      ]);
      return {
        items: [...real.items, ...mock.items].sort(deckSorters[query.sort])
          .slice((query.page - 1) * query.pageSize, limit),
        total: real.total + mock.total,
        formats: [...new Set([...real.formats, ...mock.formats])]
      };
    },
    getDeck: (id) => forDeck(id).getDeck(id),
    getRatingStats: (id, userId) => forDeck(id).getRatingStats(id, userId),
    setRating: (id, userId, stars) => forDeck(id).setRating(id, userId, stars),
    removeRating: (id, userId) => forDeck(id).removeRating(id, userId),
    listComments: (id) => forDeck(id).listComments(id),
    addComment: (comment) => forDeck(comment.deckId).addComment(comment),
    getComment: (id, commentId) => forDeck(id).getComment(id, commentId),
    deleteComment: (commentId, deckId) => forDeck(deckId).deleteComment(commentId)
  };
}

// ============================================================================
// ROUTES
// ============================================================================
function createLimiter({ windowMs, max }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) {
      for (const [k, times] of hits) {
        if (times.every((time) => now - time >= windowMs)) hits.delete(k);
      }
    }
    return true;
  };
}

/**
 * @param app Express application
 * @param ctx.getPool          () => pg Pool | null (null when running on the JSON fallback)
 * @param ctx.isDbReady        () => boolean
 * @param ctx.dataDir          directory for the JSON fallback store
 * @param ctx.loadSourceDeck   async (deckId) => { id, name, format, entries } | null
 * @param ctx.buildValidation  deck => validation report
 * @param ctx.buildAnalytics   deck => analytics report
 * @param ctx.buildArenaExport deck => Arena decklist text
 */
export function registerCommunityRoutes(app, ctx) {
  const fileStore = createFileStore(path.join(ctx.dataDir, 'community.json'));
  const mockEnabled = process.env.MOCK && !['0', 'false'].includes(process.env.MOCK.toLowerCase());
  const mockData = mockEnabled ? createCommunityMockData() : null;
  const mockStore = mockData ? createFileStore(null, mockData) : null;
  const mockIds = new Set(mockData?.decks.map((deck) => deck.id));
  let pgStore = null;
  let pgStorePool = null;

  const getStore = () => {
    const pool = ctx.getPool();
    let store = fileStore;
    if (pool && ctx.isDbReady()) {
      if (pgStorePool !== pool) {
        pgStore = createPostgresStore(pool);
        pgStorePool = pool;
      }
      store = pgStore;
    }
    return mockStore ? withMockCommunity(store, mockStore, mockIds) : store;
  };

  const writeLimiter = createLimiter({ windowMs: 60_000, max: 40 });
  const clientIp = (req) =>
    String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
      .split(',')[0].trim();

  const router = express.Router();

  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      console.error(`Community route failed (${req.method} ${req.originalUrl}):`, error);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  };

  const cookie = (req, name) => {
    const part = (req.headers.cookie || '').split(';').map((item) => item.trim())
      .find((item) => item.startsWith(`${name}=`));
    return part ? part.slice(name.length + 1) : '';
  };
  const authConfig = () => {
    const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, AUTH_SESSION_SECRET } = process.env;
    if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI || !AUTH_SESSION_SECRET || AUTH_SESSION_SECRET.length < 32) return null;
    let redirect;
    try {
      redirect = new URL(GOOGLE_REDIRECT_URI);
    } catch {
      return null;
    }
    if (redirect.protocol !== 'https:' && !(redirect.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(redirect.hostname))) return null;
    return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, redirectUri: redirect.href, secret: AUTH_SESSION_SECRET, secure: redirect.protocol === 'https:' };
  };
  const frontUrl = () => new URL((process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim());
  const signState = (payload, secret) => {
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${crypto.createHmac('sha256', secret).update(encoded).digest('base64url')}`;
  };
  const verifyState = (value, secret) => {
    const [encoded, signature, extra] = value.split('.');
    if (!encoded || !signature || extra) return null;
    const expected = crypto.createHmac('sha256', secret).update(encoded).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    try {
      const state = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
      return state.expiresAt > Date.now() ? state : null;
    } catch {
      return null;
    }
  };
  const stateCookie = (config) => ({ httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/api/community/auth', maxAge: 10 * 60_000 });
  const sessionCookie = (config) => ({ httpOnly: true, secure: config.secure, sameSite: config.secure ? 'none' : 'lax', path: '/api', maxAge: 30 * 24 * 60 * 60_000 });

  // Only server-issued Google sessions are accepted; legacy guest tokens cannot authenticate.
  const sessionMiddleware = async (req, res, next) => {
    try {
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin) {
        const origins = (process.env.FRONTEND_URL || 'http://localhost:5173,http://127.0.0.1:5173')
          .split(',').map((origin) => origin.trim());
        const config = authConfig();
        if (config) origins.push(new URL(config.redirectUri).origin);
        if (!origins.includes(req.headers.origin)) throw new HttpError(403, 'Origin not allowed.');
      }
      const token = cookie(req, 'arcane_session');
      req.sessionHash = /^[a-f0-9]{64}$/.test(token) ? hashToken(token) : null;
      req.profile = req.sessionHash ? await getStore().findProfileByTokenHash(req.sessionHash) : null;
      if (token && !req.profile) {
        const config = authConfig();
        if (config) {
          res.clearCookie('arcane_session', sessionCookie(config));
          res.clearCookie('arcane_session', { ...sessionCookie(config), path: '/api/community' });
        }
      }
      if (req.baseUrl === '/api/decks' && !req.profile && (token || req.headers['x-deck-authenticated'])) {
        return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
      }
      next();
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error('Community auth lookup failed:', error);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  };
  router.use(sessionMiddleware);
  app.use('/api/decks', sessionMiddleware);

  const requireProfile = (req) => {
    if (!req.profile) throw new HttpError(401, 'Sign in with Google to take part.');
    return req.profile;
  };

  const throttle = (req) => {
    const key = req.profile?.id || clientIp(req);
    if (!writeLimiter(key)) throw new HttpError(429, 'You are doing that too quickly. Please wait a moment.');
  };

  const loadDeckOr404 = async (id) => {
    const deck = await getStore().getDeck(parseId(id));
    if (!deck) throw new HttpError(404, 'Deck not found.');
    return deck;
  };

  const ratingPayload = async (deck, viewerId) => {
    const { breakdown, mine } = await getStore().getRatingStats(deck.id, viewerId);
    return {
      ...ratingSummary({ sum: deck.ratingSum, count: deck.ratingCount }),
      breakdown,
      mine
    };
  };

  const refreshedRating = async (deckId, viewerId) =>
    ratingPayload(await loadDeckOr404(deckId), viewerId);

  const loadSnapshot = async (sourceDeckId, profile) => {
    const source = await ctx.loadSourceDeck(parseId(sourceDeckId), profile);
    if (!source) throw new HttpError(404, 'The deck you tried to share no longer exists.');
    const entries = (source.entries || []).filter(
      (entry) => entry.card?.id && entry.card?.name && entry.quantity > 0
    );
    if (!entries.some((entry) => entry.zone !== 'sideboard')) {
      throw new HttpError(400, 'Add some cards to this deck before sharing it.');
    }
    return { source, entries };
  };

  // --- Google sign-in ------------------------------------------------------
  router.get('/auth/config', handle(async (_req, res) => {
    res.json({ configured: Boolean(authConfig()) });
  }));

  router.get('/auth/google', handle(async (req, res) => {
    const config = authConfig();
    if (!config) throw new HttpError(503, 'Google sign-in is not configured on the server.');
    if (!writeLimiter(clientIp(req))) throw new HttpError(429, 'Too many sign-in attempts. Try again later.');
    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(32).toString('base64url');
    res.cookie('arcane_oauth', signState({ state, verifier, expiresAt: Date.now() + 10 * 60_000 }, config.secret), stateCookie(config));
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: 'openid profile',
      state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256'
    }).toString();
    res.redirect(url.href);
  }));

  router.get('/auth/google/callback', handle(async (req, res) => {
    const config = authConfig();
    if (!config) throw new HttpError(503, 'Google sign-in is not configured on the server.');
    const state = verifyState(cookie(req, 'arcane_oauth'), config.secret);
    res.clearCookie('arcane_oauth', stateCookie(config));
    if (!state || typeof req.query.state !== 'string' || state.state !== req.query.state) {
      throw new HttpError(400, 'Google sign-in expired or was cancelled. Please try again.');
    }
    if (req.query.error) {
      const target = frontUrl();
      target.searchParams.set('signin', 'cancelled');
      target.hash = '/community';
      return res.redirect(target.href);
    }
    if (typeof req.query.code !== 'string') throw new HttpError(400, 'Google did not provide a sign-in code.');
    const googleFetch = ctx.googleFetch || fetch;
    const tokenResponse = await googleFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: req.query.code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: state.verifier
      })
    });
    if (!tokenResponse.ok) throw new HttpError(502, 'Google sign-in failed. Please try again.');
    const tokenData = await tokenResponse.json();
    if (typeof tokenData.access_token !== 'string') throw new HttpError(502, 'Google did not return an access token.');
    const userResponse = await googleFetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });
    if (!userResponse.ok) throw new HttpError(502, 'Could not retrieve your Google profile.');
    const google = await userResponse.json();
    const displayName = cleanLine(google.name).slice(0, 120);
    if (typeof google.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(google.sub) || !displayName) {
      throw new HttpError(502, 'Google did not return a valid account name.');
    }
    const token = crypto.randomBytes(32).toString('hex');
    await getStore().createGoogleSession({
      googleId: google.sub,
      displayName,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000)
    });
    res.cookie('arcane_session', token, sessionCookie(config));
    const target = frontUrl();
    target.hash = '/community';
    res.redirect(target.href);
  }));

  router.get('/profile', handle(async (req, res) => {
    const config = authConfig();
    if (req.profile && config) {
      res.clearCookie('arcane_session', { ...sessionCookie(config), path: '/api/community' });
      res.cookie('arcane_session', cookie(req, 'arcane_session'), sessionCookie(config));
    }
    res.json({ user: req.profile });
  }));

  router.post('/auth/logout', handle(async (req, res) => {
    if (req.sessionHash) await getStore().deleteSession(req.sessionHash);
    const config = authConfig();
    if (config) {
      res.clearCookie('arcane_session', sessionCookie(config));
      res.clearCookie('arcane_session', { ...sessionCookie(config), path: '/api/community' });
    }
    res.status(204).end();
  }));

  // --- Deck listing ----------------------------------------------------------
  router.get('/decks', handle(async (req, res) => {
    const query = parseListQuery(req.query);
    if (query.mine) requireProfile(req);

    const { items, total, formats } = await getStore().listDecks({
      ...query,
      authorId: query.mine ? req.profile.id : null
    });
    res.json({
      decks: items.map((row) => presentDeckRow(row, req.profile?.id)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      pages: Math.max(1, Math.ceil(total / query.pageSize)),
      formats
    });
  }));

  router.post('/decks', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const title = parseTitle(req.body?.title);
    const description = parseDescription(req.body?.description);
    const tags = parseTags(req.body?.tags);
    const { source, entries } = await loadSnapshot(req.body?.sourceDeckId, profile);

    const id = crypto.randomUUID();
    await getStore().createDeck({
      id,
      authorId: profile.id,
      sourceDeckId: source.id,
      title,
      description,
      format: source.format || 'commander',
      tags,
      entries
    });
    res.status(201).json({ id });
  }));

  // --- Deck detail -----------------------------------------------------------
  router.get('/decks/:id', handle(async (req, res) => {
    const deck = await loadDeckOr404(req.params.id);
    const viewerId = req.profile?.id;
    const view = { format: deck.format, entries: deck.entries };

    res.json({
      deck: {
        ...presentDeckRow(deck, viewerId),
        sourceAvailable: Boolean(deck.sourceDeckId),
        entries: deck.entries
      },
      rating: await ratingPayload(deck, viewerId),
      validation: ctx.buildValidation(view),
      analytics: ctx.buildAnalytics(view),
      arenaExport: ctx.buildArenaExport(view)
    });
  }));

  router.patch('/decks/:id', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const deck = await loadDeckOr404(req.params.id);
    if (deck.authorId !== profile.id) throw new HttpError(403, 'Only the author can edit this post.');

    const body = req.body || {};
    const update = {
      title: body.title === undefined ? deck.title : parseTitle(body.title),
      description: body.description === undefined ? deck.description : parseDescription(body.description),
      tags: body.tags === undefined ? deck.tags : parseTags(body.tags)
    };

    if (body.refreshCards === true) {
      if (!deck.sourceDeckId) throw new HttpError(409, 'The original deck was deleted, so it cannot be refreshed.');
      const { source, entries } = await loadSnapshot(deck.sourceDeckId, profile);
      update.entries = entries;
      update.format = source.format || deck.format;
    }

    await getStore().updateDeck(deck.id, update);
    res.json({ id: deck.id });
  }));

  router.delete('/decks/:id', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const deck = await loadDeckOr404(req.params.id);
    if (deck.authorId !== profile.id) throw new HttpError(403, 'Only the author can delete this post.');
    await getStore().deleteDeck(deck.id);
    res.status(204).end();
  }));

  // --- Ratings ---------------------------------------------------------------
  router.put('/decks/:id/rating', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const stars = parseStars(req.body?.stars);
    const deck = await loadDeckOr404(req.params.id);
    if (deck.authorId === profile.id) throw new HttpError(403, 'You cannot rate your own deck.');
    await getStore().setRating(deck.id, profile.id, stars);
    res.json({ rating: await refreshedRating(deck.id, profile.id) });
  }));

  router.delete('/decks/:id/rating', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const deck = await loadDeckOr404(req.params.id);
    await getStore().removeRating(deck.id, profile.id);
    res.json({ rating: await refreshedRating(deck.id, profile.id) });
  }));

  // --- Comments --------------------------------------------------------------
  router.get('/decks/:id/comments', handle(async (req, res) => {
    const deck = await loadDeckOr404(req.params.id);
    const { items, total } = await getStore().listComments(deck.id);
    res.json({
      comments: items.map((comment) => presentComment(comment, deck, req.profile?.id)),
      total
    });
  }));

  router.post('/decks/:id/comments', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const body = parseComment(req.body?.body);
    const deck = await loadDeckOr404(req.params.id);
    const comment = await getStore().addComment({
      id: crypto.randomUUID(),
      deckId: deck.id,
      userId: profile.id,
      authorName: profile.displayName,
      body
    });
    res.status(201).json({ comment: presentComment(comment, deck, profile.id) });
  }));

  router.delete('/decks/:id/comments/:commentId', handle(async (req, res) => {
    const profile = requireProfile(req);
    throttle(req);
    const deck = await loadDeckOr404(req.params.id);
    const comment = await getStore().getComment(deck.id, parseId(req.params.commentId));
    if (!comment) throw new HttpError(404, 'Comment not found.');
    if (comment.authorId !== profile.id && deck.authorId !== profile.id) {
      throw new HttpError(403, 'You can only delete your own comments.');
    }
    await getStore().deleteComment(comment.id, deck.id);
    res.status(204).end();
  }));

  app.use('/api/community', router);
  return { getDeck: (id) => getStore().getDeck(id) };
}
