import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Layers,
  MessageSquare,
  Pencil,
  Search,
  Share2,
  Star,
  Trash2,
  Users,
  XCircle
} from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis
} from 'recharts';
import { apiUrl } from './api';
import { ManaCostBadges, getPrimaryCategory } from './cardUtils.jsx';
import { Modal } from './Modal.jsx';
import './community.css';

// ============================================================================
// Client helpers: routing, identity and API access.
// All business rules live on the server; this file only renders and relays.
// ============================================================================
const LIMITS = { title: 100, description: 5000, comment: 1000, tags: 8 };

export function parseRoute(hash) {
  const parts = String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'deck' && parts[1]) {
    try {
      return { view: 'builder', deckId: decodeURIComponent(parts[1]) };
    } catch {
      return { view: 'builder' };
    }
  }
  if (parts[0] !== 'community') return { view: 'builder' };
  if (parts[1] === 'deck' && parts[2]) {
    try {
      return { view: 'deck', id: decodeURIComponent(parts[2]) };
    } catch {
      return { view: 'browse' };
    }
  }
  return { view: 'browse' };
}

export async function communityFetch(path, { method = 'GET', body, profile, signal } = {}) {
  const response = await fetch(apiUrl(path), {
    method,
    signal,
    credentials: 'include',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (response.status === 401 && profile) {
    window.dispatchEvent(new Event('arcane-profile-expired'));
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}

const isAbort = (error) => error?.name === 'AbortError';

const RELATIVE = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function timeAgo(iso) {
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const steps = [
    ['year', 31536000], ['month', 2592000], ['week', 604800],
    ['day', 86400], ['hour', 3600], ['minute', 60]
  ];
  for (const [unit, size] of steps) {
    if (Math.abs(seconds) >= size) return RELATIVE.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}

const COLOR_HEX = {
  W: { bg: '#f3efd2', fg: '#3b3720' },
  U: { bg: '#2f84c6', fg: '#fff' },
  B: { bg: '#3a3338', fg: '#e6e0e3' },
  R: { bg: '#d4503f', fg: '#fff' },
  G: { bg: '#2c8a57', fg: '#fff' }
};

const FORMAT_LABEL = (format) => String(format || '').replace(/^./, (c) => c.toUpperCase());

// ============================================================================
// Small presentational pieces
// ============================================================================
function ColorPips({ colors }) {
  if (!colors?.length) {
    return <span className="cm-pip" style={{ background: '#8f98a0', color: '#14181c' }} title="Colorless">C</span>;
  }
  return (
    <span className="cm-pips" aria-label={`Colors: ${colors.join('')}`}>
      {colors.map((color) => (
        <span
          key={color}
          className="cm-pip"
          style={{ background: COLOR_HEX[color]?.bg, color: COLOR_HEX[color]?.fg }}
        >
          {color}
        </span>
      ))}
    </span>
  );
}

function StarsDisplay({ value }) {
  return (
    <span
      className="cm-stars"
      style={{ '--fill': `${Math.max(0, Math.min(5, value)) * 20}%` }}
      role="img"
      aria-label={`${value} out of 5 stars`}
    >
      ★★★★★
    </span>
  );
}

function RatingInline({ rating }) {
  if (!rating.count) return <span className="cm-muted">No ratings yet</span>;
  return (
    <span className="cm-rating-inline">
      <StarsDisplay value={rating.average} />
      <strong>{rating.average.toFixed(1)}</strong>
      <span className="cm-muted">({rating.count})</span>
    </span>
  );
}

function Avatar({ name }) {
  return <span className="cm-avatar" aria-hidden="true">{String(name).slice(0, 1).toUpperCase()}</span>;
}

function Spinner({ label = 'Loading' }) {
  return <div className="cm-spinner" role="status" aria-label={label} />;
}

export function ConfirmModal({ title, message, confirmLabel, busy, error, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <p className="cm-modal-text">{message}</p>
      {error && <p className="cm-error" role="alert">{error}</p>}
      <div className="cm-modal-actions">
        <button type="button" className="cm-btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="cm-btn cm-btn-danger" onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

function CardLightbox({ card, index, total, onNavigate, onClose }) {
  const faces = card.card_faces?.filter((face) => face.image_uris) || [];
  const images = faces.length > 1
    ? faces.map((face) => face.image_uris.normal)
    : [card.image_uris?.normal || faces[0]?.image_uris?.normal].filter(Boolean);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        onNavigate(event.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onNavigate]);

  return (
    <Modal title={card.name} onClose={onClose} size="xl">
      <div className="cm-lightbox">
        <button
          type="button"
          className="cm-lightbox-nav"
          onClick={() => onNavigate(-1)}
          disabled={total < 2}
          aria-label="Previous card"
          title="Previous card"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="cm-lightbox-content">
          {images.length > 0 ? (
            images.map((src) => <img key={src} src={src} alt={card.name} />)
          ) : (
            <p className="cm-muted">No image available for this card.</p>
          )}
          <div className="cm-lightbox-meta">
            <p><strong>{card.name}</strong></p>
            {card.mana_cost && <ManaCostBadges manaCost={card.mana_cost} size="md" />}
            <p className="cm-muted">{card.type_line}</p>
            {card.oracle_text && <p className="cm-oracle">{card.oracle_text}</p>}
          </div>
        </div>
        <button
          type="button"
          className="cm-lightbox-nav"
          onClick={() => onNavigate(1)}
          disabled={total < 2}
          aria-label="Next card"
          title="Next card"
        >
          <ChevronRight className="w-5 h-5" />
        </button>
        <p className="cm-lightbox-position" aria-live="polite">
          {index + 1} / {total}
        </p>
      </div>
    </Modal>
  );
}

// ============================================================================
// Identity + post dialogs
// ============================================================================
export function SignInModal({ onClose }) {
  const [configured, setConfigured] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    communityFetch('/api/community/auth/config', { signal: controller.signal })
      .then((result) => setConfigured(result.configured))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err.status === 404
            ? 'The API does not support Google sign-in yet. Restart the backend and try again.'
            : err.message);
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <Modal title="Sign in to join" onClose={onClose} size="sm">
      <div className="cm-form">
        <p className="cm-modal-text">
          Sign in with Google to share, rate and comment. Your Google account name will appear on your posts.
        </p>
        {configured === false && <p className="cm-error" role="alert">Google sign-in is not configured on the server. Check the OAuth settings in .env and restart the backend.</p>}
        {error && <p className="cm-error" role="alert">{error}</p>}
        <div className="cm-modal-actions">
          <button type="button" className="cm-btn" onClick={onClose}>Not now</button>
          {configured && <a className="cm-btn cm-btn-primary" href={apiUrl('/api/community/auth/google')}>Continue with Google</a>}
        </div>
      </div>
    </Modal>
  );
}

export function PostDeckModal({ decks, activeDeckId, editing, profile, onClose, onSaved }) {
  const isEdit = Boolean(editing);
  const [sourceId, setSourceId] = useState(
    decks.some((deck) => deck.id === activeDeckId) ? activeDeckId : decks[0]?.id || ''
  );
  const sourceDeck = decks.find((deck) => deck.id === sourceId);
  const [title, setTitle] = useState(editing?.title ?? sourceDeck?.name ?? '');
  const [titleTouched, setTitleTouched] = useState(isEdit);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [tagText, setTagText] = useState(editing ? editing.tags.join(', ') : '');
  const [refreshCards, setRefreshCards] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const tags = useMemo(
    () => [...new Set(tagText.split(',').map((tag) => tag.trim().replace(/^#+/, '').toLowerCase()).filter(Boolean))],
    [tagText]
  );
  const cardCount = (sourceDeck?.entries || [])
    .filter((entry) => entry.zone !== 'sideboard')
    .reduce((sum, entry) => sum + entry.quantity, 0);
  const emptyDeck = !isEdit && cardCount === 0;

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (isEdit) {
        await communityFetch(`/api/community/decks/${encodeURIComponent(editing.id)}`, {
          method: 'PATCH',
          profile,
          body: { title, description, tags, refreshCards }
        });
        onSaved(editing.id, true);
      } else {
        const { id } = await communityFetch('/api/community/decks', {
          method: 'POST',
          profile,
          body: { sourceDeckId: sourceId, title, description, tags }
        });
        onSaved(id, false);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal title={isEdit ? 'Edit your post' : 'Share a deck'} onClose={onClose} size="lg">
      <form onSubmit={submit} className="cm-form">
        {!isEdit && (
          <label className="cm-field">
            <span>Deck to share</span>
            <select
              className="cm-input"
              value={sourceId}
              onChange={(event) => {
                setSourceId(event.target.value);
                if (!titleTouched) {
                  setTitle(decks.find((deck) => deck.id === event.target.value)?.name || '');
                }
              }}
            >
              {decks.map((deck) => (
                <option key={deck.id} value={deck.id}>{deck.name} ({FORMAT_LABEL(deck.format)})</option>
              ))}
            </select>
            <small className={emptyDeck ? 'cm-error-text' : 'cm-hint'}>
              {emptyDeck
                ? 'This deck has no cards yet — add some in the builder first.'
                : `${cardCount} cards. A snapshot is shared; later edits in the builder won't change your post.`}
            </small>
          </label>
        )}

        <label className="cm-field">
          <span>Title</span>
          <input
            className="cm-input"
            value={title}
            maxLength={LIMITS.title}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleTouched(true);
            }}
            placeholder="Give your deck a memorable name"
            required
          />
        </label>

        <label className="cm-field">
          <span>
            Description
            <em className="cm-counter">{description.length}/{LIMITS.description}</em>
          </span>
          <textarea
            className="cm-input cm-textarea"
            rows={6}
            value={description}
            maxLength={LIMITS.description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What does the deck do? How do you pilot it? Key combos, matchups, budget notes…"
          />
        </label>

        <label className="cm-field">
          <span>Tags</span>
          <input
            className="cm-input"
            value={tagText}
            onChange={(event) => setTagText(event.target.value)}
            placeholder="combo, budget, spellslinger"
          />
          <small className="cm-hint">
            Comma separated, up to {LIMITS.tags}.
          </small>
          {tags.length > 0 && (
            <span className="cm-tags">
              {tags.map((tag) => <span key={tag} className="cm-tag">#{tag}</span>)}
            </span>
          )}
        </label>

        {isEdit && (
          <label className="cm-check">
            <input
              type="checkbox"
              checked={refreshCards}
              disabled={!editing.sourceAvailable}
              onChange={(event) => setRefreshCards(event.target.checked)}
            />
            <span>
              Update the card list from my current deck in the builder
              {!editing.sourceAvailable && <small className="cm-hint"> (original deck no longer exists)</small>}
            </span>
          </label>
        )}

        {error && <p className="cm-error" role="alert">{error}</p>}

        <div className="cm-modal-actions">
          <button type="button" className="cm-btn" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            className="cm-btn cm-btn-primary"
            disabled={busy || emptyDeck || title.trim().length < 3 || tags.length > LIMITS.tags}
          >
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Publish deck'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ============================================================================
// Browse page
// ============================================================================
const SORT_OPTIONS = [
  { value: 'recent', label: 'Newest' },
  { value: 'top', label: 'Top rated' },
  { value: 'discussed', label: 'Most discussed' }
];

const DEFAULT_FILTERS = { q: '', format: '', sort: 'recent', page: 1, mine: false };
let rememberedFilters = DEFAULT_FILTERS;

function DeckCard({ deck }) {
  return (
    <a className="cm-deck-card" href={`#/community/deck/${encodeURIComponent(deck.id)}`}>
      <div className="cm-cover">
        {deck.coverImage ? (
          <img
            src={deck.coverImage}
            alt=""
            loading="lazy"
            onError={(event) => {
              event.currentTarget.style.display = 'none';
            }}
          />
        ) : (
          <Layers className="w-8 h-8" />
        )}
        <span className="cm-badge">{FORMAT_LABEL(deck.format)}</span>
        {deck.isOwner && <span className="cm-badge cm-badge-own">Yours</span>}
      </div>
      <div className="cm-card-body">
        <h3 className="cm-card-title">{deck.title}</h3>
        <p className="cm-meta">
          by <strong>{deck.author.displayName}</strong> · {timeAgo(deck.createdAt)}
          {deck.commanderName && <> · {deck.commanderName}</>}
        </p>
        <div className="cm-row">
          <ColorPips colors={deck.colors} />
          <RatingInline rating={deck.rating} />
        </div>
        <p className="cm-desc">{deck.description || 'No description provided.'}</p>
        {deck.tags.length > 0 && (
          <span className="cm-tags">
            {deck.tags.slice(0, 4).map((tag) => <span key={tag} className="cm-tag">#{tag}</span>)}
          </span>
        )}
        <div className="cm-card-foot">
          <span><Layers className="w-3.5 h-3.5" /> {deck.cardCount} cards</span>
          <span><MessageSquare className="w-3.5 h-3.5" /> {deck.commentCount}</span>
        </div>
      </div>
    </a>
  );
}

function BrowseDecks({ profile, ensureProfile, refreshToken, onShare }) {
  const [filters, setFilters] = useState(rememberedFilters);
  const [search, setSearch] = useState(rememberedFilters.q);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    rememberedFilters = filters;
  }, [filters]);

  useEffect(() => {
    if (!profile) setFilters((current) => (current.mine ? { ...current, mine: false } : current));
  }, [profile]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((current) =>
        current.q === search.trim() ? current : { ...current, q: search.trim(), page: 1 }
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ sort: filters.sort, page: String(filters.page) });
    if (filters.q) params.set('q', filters.q);
    if (filters.format) params.set('format', filters.format);
    if (filters.mine) params.set('mine', '1');

    setLoading(true);
    setError('');
    communityFetch(`/api/community/decks?${params}`, { profile, signal: controller.signal })
      .then((result) => {
        setData(result);
        if (result.page > result.pages) setFilters((current) => ({ ...current, page: result.pages }));
      })
      .catch((err) => {
        if (!isAbort(err)) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, profile, refreshToken, reloadKey]);

  const update = (patch) => setFilters((current) => ({ ...current, page: 1, ...patch }));
  const hasFilters = Boolean(filters.q || filters.format || filters.mine);
  const decks = data?.decks || [];

  const toggleMine = async () => {
    if (!filters.mine && !(await ensureProfile())) return;
    update({ mine: !filters.mine });
  };

  return (
    <>
      <section className="cm-hero">
        <div>
          <h2>Community decks</h2>
          <p>Discover decks from other players, rate them and join the discussion.</p>
        </div>
        <button type="button" className="cm-btn cm-btn-primary" onClick={onShare}>
          <Share2 className="w-4 h-4" /> Share a deck
        </button>
      </section>

      <section className="cm-filters" aria-label="Filter decks">
        <label className="cm-search">
          <Search className="w-4 h-4" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title, card, author or tag"
            aria-label="Search decks"
          />
        </label>
        <select
          className="cm-input"
          value={filters.format}
          onChange={(event) => update({ format: event.target.value })}
          aria-label="Format"
        >
          <option value="">All formats</option>
          {(data?.formats || []).map((format) => (
            <option key={format} value={format}>{FORMAT_LABEL(format)}</option>
          ))}
        </select>
        <select
          className="cm-input"
          value={filters.sort}
          onChange={(event) => update({ sort: event.target.value })}
          aria-label="Sort by"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <button
          type="button"
          className={`cm-btn ${filters.mine ? 'cm-btn-active' : ''}`}
          onClick={toggleMine}
          aria-pressed={filters.mine}
        >
          <Users className="w-4 h-4" /> My posts
        </button>
      </section>

      {error ? (
        <div className="cm-state">
          <AlertTriangle className="w-8 h-8" />
          <p>{error}</p>
          <button type="button" className="cm-btn" onClick={() => setReloadKey((key) => key + 1)}>Try again</button>
        </div>
      ) : !data && loading ? (
        <div className="cm-state"><Spinner /></div>
      ) : decks.length === 0 ? (
        <div className="cm-state">
          <Layers className="w-8 h-8" />
          <p>
            {hasFilters
              ? 'No decks match your filters.'
              : 'No decks have been shared yet. Be the first!'}
          </p>
          {hasFilters ? (
            <button
              type="button"
              className="cm-btn"
              onClick={() => {
                setSearch('');
                setFilters(DEFAULT_FILTERS);
              }}
            >
              Clear filters
            </button>
          ) : (
            <button type="button" className="cm-btn cm-btn-primary" onClick={onShare}>
              <Share2 className="w-4 h-4" /> Share a deck
            </button>
          )}
        </div>
      ) : (
        <>
          <p className="cm-result-count" aria-live="polite">
            {data.total} {data.total === 1 ? 'deck' : 'decks'}
            {loading && <span className="cm-muted"> · updating…</span>}
          </p>
          <div className={`cm-grid ${loading ? 'is-loading' : ''}`}>
            {decks.map((deck) => <DeckCard key={deck.id} deck={deck} />)}
          </div>
          {data.pages > 1 && (
            <nav className="cm-pagination" aria-label="Pagination">
              <button
                type="button"
                className="cm-btn"
                disabled={filters.page <= 1}
                onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}
              >
                <ChevronLeft className="w-4 h-4" /> Previous
              </button>
              <span>Page {filters.page} of {data.pages}</span>
              <button
                type="button"
                className="cm-btn"
                disabled={filters.page >= data.pages}
                onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

// ============================================================================
// Deck detail page
// ============================================================================
const CATEGORY_ORDER = [
  'Creatures', 'Planeswalkers', 'Instants & Sorceries',
  'Artifacts & Enchantments', 'Other Spells', 'Lands'
];

function groupEntries(entries) {
  const groups = [];
  const commander = entries.filter((entry) => entry.zone === 'commander');
  if (commander.length) groups.push({ title: 'Commander', entries: commander });

  const byCategory = {};
  entries
    .filter((entry) => entry.zone === 'mainboard')
    .forEach((entry) => {
      const category = getPrimaryCategory(entry.card.type_line);
      (byCategory[category] ||= []).push(entry);
    });
  CATEGORY_ORDER.forEach((category) => {
    if (byCategory[category]) groups.push({ title: category, entries: byCategory[category] });
  });

  const sideboard = entries.filter((entry) => entry.zone === 'sideboard');
  if (sideboard.length) groups.push({ title: 'Sideboard', entries: sideboard });
  return groups;
}

function StarInput({ mine, disabled, busy, onRate }) {
  const [hover, setHover] = useState(0);
  const shown = hover || mine || 0;
  return (
    <div className="cm-star-input" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((value) => (
        <button
          key={value}
          type="button"
          className={`cm-star-btn ${value <= shown ? 'is-on' : ''}`}
          disabled={disabled || busy}
          onMouseEnter={() => setHover(value)}
          onFocus={() => setHover(value)}
          onBlur={() => setHover(0)}
          onClick={() => onRate(value)}
          aria-label={`Rate ${value} ${value === 1 ? 'star' : 'stars'}`}
          aria-pressed={mine === value}
        >
          <Star className="w-6 h-6" fill={value <= shown ? 'currentColor' : 'none'} />
        </button>
      ))}
    </div>
  );
}

function RatingPanel({ rating, isOwner, busy, onRate, onClear }) {
  const max = Math.max(1, ...rating.breakdown);
  return (
    <section className="cm-panel">
      <h3>Rating</h3>
      <div className="cm-rating-summary">
        <div className="cm-rating-big">{rating.count ? rating.average.toFixed(1) : '–'}</div>
        <div>
          <StarsDisplay value={rating.average} />
          <p className="cm-muted">
            {rating.count} {rating.count === 1 ? 'rating' : 'ratings'}
          </p>
        </div>
      </div>
      <div className="cm-breakdown">
        {[5, 4, 3, 2, 1].map((stars) => (
          <div key={stars} className="cm-breakdown-row">
            <span>{stars}★</span>
            <div className="cm-bar"><div style={{ width: `${(rating.breakdown[stars - 1] / max) * 100}%` }} /></div>
            <span className="cm-muted">{rating.breakdown[stars - 1]}</span>
          </div>
        ))}
      </div>
      <div className="cm-your-rating">
        {isOwner ? (
          <p className="cm-muted">You can’t rate your own deck.</p>
        ) : (
          <>
            <p>{rating.mine ? `You rated this ${rating.mine}★` : 'Rate this deck'}</p>
            <StarInput mine={rating.mine} busy={busy} onRate={onRate} />
            {rating.mine && (
              <button type="button" className="cm-link" onClick={onClear} disabled={busy}>
                Remove my rating
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function Comments({ deckId, deckAuthorId, profile, ensureProfile, notify }) {
  const [comments, setComments] = useState(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [body, setBody] = useState('');
  const [posting, setPosting] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    communityFetch(`/api/community/decks/${encodeURIComponent(deckId)}/comments`, {
      profile,
      signal: controller.signal
    })
      .then((result) => {
        setComments(result.comments);
        setTotal(result.total);
      })
      .catch((err) => {
        if (!isAbort(err)) setError(err.message);
      });
    return () => controller.abort();
  }, [deckId, profile]);

  const post = async (event) => {
    event.preventDefault();
    const current = await ensureProfile();
    if (!current) return;
    setPosting(true);
    try {
      const { comment } = await communityFetch(
        `/api/community/decks/${encodeURIComponent(deckId)}/comments`,
        { method: 'POST', profile: current, body: { body } }
      );
      setComments((list) => [comment, ...(list || [])]);
      setTotal((count) => count + 1);
      setBody('');
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setPosting(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await communityFetch(
        `/api/community/decks/${encodeURIComponent(deckId)}/comments/${encodeURIComponent(toDelete.id)}`,
        { method: 'DELETE', profile }
      );
      setComments((list) => list.filter((comment) => comment.id !== toDelete.id));
      setTotal((count) => count - 1);
      setToDelete(null);
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="cm-section" aria-labelledby="comments-title">
      <h3 id="comments-title">Comments <span className="cm-muted">({total})</span></h3>

      <form onSubmit={post} className="cm-comment-form">
        <textarea
          className="cm-input cm-textarea"
          rows={3}
          value={body}
          maxLength={LIMITS.comment}
          onChange={(event) => setBody(event.target.value)}
          placeholder={profile ? 'Share your thoughts, suggestions or questions…' : 'Sign in with Google to join the discussion'}
          aria-label="Write a comment"
        />
        <div className="cm-comment-actions">
          <span className="cm-counter">{body.length}/{LIMITS.comment}</span>
          <button type="submit" className="cm-btn cm-btn-primary" disabled={posting || !body.trim()}>
            {posting ? 'Posting…' : 'Post comment'}
          </button>
        </div>
      </form>

      {error ? (
        <p className="cm-error">{error}</p>
      ) : comments === null ? (
        <Spinner />
      ) : comments.length === 0 ? (
        <p className="cm-muted cm-empty-line">No comments yet. Start the conversation!</p>
      ) : (
        <ul className="cm-comments">
          {comments.map((comment) => (
            <li key={comment.id} className="cm-comment">
              <Avatar name={comment.author.displayName} />
              <div className="cm-comment-main">
                <div className="cm-comment-head">
                  <strong>{comment.author.displayName}</strong>
                  {comment.author.id === deckAuthorId && <span className="cm-badge cm-badge-inline">Author</span>}
                  <span className="cm-muted">{timeAgo(comment.createdAt)}</span>
                  {comment.canDelete && (
                    <button
                      type="button"
                      className="cm-icon-btn cm-comment-delete"
                      onClick={() => setToDelete(comment)}
                      aria-label="Delete comment"
                      title="Delete comment"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="cm-comment-body">{comment.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {toDelete && (
        <ConfirmModal
          title="Delete comment?"
          message="This comment will be permanently removed."
          confirmLabel="Delete"
          busy={deleting}
          onConfirm={remove}
          onClose={() => setToDelete(null)}
        />
      )}
    </section>
  );
}

function DeckDetail({ id, profile, ensureProfile, notify, refreshToken, onEdit }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef(null);

  useEffect(() => () => clearTimeout(copiedTimer.current), []);

  useEffect(() => {
    const controller = new AbortController();
    communityFetch(`/api/community/decks/${encodeURIComponent(id)}`, { profile, signal: controller.signal })
      .then((result) => {
        setDetail(result);
        setError('');
      })
      .catch((err) => {
        if (!isAbort(err)) setError(err.message);
      });
    return () => controller.abort();
  }, [id, profile, refreshToken]);

  const rate = async (stars) => {
    const current = await ensureProfile();
    if (!current) return;
    setRatingBusy(true);
    try {
      const { rating } = await communityFetch(`/api/community/decks/${encodeURIComponent(id)}/rating`, {
        method: 'PUT',
        profile: current,
        body: { stars }
      });
      setDetail((value) => ({ ...value, rating }));
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setRatingBusy(false);
    }
  };

  const clearRating = async () => {
    setRatingBusy(true);
    try {
      const { rating } = await communityFetch(`/api/community/decks/${encodeURIComponent(id)}/rating`, {
        method: 'DELETE',
        profile
      });
      setDetail((value) => ({ ...value, rating }));
    } catch (err) {
      notify(err.message, 'warn');
    } finally {
      setRatingBusy(false);
    }
  };

  const deleteDeck = async () => {
    setDeleting(true);
    try {
      await communityFetch(`/api/community/decks/${encodeURIComponent(id)}`, { method: 'DELETE', profile });
      notify('Your post was deleted.');
      window.location.hash = '#/community';
    } catch (err) {
      notify(err.message, 'warn');
      setDeleting(false);
    }
  };

  const copyList = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(detail.arenaExport);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      notify('Could not access the clipboard.', 'warn');
    }
  }, [detail, notify]);

  const downloadList = () => {
    const url = URL.createObjectURL(new Blob([detail.arenaExport], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${detail.deck.title.replace(/[^\w-]+/g, '_')}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const groups = useMemo(() => (detail ? groupEntries(detail.deck.entries) : []), [detail]);
  const lightboxCards = useMemo(
    () => groups.flatMap((group) => group.entries.map((entry) => entry.card)),
    [groups]
  );
  const navigateLightbox = useCallback((direction) => {
    setLightboxIndex((current) => {
      if (current === null || lightboxCards.length < 2) return current;
      return (current + direction + lightboxCards.length) % lightboxCards.length;
    });
  }, [lightboxCards.length]);

  if (error) {
    return (
      <div className="cm-state">
        <AlertTriangle className="w-8 h-8" />
        <p>{error}</p>
        <a className="cm-btn" href="#/community"><ArrowLeft className="w-4 h-4" /> Back to community</a>
      </div>
    );
  }
  if (!detail) return <div className="cm-state"><Spinner /></div>;

  const { deck, rating, validation, analytics } = detail;
  const legality = {
    legal: { label: 'Legal', className: 'is-pass' },
    incomplete: { label: 'Incomplete', className: 'is-warn' },
    illegal: { label: 'Not legal', className: 'is-fail' }
  }[validation.overall];
  const StatusIcon = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle };

  return (
    <>
      <a className="cm-back" href="#/community"><ArrowLeft className="w-4 h-4" /> All decks</a>

      <header className="cm-detail-head">
        {deck.coverImage && (
          <img
            className="cm-detail-art"
            src={deck.coverImage}
            alt=""
            onError={(event) => {
              event.currentTarget.style.display = 'none';
            }}
          />
        )}
        <div className="cm-detail-head-inner">
          <div className="cm-row cm-wrap">
            <span className="cm-badge">{FORMAT_LABEL(deck.format)}</span>
            <span className={`cm-badge cm-legality ${legality.className}`}>{legality.label}</span>
            <ColorPips colors={deck.colors} />
          </div>
          <h2>{deck.title}</h2>
          <p className="cm-meta">
            by <strong>{deck.author.displayName}</strong> · shared {timeAgo(deck.createdAt)}
            {deck.updatedAt !== deck.createdAt && <> · updated {timeAgo(deck.updatedAt)}</>}
            {deck.commanderName && <> · Commander: {deck.commanderName}</>}
          </p>
          {deck.tags.length > 0 && (
            <span className="cm-tags">
              {deck.tags.map((tag) => <span key={tag} className="cm-tag">#{tag}</span>)}
            </span>
          )}
          {deck.isOwner && (
            <div className="cm-row cm-wrap">
              <button type="button" className="cm-btn" onClick={() => onEdit(deck)}>
                <Pencil className="w-4 h-4" /> Edit
              </button>
              <button type="button" className="cm-btn cm-btn-danger-ghost" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="cm-detail-grid">
        <section className="cm-section cm-area-desc" aria-labelledby="about-title">
          <h3 id="about-title">About this deck</h3>
          {deck.description ? (
            <p className="cm-description">{deck.description}</p>
          ) : (
            <p className="cm-muted">The author didn’t add a description.</p>
          )}
        </section>

        <aside className="cm-area-side">
          <RatingPanel
            rating={rating}
            isOwner={deck.isOwner}
            busy={ratingBusy}
            onRate={rate}
            onClear={clearRating}
          />

          <section className="cm-panel">
            <h3>Deck stats</h3>
            <dl className="cm-stats">
              <div><dt>Cards</dt><dd>{validation.counts.totalMainAndCommander}</dd></div>
              <div><dt>Sideboard</dt><dd>{validation.counts.sideCount}</dd></div>
              <div><dt>Avg. mana value</dt><dd>{analytics.avgCmc}</dd></div>
              <div><dt>Price</dt><dd>${analytics.totalUsd}</dd></div>
            </dl>
            <p className="cm-subtle-title">Mana curve</p>
            <div className="cm-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.curveBins} margin={{ top: 4, right: 0, left: -28, bottom: 0 }}>
                  <XAxis dataKey="cmc" tick={{ fill: '#9aa8b1', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#9aa8b1', fontSize: 11 }} axisLine={false} tickLine={false} />
                  <RechartsTooltip
                    cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                    contentStyle={{ background: '#111820', border: '1px solid rgba(177,197,208,0.19)', borderRadius: 4 }}
                    labelStyle={{ color: '#edf2f4' }}
                  />
                  <Bar dataKey="count" name="Cards" fill="#91adbc" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="cm-panel">
            <h3>Format check</h3>
            <ul className="cm-checks">
              {validation.checks.map((check) => {
                const Icon = StatusIcon[check.status];
                return (
                  <li key={check.id} className={`is-${check.status}`}>
                    <Icon className="w-4 h-4" />
                    <div>
                      <strong>{check.title}</strong>
                      <span>{check.detail}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="cm-panel">
            <h3>Decklist</h3>
            <div className="cm-row cm-wrap">
              <button type="button" className="cm-btn" onClick={copyList}>
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Copied' : 'Copy for Arena'}
              </button>
              <button type="button" className="cm-btn" onClick={downloadList}>
                <Download className="w-4 h-4" /> .txt
              </button>
            </div>
          </section>
        </aside>

        <section className="cm-section cm-area-cards" aria-labelledby="cards-title">
          <h3 id="cards-title">Cards</h3>
          <div className="cm-card-groups">
            {groups.map((group) => (
              <div key={group.title} className="cm-card-group">
                <h4>
                  {group.title}
                  <span className="cm-muted"> ({group.entries.reduce((sum, entry) => sum + entry.quantity, 0)})</span>
                </h4>
                <ul>
                  {group.entries.map((entry) => (
                    <li key={`${entry.zone}-${entry.card.id}`}>
                      <button
                        type="button"
                        className="cm-card-row"
                        onClick={() => setLightboxIndex(lightboxCards.indexOf(entry.card))}
                      >
                        <span className="cm-qty">{entry.quantity}</span>
                        <span className="cm-card-name">{entry.card.name}</span>
                        <ManaCostBadges manaCost={entry.card.mana_cost} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <div className="cm-area-comments">
          <Comments
            deckId={deck.id}
            deckAuthorId={deck.author.id}
            profile={profile}
            ensureProfile={ensureProfile}
            notify={notify}
          />
        </div>
      </div>

      {lightboxIndex !== null && lightboxCards[lightboxIndex] && (
        <CardLightbox
          card={lightboxCards[lightboxIndex]}
          index={lightboxIndex}
          total={lightboxCards.length}
          onNavigate={navigateLightbox}
          onClose={() => setLightboxIndex(null)}
        />
      )}
      {confirmDelete && (
        <ConfirmModal
          title="Delete this post?"
          message="The post, its ratings and its comments will be permanently removed. Your deck in the builder is not affected."
          confirmLabel="Delete post"
          busy={deleting}
          onConfirm={deleteDeck}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}

// ============================================================================
// Page shell
// ============================================================================
export function CommunityPage({ route, profile, ensureProfile, notify, refreshToken, onShare, onEdit }) {
  return (
    <main className="cm-page">
      {route.view === 'deck' ? (
        <DeckDetail
          key={route.id}
          id={route.id}
          profile={profile}
          ensureProfile={ensureProfile}
          notify={notify}
          refreshToken={refreshToken}
          onEdit={onEdit}
        />
      ) : (
        <BrowseDecks
          profile={profile}
          ensureProfile={ensureProfile}
          refreshToken={refreshToken}
          onShare={onShare}
        />
      )}
    </main>
  );
}
