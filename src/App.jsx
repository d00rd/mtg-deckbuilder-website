import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { apiUrl } from './api';
import { ManaCostBadges, getPrimaryCategory } from './cardUtils.jsx';
import { getSnapshotState, getVersionChanges, getVersionGraph, versionMatchesDeck } from './versionUtils.js';
import cardImageFallback from './assets/card-image-fallback.svg';
import { Modal } from './Modal.jsx';
import {
  CommunityPage,
  SignInModal,
  PostDeckModal,
  ConfirmModal,
  communityFetch,
  parseRoute
} from './Community.jsx';

import {
  Users,
  Share2,
  Hammer,
  Search,
  Plus,
  Minus,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Layers,
  LayoutGrid,
  Shuffle,
  Upload,
  RotateCcw,
  RefreshCw,
  Crown,
  BarChart3,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  Database,
  Server,
  Globe,
  SlidersHorizontal,
  LogIn,
  LogOut,
  X,
  Eye,
  ArrowRightLeft
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell
} from 'recharts';

// ============================================================================
// 1. CONSTANTS, MANA SYMBOL RENDERER & HELPERS
// ============================================================================

const MANA_COLORS = [
  { code: 'W', name: 'White', hex: '#F8F6D8', accent: '#EAB308' },
  { code: 'U', name: 'Blue', hex: '#0E68AB', accent: '#38BDF8' },
  { code: 'B', name: 'Black', hex: '#6B21A8', accent: '#A855F7' },
  { code: 'R', name: 'Red', hex: '#D3202A', accent: '#F43F5E' },
  { code: 'G', name: 'Green', hex: '#00733E', accent: '#10B981' },
  { code: 'C', name: 'Colorless', hex: '#94A3B8', accent: '#CBD5E1' },
];

const CARD_TYPES = [
  'All',
  'Creature',
  'Instant',
  'Sorcery',
  'Artifact',
  'Enchantment',
  'Planeswalker',
  'Land'
];

const DECK_ZONES = [
  { zone: 'commander', label: 'Commander' },
  { zone: 'mainboard', label: 'Mainboard' },
  { zone: 'sideboard', label: 'Sideboard' }
];

const BASIC_LAND_NAMES = new Set([
  'Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes',
  'Snow-Covered Plains', 'Snow-Covered Island', 'Snow-Covered Swamp',
  'Snow-Covered Mountain', 'Snow-Covered Forest'
]);

const FALLBACK_CARD_IMAGE = cardImageFallback;

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function RuleChecks({ checks = [] }) {
  if (!checks.length) return <p className="note">No rule checks for this format yet.</p>;
  return (
    <ul className="rule-list">
      {checks.map((check) => {
        const status = check.status === 'pass' ? 'pass' : check.status === 'warn' ? 'warn' : 'fail';
        const Icon = status === 'pass' ? CheckCircle2 : status === 'warn' ? AlertTriangle : XCircle;
        return (
          <li key={check.id} className={`rule-row is-${status}`}>
            <Icon aria-hidden="true" />
            <div>
              <strong>{check.title}</strong>
              <p>{check.detail}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function cardSourceLabel(source) {
  if (source === 'oracle-file') return 'Local Oracle snapshot (may be outdated)';
  if (source === 'scryfall-live') return 'Scryfall API (retrieved live)';
  if (source === 'scryfall-cache') return 'Scryfall API cache';
  return 'Source unknown';
}

// Helper to extract front/back image URIs safely from Scryfall card objects
function getCardImage(card, faceIndex = 0) {
  if (!card) return '';
  if (card.card_faces && card.card_faces[faceIndex]?.image_uris?.normal) {
    return card.card_faces[faceIndex].image_uris.normal;
  }
  if (card.image_uris?.normal) {
    return card.image_uris.normal;
  }
  if (card.card_faces && card.card_faces[0]?.image_uris?.normal) {
    return card.card_faces[0].image_uris.normal;
  }
  return FALLBACK_CARD_IMAGE;
}

function isDoubleFaced(card) {
  return Boolean(
    card?.card_faces &&
    card.card_faces.length > 1 &&
    card.card_faces[0]?.image_uris &&
    card.card_faces[1]?.image_uris
  );
}

// ============================================================================
// 2. PRE-LOADED AUTHENTIC STARTER DECKS & FALLBACK CARD CACHE
// ============================================================================

const PRELOADED_CARDS = [
  {
    id: '230b6900-4469-4a13-b5f1-22c01f400f67',
    name: 'Niv-Mizzet, Parun',
    mana_cost: '{U}{U}{U}{R}{R}{R}',
    cmc: 6,
    type_line: 'Legendary Creature — Dragon Wizard',
    oracle_text: "This spell can't be countered.\nFlying\nWhenever you draw a card, Niv-Mizzet, Parun deals 1 damage to any target.\nWhenever a player casts an instant or sorcery spell, you draw a card.",
    color_identity: ['U', 'R'],
    colors: ['U', 'R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.85', usd: '1.99' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/3/0/3035a97f-5104-4b56-84a4-5206e75607fc.jpg'
    }
  },
  {
    id: 'f3b9818f-3a55-43f3-8687-f844e859f896',
    name: 'Veyran, Voice of Duality',
    mana_cost: '{1}{U}{R}',
    cmc: 3,
    type_line: 'Legendary Creature — Efreet Wizard',
    oracle_text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, Veyran, Voice of Duality gets +1/+1 until end of turn.\nIf you casting or copying an instant or sorcery spell causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.',
    color_identity: ['U', 'R'],
    colors: ['U', 'R'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '6.50', usd: '7.40' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/5/6/56d93855-c749-4bdf-9a90-4f69f4226e46.jpg'
    }
  },
  {
    id: 'fa96b8dc-0b8a-4100-9b34-707200e01153',
    name: 'Storm-Kiln Artist',
    mana_cost: '{3}{R}',
    cmc: 4,
    type_line: 'Creature — Dwarf Shaman',
    oracle_text: 'Storm-Kiln Artist gets +1/+0 for each artifact you control.\nMagecraft — Whenever you cast or copy an instant or sorcery spell, create a Treasure token.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '2.90', usd: '3.25' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/f/a/fa96b8dc-0b8a-4100-9b34-707200e01153.jpg'
    }
  },
  {
    id: '761df6cd-0928-4167-8902-58fdb50181a0',
    name: 'Archmage Emeritus',
    mana_cost: '{2}{U}{U}',
    cmc: 4,
    type_line: 'Creature — Human Wizard',
    oracle_text: 'Magecraft — Whenever you cast or copy an instant or sorcery spell, draw a card.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '3.40', usd: '4.10' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/7/6/761df6cd-0928-4167-8902-58fdb50181a0.jpg'
    }
  },
  {
    id: '04d1ca66-b511-41f8-95c2-b927d0b8bd25',
    name: 'Goblin Electromancer',
    mana_cost: '{U}{R}',
    cmc: 2,
    type_line: 'Creature — Goblin Wizard',
    oracle_text: 'Instant and sorcery spells you cast cost {1} less to cast.',
    color_identity: ['U', 'R'],
    colors: ['U', 'R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.35', usd: '0.45' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/e/c/ecb1edcf-f8bf-4ccb-9182-844289140a36.jpg'
    }
  },
  {
    id: '219577e6-758a-4135-9a80-32491c091a16',
    name: 'Young Pyromancer',
    mana_cost: '{1}{R}',
    cmc: 2,
    type_line: 'Creature — Human Shaman',
    oracle_text: 'Whenever you cast an instant or sorcery spell, create a 1/1 red Elemental creature token.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.40', usd: '0.50' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/2/1/219577e6-758a-4135-9a80-32491c091a16.jpg'
    }
  },
  {
    id: '7ed62869-a060-4722-9757-485c91f0c158',
    name: 'Guttersnipe',
    mana_cost: '{2}{R}',
    cmc: 3,
    type_line: 'Creature — Goblin Shaman',
    oracle_text: 'Whenever you cast an instant or sorcery spell, Guttersnipe deals 2 damage to each opponent.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.50', usd: '0.65' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/7/e/7ed62869-a060-4722-9757-485c91f0c158.jpg'
    }
  },
  {
    id: '1b83260b-8c53-424b-b635-0e072f660065',
    name: 'Counterspell',
    mana_cost: '{U}{U}',
    cmc: 2,
    type_line: 'Instant',
    oracle_text: 'Counter target spell.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.20', usd: '1.45' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/8/4/8493131c-0a7b-4be6-a8a2-0b425f4f67fb.jpg'
    }
  },
  {
    id: '48070245-1370-4cf1-be15-d4e8a8b92ba8',
    name: 'Brainstorm',
    mana_cost: '{U}',
    cmc: 1,
    type_line: 'Instant',
    oracle_text: 'Draw three cards, then put two cards from your hand on top of your library in any order.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '1.10', usd: '1.30' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/4/8/48070245-1370-4cf1-be15-d4e8a8b92ba8.jpg'
    }
  },
  {
    id: '323db259-d35e-467d-9a46-4adcb2fc107c',
    name: 'Opt',
    mana_cost: '{U}',
    cmc: 1,
    type_line: 'Instant',
    oracle_text: 'Scry 1.\nDraw a card.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'legal' },
    prices: { eur: '0.20', usd: '0.25' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/3/2/323db259-d35e-467d-9a46-4adcb2fc107c.jpg'
    }
  },
  {
    id: 'c144b325-53a3-4234-a423-3597101f9e75',
    name: 'Chaos Warp',
    mana_cost: '{2}{R}',
    cmc: 3,
    type_line: 'Instant',
    oracle_text: 'The owner of target permanent shuffles it into their library, then reveals the top card of their library. If it is a permanent card, they put it onto the battlefield.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '1.50', usd: '1.80' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/c/1/c144b325-53a3-4234-a423-3597101f9e75.jpg'
    }
  },
  {
    id: '0f2fb8f8-7e69-47bf-9e3c-896f2d8a2104',
    name: 'Ponder',
    mana_cost: '{U}',
    cmc: 1,
    type_line: 'Sorcery',
    oracle_text: 'Look at the top three cards of your library, then put them back in any order. You may shuffle.\nDraw a card.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'banned', standard: 'not_legal' },
    prices: { eur: '1.90', usd: '2.40' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/9/c/9c9d0d52-5008-463a-bf09-7b9272b884b4.jpg'
    }
  },
  {
    id: 'f5f8d927-2b46-4627-98b5-5303f27b6a52',
    name: 'Preordain',
    mana_cost: '{U}',
    cmc: 1,
    type_line: 'Sorcery',
    oracle_text: 'Scry 2, then draw a card.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.15', usd: '1.40' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/d/1/d10b9be3-d4ff-4e3c-b0d5-5ab2c4e6d684.jpg'
    }
  },
  {
    id: '8c98de02-6520-4161-90c4-75a022c02a27',
    name: 'Blasphemous Act',
    mana_cost: '{8}{R}',
    cmc: 9,
    type_line: 'Sorcery',
    oracle_text: 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '2.60', usd: '3.10' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/8/a/8aa9682d-5176-4475-a000-0997f1a3e612.jpg'
    }
  },
  {
    id: '583a9928-dd27-4f3c-b700-3a6a12113429',
    name: "Jeska's Will",
    mana_cost: '{2}{R}',
    cmc: 3,
    type_line: 'Sorcery',
    oracle_text: 'Choose one. If you control a commander as you cast this spell, you may choose both instead.\n• Add {R} for each card in target opponent\'s hand.\n• Exile the top three cards of your library. You may play them this turn.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '18.50', usd: '21.99' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/9/9/99e0c371-1024-4432-9fd9-3bc29c8d38e4.jpg'
    }
  },
  {
    id: '4ee17db9-a26b-4600-8968-829034003f0b',
    name: 'Sol Ring',
    mana_cost: '{1}',
    cmc: 1,
    type_line: 'Artifact',
    oracle_text: '{T}: Add {C}{C}.',
    color_identity: [],
    colors: [],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '1.30', usd: '1.50' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg?1793021181'
    }
  },
  {
    id: 'f2b9983e-20d4-4d12-9e2c-ec6d9a345787',
    name: 'Arcane Signet',
    mana_cost: '{2}',
    cmc: 2,
    type_line: 'Artifact',
    oracle_text: '{T}: Add one mana of any color in your commander\'s color identity.',
    color_identity: [],
    colors: [],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.80', usd: '0.99' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/f/c/fc6c69a0-ac24-4486-8893-a6303d08fc6e.jpg'
    }
  },
  {
    id: 'a3407b09-f246-45c6-8892-9f904b9384a0',
    name: 'Izzet Signet',
    mana_cost: '{2}',
    cmc: 2,
    type_line: 'Artifact',
    oracle_text: '{1}, {T}: Add {U}{R}.',
    color_identity: ['U', 'R'],
    colors: [],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.45', usd: '0.60' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/9/d/9d968231-b187-404c-8ceb-f2eb2f58e21c.jpg'
    }
  },
  {
    id: 'd69143f2-f877-4239-8c34-f1ab31fc6b86',
    name: 'Rhystic Study',
    mana_cost: '{2}{U}',
    cmc: 3,
    type_line: 'Enchantment',
    oracle_text: 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.',
    color_identity: ['U'],
    colors: ['U'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '36.00', usd: '42.50' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/d/6/d69143f2-f877-4239-8c34-f1ab31fc6b86.jpg'
    }
  },
  {
    id: '275c0806-b641-4c26-8450-12a30a041335',
    name: 'Thousand-Year Storm',
    mana_cost: '{4}{U}{R}',
    cmc: 6,
    type_line: 'Enchantment',
    oracle_text: 'Whenever you cast an instant or sorcery spell, copy it for each other instant and sorcery spell you\'ve cast before it this turn. You may choose new targets for the copies.',
    color_identity: ['U', 'R'],
    colors: ['U', 'R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'legal' },
    prices: { eur: '2.20', usd: '2.80' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/2/7/274e22fb-7107-41b3-a2b3-04c27eb91926.jpg'
    }
  },
  {
    id: 'b8be8f63-6d70-4c11-8b5b-5f3b0259d47c',
    name: 'Steam Vents',
    mana_cost: '',
    cmc: 0,
    type_line: 'Land — Island Mountain',
    oracle_text: '({T}: Add {U} or {R}.)\nAs Steam Vents enters the battlefield, you may pay 2 life. If you don\'t, it enters the battlefield tapped.',
    color_identity: ['U', 'R'],
    colors: [],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '14.50', usd: '16.90' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/b/8/b8be8f63-6d70-4c11-8b5b-5f3b0259d47c.jpg'
    }
  },
  {
    id: '0f10d0f3-4f83-4821-b823-0b1f14c37069',
    name: 'Command Tower',
    mana_cost: '',
    cmc: 0,
    type_line: 'Land',
    oracle_text: '{T}: Add one mana of any color in your commander\'s color identity.',
    color_identity: [],
    colors: [],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '0.25', usd: '0.35' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/0/f/0f10d0f3-4f83-4821-b823-0b1f14c37069.jpg'
    }
  },
  {
    id: 'b2b2709b-57a9-4a12-8b9f-73b82d16f338',
    name: 'Island',
    mana_cost: '',
    cmc: 0,
    type_line: 'Basic Land — Island',
    oracle_text: '({T}: Add {U}.)',
    color_identity: ['U'],
    colors: [],
    legalities: { commander: 'legal', modern: 'legal', standard: 'legal' },
    prices: { eur: '0.10', usd: '0.15' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/1/2/12b2bae7-8c04-4651-a2b3-736730417811.jpg'
    }
  },
  {
    id: 'c86a760b-7094-41c8-a074-5f5f59732761',
    name: 'Mountain',
    mana_cost: '',
    cmc: 0,
    type_line: 'Basic Land — Mountain',
    oracle_text: '({T}: Add {R}.)',
    color_identity: ['R'],
    colors: [],
    legalities: { commander: 'legal', modern: 'legal', standard: 'legal' },
    prices: { eur: '0.10', usd: '0.15' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/a/e/ae3d2835-9543-4274-9614-142014c81c2b.jpg'
    }
  },
  {
    id: 'f29ba16f-c8fb-42fe-aabf-87089cb214a7',
    name: 'Lightning Bolt',
    mana_cost: '{R}',
    cmc: 1,
    type_line: 'Instant',
    oracle_text: 'Lightning Bolt deals 3 damage to any target.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.50', usd: '1.99' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/f/2/f29ba16f-c8fb-42fe-aabf-87089cb214a7.jpg'
    }
  },
  {
    id: '3c0f95e7-f954-4677-b6f3-21b0d8a55613',
    name: 'Goblin Guide',
    mana_cost: '{R}',
    cmc: 1,
    type_line: 'Creature — Goblin Scout',
    oracle_text: 'Haste\nWhenever Goblin Guide attacks, defending player reveals the top card of their library. If it\'s a land card, that player puts it into their hand.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '3.80', usd: '4.50' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/3/c/3c0f95e7-f954-4677-b6f3-21b0d8a55613.jpg'
    }
  },
  {
    id: 'd66d4303-7265-4e09-8c37-c3e6bc137a10',
    name: 'Monastery Swiftspear',
    mana_cost: '{R}',
    cmc: 1,
    type_line: 'Creature — Human Monk',
    oracle_text: 'Haste\nProwess (Whenever you cast a noncreature spell, this creature gets +1/+1 until end of turn.)',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'legal' },
    prices: { eur: '0.60', usd: '0.80' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/d/6/d66d4303-7265-4e09-8c37-c3e6bc137a10.jpg'
    }
  },
  {
    id: '162ef72f-3690-45a2-999c-0351899a279a',
    name: 'Eidolon of the Great Revel',
    mana_cost: '{R}{R}',
    cmc: 2,
    type_line: 'Enchantment Creature — Spirit',
    oracle_text: 'Whenever a player casts a spell with mana value 3 or less, Eidolon of the Great Revel deals 2 damage to that player.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '5.50', usd: '6.25' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/1/8/183ef738-0559-49ca-85b4-e6836521f203.jpg'
    }
  },
  {
    id: 'd7a7f8a0-0118-4518-8374-a813f2eb8f90',
    name: 'Lava Spike',
    mana_cost: '{R}',
    cmc: 1,
    type_line: 'Sorcery — Arcane',
    oracle_text: 'Lava Spike deals 3 damage to target player or planeswalker.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '2.10', usd: '2.50' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/7/9/79c21c1f-eaa4-454d-a1c7-b41466d0a428.jpg'
    }
  },
  {
    id: '42a5710b-8918-413b-990a-5e2a418194a5',
    name: 'Rift Bolt',
    mana_cost: '{2}{R}',
    cmc: 3,
    type_line: 'Sorcery',
    oracle_text: 'Rift Bolt deals 3 damage to any target.\nSuspend 1—{R}',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '0.65', usd: '0.85' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/4/c/4ccd0ff8-41b9-4Ce1-9028-f9b6bd916c0c.jpg'
    }
  },
  {
    id: '4820471f-2928-4012-8b90-811b0c980041',
    name: 'Skullcrack',
    mana_cost: '{1}{R}',
    cmc: 2,
    type_line: 'Instant',
    oracle_text: 'Players can\'t gain life this turn. Damage can\'t be prevented this turn. Skullcrack deals 3 damage to target player or planeswalker.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.40', usd: '1.75' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/7/f/7f399983-d70a-4cf3-b76e-bb0c472e7c6f.jpg'
    }
  },
  {
    id: 'f5b5b5f8-0c6b-4b4e-83f9-269c0d7d814b',
    name: 'Searing Blaze',
    mana_cost: '{R}{R}',
    cmc: 2,
    type_line: 'Instant',
    oracle_text: 'Searing Blaze deals 1 damage to target player or planeswalker and 1 damage to target creature that player or that planeswalker\'s controller controls.\nLandfall — If you had a land enter the battlefield under your control this turn, Searing Blaze deals 3 damage to that player or planeswalker and 3 damage to that creature instead.',
    color_identity: ['R'],
    colors: ['R'],
    legalities: { commander: 'legal', modern: 'legal', standard: 'not_legal' },
    prices: { eur: '1.80', usd: '2.20' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/f/6/f659d464-13dd-49e2-a842-098dcba49659.jpg'
    }
  },
  {
    id: '3b6d619c-202b-4962-9602-799f47b8c135',
    name: 'Demonic Tutor',
    mana_cost: '{1}{B}',
    cmc: 2,
    type_line: 'Sorcery',
    oracle_text: 'Search your library for a card, put that card into your hand, then shuffle.',
    color_identity: ['B'],
    colors: ['B'],
    legalities: { commander: 'legal', modern: 'not_legal', standard: 'not_legal' },
    prices: { eur: '34.00', usd: '39.99' },
    image_uris: {
      normal: 'https://cards.scryfall.io/normal/front/a/2/a24b4cb6-cebb-428b-8654-74347a6a8d63.jpg'
    }
  }
];

const CARD_MAP = Object.fromEntries(PRELOADED_CARDS.map((c) => [c.name, c]));

const INITIAL_DECKS = [
  {
    id: 'deck-izzet-commander',
    name: 'Izzet Spellslinger — Niv-Mizzet EDH',
    format: 'commander',
    description: 'High-synergy Commander spellslinger deck focused on cantrips, Magecraft triggers, and Niv-Mizzet ping combos.',
    entries: [
      { card: CARD_MAP['Niv-Mizzet, Parun'], quantity: 1, zone: 'commander' },
      { card: CARD_MAP['Veyran, Voice of Duality'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Storm-Kiln Artist'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Archmage Emeritus'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Goblin Electromancer'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Young Pyromancer'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Guttersnipe'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Goblin Guide'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Monastery Swiftspear'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Eidolon of the Great Revel'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Counterspell'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Brainstorm'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Opt'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Chaos Warp'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Lightning Bolt'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Skullcrack'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Searing Blaze'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Ponder'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Preordain'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Blasphemous Act'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP["Jeska's Will"], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Lava Spike'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Rift Bolt'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Sol Ring'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Arcane Signet'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Izzet Signet'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Rhystic Study'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Thousand-Year Storm'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Steam Vents'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Command Tower'], quantity: 1, zone: 'mainboard' },
      { card: CARD_MAP['Island'], quantity: 36, zone: 'mainboard' },
      { card: CARD_MAP['Mountain'], quantity: 34, zone: 'mainboard' },
    ]
  },
  {
    id: 'deck-modern-burn',
    name: 'Red Deck Wins — 60-Card Modern Burn',
    format: 'modern',
    description: 'Aggressive 60-card Modern constructed burn deck with 4-of playsets and a 4-card sideboard starter.',
    entries: [
      { card: CARD_MAP['Goblin Guide'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Monastery Swiftspear'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Eidolon of the Great Revel'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Young Pyromancer'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Guttersnipe'], quantity: 2, zone: 'mainboard' },
      { card: CARD_MAP['Lightning Bolt'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Lava Spike'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Rift Bolt'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Skullcrack'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Searing Blaze'], quantity: 4, zone: 'mainboard' },
      { card: CARD_MAP['Steam Vents'], quantity: 2, zone: 'mainboard' },
      { card: CARD_MAP['Mountain'], quantity: 20, zone: 'mainboard' },
      { card: CARD_MAP['Blasphemous Act'], quantity: 2, zone: 'sideboard' },
      { card: CARD_MAP['Counterspell'], quantity: 2, zone: 'sideboard' },
    ]
  }
];

const VERSION_COLORS = ['#fbbf24', '#38bdf8', '#c084fc', '#34d399', '#fb7185', '#fb923c', '#a3e635'];
const versionColor = (index) => VERSION_COLORS[index % VERSION_COLORS.length];

function VersionDiff({ before, after, showName = true }) {
  const changes = getVersionChanges(before, after);
  return (
    <div className="mt-2 space-y-1">
      {showName && changes.nameChanged && <p>Deck name: {before.name} → {after.name} (not restored)</p>}
      {changes.formatChanged && <p>Format: {before.format} → {after.format}</p>}
      {changes.cards.map((change) => (
        <p key={JSON.stringify([change.name, change.zone])}>
          {change.delta > 0 ? '+' : ''}{change.delta} {change.name} ({change.zone})
        </p>
      ))}
      {!(showName && changes.nameChanged) && !changes.formatChanged && !changes.cards.length && <p>No changes.</p>}
    </div>
  );
}

function VersionHistory({ deck, label, setLabel, saving, onSave, onRestore, onUndo, onClose }) {
  const [undoTarget, setUndoTarget] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  const versions = deck.versions || [];
  const state = getSnapshotState(deck);
  const graph = getVersionGraph(versions);
  const width = graph.laneCount * 20 + 10;
  return (
    <>
    <Modal title="Deck Versions" icon={RotateCcw} onClose={onClose} size="lg" closeLabel="Close deck versions">
      <div className="cm-modal-body">
        <div className="field-row">
          <input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Version label (optional)" aria-label="Version label" className="cm-input" />
          <button onClick={onSave} disabled={saving || Boolean(state.matching)} className="cm-btn cm-btn-primary">Snapshot</button>
        </div>
        {state.matching && <p className="note">{state.applied
          ? 'No card or format changes since the applied version.'
          : `The deck matches "${state.matching.label}". Restore it to mark it as applied.`}</p>}
        {!state.applied && versions.length > 0 && !state.matching && (
          <p className="note">No applied version recorded. A new snapshot will use the latest snapshot as its inferred parent.</p>
        )}
        {versions.length === 0 && <p className="note">No saved snapshots yet.</p>}
        <div className="version-list">
          {graph.nodes.map((node) => {
            const { version } = node;
            const parent = graph.byId.get(node.parentId)?.version;
            const applied = version.id === deck.appliedVersionId;
            const modified = applied && !versionMatchesDeck(version, deck);
            return (
              <div key={version.id} className="version-row">
                <div aria-hidden="true" className="version-graph" style={{ width }}>
                  {node.incoming.map((line) => (
                    <span key={line.lane} className="absolute top-0" style={{ left: line.lane * 20 + 9, height: 22, width: 2, background: versionColor(line.color) }} />
                  ))}
                  <svg className="absolute left-0 bottom-0" style={{ top: 22, width, height: 'calc(100% - 22px)' }} viewBox={`0 0 ${width} 100`} preserveAspectRatio="none">
                    {node.segments.map((line) => {
                      const x = line.from * 20 + 10;
                      const target = line.to * 20 + 10;
                      return <path key={`${line.from}-${line.to}`} d={`M ${x} 0 C ${x} 45 ${target} 55 ${target} 100`} fill="none" stroke={versionColor(line.color)} strokeWidth="2" vectorEffect="non-scaling-stroke" />;
                    })}
                  </svg>
                  <span className="absolute rounded-full border-2 border-slate-950" style={{ left: node.lane * 20 + 4, top: 16, width: 12, height: 12, background: versionColor(node.color), boxShadow: applied ? '0 0 0 2px white' : undefined }} />
                </div>
                <div className="version-card">
                  <div className="version-head">
                    <div>
                      <strong>{version.label}</strong>
                      {applied && <span className="ml-2 text-xs font-bold text-emerald-300">Applied</span>}
                      {modified && <span className="ml-2 text-xs font-bold text-amber-300">Modified since snapshot</span>}
                      <p className="note">{new Date(version.createdAt).toLocaleString()}</p>
                    </div>
                    <div className="btn-row">
                      {applied && (
                        <button
                          onClick={() => { setUndoError(''); setUndoTarget({ versionId: version.id, parentId: parent.id, versionLabel: version.label, parentLabel: parent.label, inferred: node.inferred || version.parentInferred }); }}
                          disabled={!parent}
                          title={parent ? `Undo to ${parent.label}` : 'No parent snapshot is available'}
                          className="cm-btn cm-btn-sm"
                        >Undo</button>
                      )}
                      <button onClick={() => onRestore(version.id)} disabled={applied && !modified} className="cm-btn cm-btn-sm">Restore</button>
                    </div>
                  </div>
                  {modified && (
                    <details>
                      <summary>Current changes</summary>
                      <VersionDiff before={version} after={deck} showName={false} />
                    </details>
                  )}
                  {parent ? (
                    <details>
                      <summary>Changes from {parent.label}{(node.inferred || version.parentInferred) ? ' (inferred)' : ''}</summary>
                      <VersionDiff before={parent} after={version} />
                    </details>
                  ) : <p className="note mt-2">{node.missingParent ? 'Parent snapshot is no longer available.' : 'No earlier snapshot available for comparison.'}</p>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
      {undoTarget && (
        <ConfirmModal
          title="Undo version?"
          message={`Restore "${undoTarget.parentLabel}" and undo "${undoTarget.versionLabel}"? The snapshot will remain in the graph. Current card and format changes will be replaced.${undoTarget.inferred ? ' This parent was inferred from older history.' : ''}`}
          confirmLabel="Undo version"
          busy={undoing}
          error={undoError}
          onClose={() => { if (!undoing) setUndoTarget(null); }}
          onConfirm={async () => {
            setUndoing(true);
            setUndoError('');
            try {
              await onUndo(undoTarget);
              setUndoTarget(null);
            } catch (error) {
              setUndoError(error.message);
            } finally {
              setUndoing(false);
            }
          }}
        />
      )}
    </>
  );
}

// ============================================================================
// 4. MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  // --- Persistent Decks State ---
  const [decks, setDecks] = useState([]);

  const [activeDeckId, setActiveDeckId] = useState('');
  const [serverDeckView, setServerDeckView] = useState(null);
  const [decksLoading, setDecksLoading] = useState(true);
  const [toast, setToast] = useState(null);

  // --- Routing (hash based so links are shareable and back/forward work) ---
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHashChange = () => {
      const next = parseRoute(window.location.hash);
      setRoute(next);
      if (next.view === 'builder' && next.deckId) setActiveDeckId(next.deckId);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const inCommunity = route.view !== 'builder';

  // --- Community identity & dialogs ---
  const [profile, setProfile] = useState(null);
  const [profileReady, setProfileReady] = useState(false);
  const profileRef = useRef(profile);
  const deckFetch = useCallback(async (path, options = {}) => {
    const response = await fetch(apiUrl(path), {
      ...options,
      credentials: 'include',
      headers: {
        ...options.headers,
        ...(profileRef.current ? { 'X-Deck-Authenticated': '1' } : {})
      }
    });
    if (response.status === 401 && profileRef.current) {
      window.dispatchEvent(new Event('arcane-profile-expired'));
    }
    return response;
  }, []);
  const [nameDialog, setNameDialog] = useState(false);
  const [postDialog, setPostDialog] = useState(null);
  const [communityVersion, setCommunityVersion] = useState(0);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  const ensureProfile = useCallback(
    () => {
      if (profileRef.current) return Promise.resolve(profileRef.current);
      setNameDialog(true);
      return Promise.resolve(null);
    },
    []
  );

  const openPostDialog = async (editing = null) => {
    if (!profileReady) return;
    const current = await ensureProfile();
    if (current) setPostDialog({ editing });
  };

  useEffect(() => {
    setServerDeckView(null);
    if (!activeDeckId) return;
    let cancelled = false;
    deckFetch(`/api/decks/${encodeURIComponent(activeDeckId)}/view`)
      .then((response) => response.ok ? response.json() : null)
      .then((view) => {
        if (!view || cancelled) return;
        setServerDeckView(view);
        setDecks((current) =>
          current.map((deck) => deck.id === view.deck.id ? view.deck : deck)
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeDeckId, profile?.id, deckFetch]);

  useEffect(() => {
    if (!profileReady) return;
    let cancelled = false;
    setDecks([]);
    setActiveDeckId('');
    setServerDeckView(null);
    setDecksLoading(true);

    deckFetch('/api/decks')
      .then((response) => {
        if (!response.ok) throw new Error(`Deck API returned ${response.status}`);
        return response.json();
      })
      .then((serverDecks) => {
        if (cancelled) return;
        if (!Array.isArray(serverDecks)) throw new Error('Invalid deck list');
        setDecks(serverDecks);
        const linkedDeckId = parseRoute(window.location.hash).deckId;
        setActiveDeckId(serverDecks.find((deck) => deck.id === linkedDeckId)?.id || serverDecks[0]?.id || '');
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn('Deck API unavailable:', error);
          setToast({ message: 'Could not load decks. Please try again.', type: 'warn' });
        }
      })
      .finally(() => { if (!cancelled) setDecksLoading(false); });

    return () => {
      cancelled = true;
    };
  }, [profileReady, profile?.id, deckFetch]);

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) || decks[0] || {
      id: '',
      name: decksLoading ? 'Loading decks...' : 'No decks yet',
      format: 'commander',
      entries: []
    },
    [decks, activeDeckId, decksLoading]
  );

  const [fanIndex, setFanIndex] = useState(0);
  const [showSeparatedStacks, setShowSeparatedStacks] = useState(false);
  const [miniFanIndices, setMiniFanIndices] = useState({});
  const [miniTouchStart, setMiniTouchStart] = useState(null);
  const cardFanRef = useRef(null);

  const fanEntries = useMemo(
    () => activeDeck?.entries?.filter(({ zone }) => zone !== 'sideboard') || [],
    [activeDeck]
  );

  useEffect(() => {
    setFanIndex(0);
    setMiniFanIndices({});
  }, [activeDeckId]);

  const cardTypeStacks = useMemo(() => {
    const stackMap = new Map();

    fanEntries.forEach((entry) => {
      let label = getPrimaryCategory(entry.card?.type_line);
      if (entry.zone === 'commander') label = 'Commander';

      if (!stackMap.has(label)) {
        stackMap.set(label, []);
      }
      stackMap.get(label).push(entry);
    });

    return [...stackMap.entries()]
      .map(([label, entries]) => ({
        label,
        entries,
        count: entries.reduce((sum, entry) => sum + (entry.quantity || 1), 0)
      }))
      .sort((a, b) => b.count - a.count);
  }, [fanEntries]);

  useEffect(() => {
    if (!fanEntries.length) return;
    const currentEntry = fanEntries[fanIndex];
    if (currentEntry?.card) {
      setInspectedCard(currentEntry.card);
    }
  }, [fanIndex, fanEntries]);

  useEffect(() => {
    const list = deckListScrollRef.current;
    if (!list || !fanEntries[fanIndex]) return;
    const activeEntry = fanEntries[fanIndex];
    const activeRow = list.querySelector(
      `[data-deck-card-id="${activeEntry.card.id}"]`
    );
    if (!activeRow) return;
    const listRect = list.getBoundingClientRect();
    const rowRect = activeRow.getBoundingClientRect();
    const top = rowRect.top < listRect.top
      ? rowRect.top - listRect.top
      : Math.max(0, rowRect.bottom - listRect.bottom);
    const left = rowRect.left < listRect.left
      ? rowRect.left - listRect.left
      : Math.max(0, rowRect.right - listRect.right);
    if (top || left) list.scrollBy({ top, left, behavior: 'smooth' });
  }, [fanIndex, fanEntries]);

  // --- Card Search & Scryfall API State ---
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedColors, setSelectedColors] = useState([]);
  const [selectedType, setSelectedType] = useState('All');
  const [priceCurrency, setPriceCurrency] = useState('usd');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchSource, setSearchSource] = useState('Starter Cache (Ready)');
  const [searchError, setSearchError] = useState('');
  const [cardFaceMap, setCardFaceMap] = useState({}); // cardId -> 0 | 1 for double-faced cards
  const [showCardBrowser, setShowCardBrowser] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const isCompact = useMediaQuery('(max-width: 899px)');

  useEffect(() => {
    if (isCompact) setShowInspector(false);
  }, [isCompact]);
  const [touchStart, setTouchStart] = useState(null);
  const deckListScrollRef = useRef(null);
  const panelDragRef = useRef(null);
  const [panelWidths, setPanelWidths] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('arcane-panel-widths') || '{}');
      return {
        left: typeof saved.left === 'number' ? saved.left : 350,
        right: typeof saved.right === 'number' ? saved.right : 350
      };
    } catch {
      return { left: 350, right: 350 };
    }
  });

  // --- Inspector & Workspace UI State ---
  const [inspectedCard, setInspectedCard] = useState(null);
  const [rightTab, setRightTab] = useState('analytics'); // 'analytics' | 'rules' | 'inspector'

  useEffect(() => {
    const fan = cardFanRef.current;
    if (!fan) return;

    const handleWheel = (event) => {
      if (event.ctrlKey || !event.deltaY || !(event.target instanceof Element)) return;
      const card = event.target.closest(showSeparatedStacks ? '.separated-card' : '.stack-card');
      if (!card || !fan.contains(card)) return;

      event.preventDefault();
      if (Math.abs(event.deltaY) < 8) return;

      if (showSeparatedStacks) {
        const stackElement = card.closest('.card-type-stack');
        const stack = cardTypeStacks[Number(stackElement?.dataset.stackIndex)];
        if (!stack || stack.entries.length < 2) return;
        const miniIndex = miniFanIndices[stack.label] || 0;
        const nextIndex = event.deltaY > 0
          ? (miniIndex + 1) % stack.entries.length
          : (miniIndex - 1 + stack.entries.length) % stack.entries.length;
        setMiniFanIndices((current) => ({ ...current, [stack.label]: nextIndex }));
        setInspectedCard(stack.entries[nextIndex].card);
      } else if (fanEntries.length) {
        setFanIndex((current) =>
          event.deltaY > 0
            ? (current + 1) % fanEntries.length
            : (current - 1 + fanEntries.length) % fanEntries.length
        );
      }
    };

    fan.addEventListener('wheel', handleWheel, { passive: false });
    return () => fan.removeEventListener('wheel', handleWheel);
  }, [showSeparatedStacks, cardTypeStacks, miniFanIndices, fanEntries]);

  useEffect(() => {
    try {
      localStorage.removeItem('arcaneforge.community.profile');
    } catch (error) {
      console.warn('Could not remove the old guest profile:', error);
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get('signin') === 'cancelled') {
      setToast({ message: 'Google sign-in was cancelled.', type: 'warn' });
      url.searchParams.delete('signin');
      window.history.replaceState(null, '', url.href);
    }
    const onExpired = () => {
      profileRef.current = null;
      setDecks([]);
      setActiveDeckId('');
      setServerDeckView(null);
      setDecksLoading(true);
      setProfile(null);
      setToast({ message: 'Your session expired. Sign in with Google to continue.', type: 'warn' });
    };
    window.addEventListener('arcane-profile-expired', onExpired);
    const controller = new AbortController();
    communityFetch('/api/community/profile', { signal: controller.signal })
      .then(({ user }) => { profileRef.current = user; setProfile(user); })
      .catch((error) => {
        if (!controller.signal.aborted) setToast({ message: `Could not check sign-in: ${error.message}`, type: 'warn' });
      })
      .finally(() => { if (!controller.signal.aborted) setProfileReady(true); });
    return () => {
      controller.abort();
      window.removeEventListener('arcane-profile-expired', onExpired);
    };
  }, []);

  const signOut = async () => {
    try {
      await communityFetch('/api/community/auth/logout', { method: 'POST', profile });
      profileRef.current = null;
      setDecks([]);
      setActiveDeckId('');
      setServerDeckView(null);
      setDecksLoading(true);
      setProfile(null);
    } catch (error) {
      setToast({ message: `Could not sign out: ${error.message}`, type: 'warn' });
    }
  };

  // --- Modals State ---
  const [showPlaytestModal, setShowPlaytestModal] = useState(false);
  const [showImportExportModal, setShowImportExportModal] = useState(false);
  const [showArchitectureModal, setShowArchitectureModal] = useState(false);
  const [showRulesPopup, setShowRulesPopup] = useState(false);
  const [showNewDeckModal, setShowNewDeckModal] = useState(false);
  const [confirmDeleteDeck, setConfirmDeleteDeck] = useState(false);
  const [deletingDeck, setDeletingDeck] = useState(false);
  const [deleteDeckError, setDeleteDeckError] = useState('');
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [showVersionsModal, setShowVersionsModal] = useState(false);
  const [compareDeckId, setCompareDeckId] = useState('');
  const [compareDeckSource, setCompareDeckSource] = useState('private');
  const [comparison, setComparison] = useState(null);
  const compareRequestRef = useRef(null);
  const [communitySearch, setCommunitySearch] = useState('');
  const [communityPage, setCommunityPage] = useState(1);
  const [communityOptions, setCommunityOptions] = useState(null);
  const [communityOptionsError, setCommunityOptionsError] = useState('');
  const [cardDeckPage, setCardDeckPage] = useState(1);
  const [cardDecks, setCardDecks] = useState(null);
  const [cardDecksError, setCardDecksError] = useState('');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [budgetCurrency, setBudgetCurrency] = useState('USD');
  const [versionLabel, setVersionLabel] = useState('');
  const [snapshotSaving, setSnapshotSaving] = useState(false);
  const [exportFormat, setExportFormat] = useState('arena');
  const [newDeckName, setNewDeckName] = useState('');
  const [newDeckFormat, setNewDeckFormat] = useState('commander');

  useEffect(() => {
    setCardDeckPage(1);
  }, [inspectedCard?.name]);

  useEffect(() => {
    if (!showInspector || !inspectedCard?.name) return;
    const controller = new AbortController();
    setCardDecks(null);
    setCardDecksError('');
    const params = new URLSearchParams({ card: inspectedCard.name, page: String(cardDeckPage) });
    communityFetch(`/api/community/decks?${params}`, { signal: controller.signal, profile })
      .then(setCardDecks)
      .catch((error) => { if (!controller.signal.aborted) setCardDecksError(error.message); });
    return () => controller.abort();
  }, [showInspector, inspectedCard?.name, cardDeckPage, profile, communityVersion]);

  useEffect(() => {
    if (!showCompareModal || compareDeckSource !== 'community') return;
    const controller = new AbortController();
    setCommunityOptions(null);
    setCommunityOptionsError('');
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: communitySearch, page: String(communityPage) });
      communityFetch(`/api/community/decks?${params}`, { signal: controller.signal, profile })
        .then(setCommunityOptions)
        .catch((error) => { if (!controller.signal.aborted) setCommunityOptionsError(error.message); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [showCompareModal, compareDeckSource, communitySearch, communityPage, profile, communityVersion]);

  useEffect(() => {
    setCompareDeckId('');
    setComparison(null);
  }, [activeDeckId]);

  useEffect(() => () => compareRequestRef.current?.abort(), [
    activeDeckId, compareDeckId, compareDeckSource, showCompareModal
  ]);

  // --- Playtest / Opening Hand Simulator State ---
  const [playtestLibrary, setPlaytestLibrary] = useState([]);
  const [playtestHand, setPlaytestHand] = useState([]);
  const [mulliganCount, setMulliganCount] = useState(0);
  const [playtestBattlefield, setPlaytestBattlefield] = useState([]);
  const [playtestGraveyard, setPlaytestGraveyard] = useState([]);
  const [playtestExile, setPlaytestExile] = useState([]);
  const [playtestTurn, setPlaytestTurn] = useState(1);
  const [playtestMana, setPlaytestMana] = useState(0);

  // --- Import/Export State ---
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState('text');
  const [importLink, setImportLink] = useState('');
  const [importError, setImportError] = useState('');
  const [copiedExport, setCopiedExport] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  // Show temporary notification toast
  const triggerToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
  }, []);

  const resizePanel = useCallback((side, width) => {
    setPanelWidths((current) => {
      const next = Math.max(240, Math.min(500, width));
      const updated = { ...current, [side]: next };
      localStorage.setItem('arcane-panel-widths', JSON.stringify(updated));
      return updated;
    });
  }, []);

  const startPanelDrag = (event, side) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    panelDragRef.current = {
      pointerId: event.pointerId,
      side,
      startX: event.clientX,
      startWidth: event.currentTarget.parentElement.getBoundingClientRect().width
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const movePanelDrag = (event) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.startX;
    const width = drag.startWidth + (drag.side === 'left' ? delta : -delta);
    if (width < 160) {
      panelDragRef.current = null;
      event.currentTarget.releasePointerCapture(event.pointerId);
      if (drag.side === 'left') setShowCardBrowser(false);
      else setShowInspector(false);
      return;
    }
    resizePanel(drag.side, width);
  };

  const endPanelDrag = (event) => {
    if (panelDragRef.current?.pointerId === event.pointerId) {
      panelDragRef.current = null;
    }
  };

  const repairCardImage = useCallback(async (card, event, faceIndex = 0) => {
    const imageElement = event.currentTarget;
    imageElement.src = FALLBACK_CARD_IMAGE;

    try {
      const response = await fetch(
        apiUrl(`/api/cards/named?name=${encodeURIComponent(card.name)}`)
      );
      if (!response.ok) throw new Error(`Scryfall image lookup failed: ${response.status}`);

      const repairedCard = await response.json();
      const repairedImage =
        repairedCard.card_faces?.[faceIndex]?.image_uris?.normal ||
        repairedCard.image_uris?.normal ||
        repairedCard.card_faces?.[0]?.image_uris?.normal;

      if (!repairedImage) throw new Error(`No image returned for ${card.name}`);
      imageElement.src = repairedImage;
    } catch (error) {
      console.error(`Failed to repair image for ${card.name}:`, error);
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // --- Live Scryfall Search Effect ---
  useEffect(() => {
    const trimmed = searchQuery.trim();
    const hasPriceFilter = minPrice !== '' || maxPrice !== '';
    const hasFilters = selectedColors.length > 0 || selectedType !== 'All' || hasPriceFilter;

    const validPrice = (value) => /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value) && Number.isFinite(Number(value));
    if ((minPrice !== '' && !validPrice(minPrice)) ||
        (maxPrice !== '' && !validPrice(maxPrice)) ||
        (minPrice !== '' && maxPrice !== '' && Number(minPrice) > Number(maxPrice))) {
      setSearchResults([]);
      setSearchSource('Invalid price range');
      setSearchError('Enter non-negative prices with up to two decimal places. The minimum cannot exceed the maximum.');
      setIsSearching(false);
      return;
    }

    // If no query and no filters, show preloaded iconic cards immediately
    if (!trimmed && !hasFilters) {
      setSearchResults(PRELOADED_CARDS);
      setSearchSource('Local Cache (29 Iconic Cards)');
      setSearchError('');
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearching(true);
      setSearchError('');

      // Build Scryfall syntax query
      const queryParts = ['game:paper'];
      if (trimmed) queryParts.push(trimmed.includes(':') ? trimmed : `name:${trimmed}`);
      if (selectedType !== 'All') queryParts.push(`t:${selectedType.toLowerCase()}`);
      if (minPrice !== '') queryParts.push(`${priceCurrency}>=${minPrice.startsWith('.') ? `0${minPrice}` : minPrice}`);
      if (maxPrice !== '') queryParts.push(`${priceCurrency}<=${maxPrice.startsWith('.') ? `0${maxPrice}` : maxPrice}`);
      if (selectedColors.length > 0) {
        const colorStr = selectedColors.filter((c) => c !== 'C').join('');
        if (selectedColors.includes('C') && !colorStr) {
          queryParts.push('id:c');
        } else if (colorStr) {
          queryParts.push(`id>=${colorStr}`);
        }
      }

      try {
        const res = await fetch(
          apiUrl(`/api/cards/search?q=${encodeURIComponent(queryParts.join(' '))}`),
          { signal: controller.signal }
        );
        if (!res.ok) {
          if (res.status === 404) {
            setSearchResults([]);
            setSearchSource('Scryfall API (0 results)');
            setIsSearching(false);
            return;
          }
          if (res.status === 429) {
            setSearchResults([]);
            setSearchSource('Scryfall rate limit reached');
            const result = await res.json();
            setSearchError(result.error || 'Scryfall is rate-limited. Please try again later.');
            setIsSearching(false);
            return;
          }
          throw new Error(`Scryfall status ${res.status}`);
        }
        const data = await res.json();
        setSearchResults((data.data || []).slice(0, 36));
        const label = {
          'scryfall-live': 'Scryfall live',
          'server-cache': 'Scryfall cache',
          'server-cache-stale': 'Scryfall cache (stale)',
          'oracle-file': 'Local Oracle snapshot'
        }[data.source] || 'Card source unknown';
        setSearchSource(`${label} (${data.total_cards || 0} matches)`);
      } catch (err) {
        if (err.name === 'AbortError') return;
        setSearchResults([]);
        setSearchSource('Card API unavailable');
        setSearchError('Could not search card data. Please try again.');
      } finally {
        setIsSearching(false);
      }
    }, 380);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, selectedColors, selectedType, minPrice, maxPrice, priceCurrency]);

  // --- Deck Manipulation Actions ---
  const addCardToDeck = useCallback(
    (card, zone = 'mainboard') => {
      setInspectedCard(card);
      if (!isCompact) setShowInspector(true);
      deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add-card', card, zone })
      })
        .then((response) => response.ok ? response.json() : null)
        .then((view) => {
          if (!view) return;
          setServerDeckView(view);
          setDecks((current) =>
            current.map((deck) => deck.id === view.deck.id ? view.deck : deck)
          );
        });

      triggerToast(
        zone === 'commander'
          ? `Set ${card.name} as your Commander!`
          : `Added 1x ${card.name} to ${zone === 'sideboard' ? 'Sideboard' : 'Mainboard'}`
      );
    },
    [activeDeck.id, triggerToast, deckFetch, isCompact]
  );

  const changeCardQuantity = useCallback(
    (cardName, zone, delta) => {
      deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'change-quantity', cardName, zone, delta })
      })
        .then((response) => response.ok ? response.json() : null)
        .then((view) => {
          if (!view) return;
          setServerDeckView(view);
          setDecks((current) =>
            current.map((deck) => deck.id === view.deck.id ? view.deck : deck)
          );
        });
    },
    [activeDeck.id, deckFetch]
  );

  const moveCardZone = useCallback(
    (card, fromZone, toZone) => {
      deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move-card', cardName: card.name, fromZone, toZone })
      })
        .then((response) => response.ok ? response.json() : null)
        .then((view) => {
          if (!view) return;
          setServerDeckView(view);
          setDecks((current) =>
            current.map((deck) => deck.id === view.deck.id ? view.deck : deck)
          );
        });
      triggerToast(`Moved ${card.name} to ${toZone}`);
    },
    [activeDeck.id, triggerToast, deckFetch]
  );

  const handleFormatChange = (newFormat) => {
    deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set-format', format: newFormat })
    })
      .then((response) => response.ok ? response.json() : null)
      .then((view) => {
        if (!view) return;
        setServerDeckView(view);
        setDecks((current) =>
          current.map((deck) => deck.id === view.deck.id ? view.deck : deck)
        );
      });
    triggerToast(`Format switched to ${newFormat.toUpperCase()} — rules re-validated!`);
  };

  const handleCreateDeck = (e) => {
    e.preventDefault();
    const ownerId = profileRef.current?.id;
    deckFetch('/api/decks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newDeckName.trim() || 'Untitled Arcane Brew',
        format: newDeckFormat,
        entries: []
      })
    })
      .then((response) => {
        if (!response.ok) throw new Error(`Deck API returned ${response.status}`);
        return response.json();
      })
      .then((created) => {
        if (profileRef.current?.id !== ownerId) return;
        setDecks((current) => [...current, created]);
        setActiveDeckId(created.id);
        setNewDeckName('');
        setShowNewDeckModal(false);
        triggerToast(`Created new ${created.format.toUpperCase()} deck "${created.name}"`);
      })
      .catch((error) => {
        console.warn('Could not create deck:', error);
        triggerToast('Could not create deck. Please try again.', 'warn');
      });
  };

  const handleResetDemoDecks = () => {
    deckFetch('/api/decks/demo/reset', { method: 'POST' })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => {
        if (!result) return;
        setDecks(result.decks);
        setActiveDeckId(result.decks[0]?.id);
        triggerToast('Reset all starter decks to factory defaults!');
      });
  };

  // Inject an intentional rule violation (Demonic Tutor in Izzet Commander) for live demo grading!
  const handleInjectDemoViolation = () => {
    const tutor = CARD_MAP['Demonic Tutor'];
    addCardToDeck(tutor, 'mainboard');
    setRightTab('rules');
    triggerToast('Added Demonic Tutor (Black) to demonstrate live Color Identity & Banlist validation!', 'warn');
  };

  // Validation and analytics are server-owned.
  const validation = serverDeckView?.validation || {
    overall: 'incomplete',
    checks: [],
    counts: { commanderCount: 0, mainCount: 0, sideCount: 0, totalMainAndCommander: 0 }
  };
  const analytics = serverDeckView?.analytics || {
    curveBins: [
      { cmc: '0', count: 0 }, { cmc: '1', count: 0 }, { cmc: '2', count: 0 },
      { cmc: '3', count: 0 }, { cmc: '4', count: 0 }, { cmc: '5', count: 0 },
      { cmc: '6+', count: 0 }
    ],
    colorPieData: [],
    typeCounts: {},
    totalEur: '0.00',
    totalUsd: '0.00',
    avgCmc: '0.00'
  };

  // Group active deck entries into clean visual sections
  const groupedSections = useMemo(() => {
    const groups = {
      Commander: [],
      Creatures: [],
      Planeswalkers: [],
      'Instants & Sorceries': [],
      'Artifacts & Enchantments': [],
      Lands: [],
      Sideboard: []
    };

    activeDeck.entries.forEach((entry) => {
      if (entry.zone === 'commander') {
        groups.Commander.push(entry);
      } else if (entry.zone === 'sideboard') {
        groups.Sideboard.push(entry);
      } else {
        const cat = getPrimaryCategory(entry.card.type_line);
        if (groups[cat]) groups[cat].push(entry);
        else groups['Artifacts & Enchantments'].push(entry);
      }
    });

    return Object.entries(groups).filter(([key, list]) => {
      if (key === 'Commander' && activeDeck.format !== 'commander') return false;
      return list.length > 0 || key === 'Commander';
    });
  }, [activeDeck]);

  // --- Opening Hand Playtest Simulator Functions ---
  const startNewOpeningHand = useCallback(
    async (mulligans = 0) => {
      const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}/playtest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mulligans })
      });
      if (!response.ok) return;
      const result = await response.json();
      setPlaytestHand(result.hand);
      setPlaytestLibrary(result.library);
      setMulliganCount(result.mulliganCount);
      setPlaytestBattlefield([]);
      setPlaytestGraveyard([]);
      setPlaytestExile([]);
      setPlaytestTurn(1);
      setPlaytestMana(0);
    },
    [activeDeck.id, deckFetch]
  );

  const drawOnePlaytestCard = () => {
    if (playtestLibrary.length === 0) return;
    const [nextCard, ...rest] = playtestLibrary;
    setPlaytestHand((prev) => [...prev, nextCard]);
    setPlaytestLibrary(rest);
  };

  const cloneActiveDeck = async () => {
    if (!activeDeck.id) return;
    const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}/clone`, { method: 'POST' });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Could not clone deck: API returned ${response.status} ${response.statusText || 'without JSON'}. Restart the API server.`);
    }
    const clone = await response.json();
    if (!response.ok) throw new Error(clone.error || 'Could not clone deck');
    setDecks((current) => [...current, clone]);
    setActiveDeckId(clone.id);
    triggerToast(`Cloned deck as "${clone.name}"`);
  };

  const deleteActiveDeck = async () => {
    if (!activeDeck.id || deletingDeck) return;
    setDeletingDeck(true);
    setDeleteDeckError('');
    try {
      const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, { method: 'DELETE' });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || `Could not delete deck (${response.status})`);
      }

      const deletedIndex = decks.findIndex((deck) => deck.id === activeDeck.id);
      const remainingDecks = decks.filter((deck) => deck.id !== activeDeck.id);
      const nextDeckId = remainingDecks[Math.min(deletedIndex, remainingDecks.length - 1)]?.id || '';
      setDecks(remainingDecks);
      setActiveDeckId(nextDeckId);
      setServerDeckView(null);
      if (route.deckId === activeDeck.id) {
        const nextHash = nextDeckId ? `#/deck/${encodeURIComponent(nextDeckId)}` : '#/';
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
        setRoute(parseRoute(nextHash));
      }
      setConfirmDeleteDeck(false);
      triggerToast(`Deleted "${activeDeck.name}"`);
    } catch (error) {
      setDeleteDeckError(error.message);
    } finally {
      setDeletingDeck(false);
    }
  };

  const compareDecks = async (secondId) => {
    if (!activeDeck.id || !secondId) return;
    compareRequestRef.current?.abort();
    const controller = new AbortController();
    compareRequestRef.current = controller;
    try {
      const response = await deckFetch('/api/decks/compare', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(compareDeckSource === 'community'
          ? { ids: [activeDeck.id], communityDeckId: secondId }
          : { ids: [activeDeck.id, secondId] })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not compare decks');
      if (!controller.signal.aborted) setComparison(result);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
  };

  const saveBudget = async () => {
    if (!activeDeck.id) return;
    const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'set-budget',
        budget: { limit: budgetLimit, currency: budgetCurrency }
      })
    });
    const view = await response.json();
    if (!response.ok) throw new Error(view.error || 'Could not save budget');
    setServerDeckView(view);
    setDecks((current) => current.map((deck) => deck.id === view.deck.id ? view.deck : deck));
    setShowBudgetModal(false);
  };

  const saveVersion = async () => {
    if (!activeDeck.id || snapshotSaving) return;
    setSnapshotSaving(true);
    try {
      const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'snapshot', name: versionLabel.trim() })
      });
      const view = await response.json();
      if (!response.ok) throw new Error(view.error || 'Could not save version');
      setServerDeckView(view);
      setDecks((current) => current.map((deck) => deck.id === view.deck.id ? view.deck : deck));
      setVersionLabel('');
    } finally {
      setSnapshotSaving(false);
    }
  };

  const restoreVersion = async (versionId) => {
    if (!activeDeck.id) return;
    const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'restore-version', versionId })
    });
    const view = await response.json();
    if (!response.ok) throw new Error(view.error || 'Could not restore version');
    setServerDeckView(view);
    setDecks((current) => current.map((deck) => deck.id === view.deck.id ? view.deck : deck));
    triggerToast('Deck version restored');
  };

  const undoVersion = async ({ versionId, parentId }) => {
    if (!activeDeck.id) throw new Error('No active deck selected');
    const response = await deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'undo-version', versionId, parentVersionId: parentId })
    });
    const view = await response.json();
    if (!response.ok) throw new Error(view.error || 'Could not undo version');
    setServerDeckView(view);
    setDecks((current) => current.map((deck) => deck.id === view.deck.id ? view.deck : deck));
    triggerToast('Version undone');
  };

  // --- MTG Arena Text Export & Import ---
  const exportedArenaText = useMemo(() => {
    if (exportFormat === 'mtgo') {
      return (activeDeck.entries || []).map((entry) => `${entry.quantity} ${entry.card.name}`).join('\n');
    }
    if (exportFormat === 'csv') {
      return [
        'Quantity,Name,Set,Collector Number,Zone',
        ...(activeDeck.entries || []).map((entry) =>
          `${entry.quantity},"${String(entry.card.name).replaceAll('"', '""')}",${entry.card.set || ''},${entry.card.collector_number || ''},${entry.zone}`
        )
      ].join('\n');
    }
    if (exportFormat === 'moxfield') {
      return (activeDeck.entries || []).map((entry) =>
        `${entry.quantity} ${entry.card.name}${entry.card.set ? ` (${String(entry.card.set).toUpperCase()})` : ''}${entry.card.collector_number ? ` ${entry.card.collector_number}` : ''}`
      ).join('\n');
    }
    return serverDeckView?.arenaExport || '';
  }, [activeDeck.entries, exportFormat, serverDeckView?.arenaExport]);

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(exportedArenaText);
      setCopiedExport(true);
      setTimeout(() => setCopiedExport(false), 2000);
      triggerToast(`Decklist copied in ${exportFormat.toUpperCase()} format!`);
    } catch (error) {
      console.warn('Could not copy decklist:', error);
      triggerToast('Could not copy the decklist. Select and copy the text instead.', 'warn');
    }
  };

  const handleImportDeckText = async () => {
    if (!newDeckName.trim()) {
      setImportError('Enter a deck name in the New Deck view first.');
      return;
    }
    if (importMode === 'text' && !importText.trim()) {
      setImportError('Enter a decklist to import.');
      return;
    }
    if (importMode === 'link' && !importLink.trim()) {
      setImportError('Enter a Moxfield or Archidekt deck link.');
      return;
    }
    const ownerId = profileRef.current?.id;
    setImportError('');
    setIsImporting(true);
    try {
      let decklist = importText;
      if (importMode === 'link') {
        const linkResponse = await deckFetch('/api/decks/import-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: importLink })
        });
        const linkResult = await linkResponse.json();
        if (!linkResponse.ok) throw new Error(linkResult.error || 'Could not load the deck link');
        decklist = linkResult.text;
      }
      const response = await deckFetch('/api/decks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newDeckName.trim(), format: newDeckFormat, decklist })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Import failed');
      if (profileRef.current?.id !== ownerId) return;
      setDecks((current) => [...current, result]);
      setActiveDeckId(result.id);
      setShowImportExportModal(false);
      setShowNewDeckModal(false);
      setNewDeckName('');
      setImportText('');
      setImportLink('');
      const usedSnapshot = result.entries.some((entry) => entry.card.card_data_source === 'oracle-file');
      triggerToast(
        usedSnapshot
          ? `Imported "${result.name}" using the local Oracle snapshot for some cards; data may be outdated.`
          : `Imported deck "${result.name}" using Scryfall data.`
      );
    } catch (error) {
      setImportError(error.message || 'Could not import the deck text.');
    } finally {
      setIsImporting(false);
    }
  };

  // Toggle color filter button
  const toggleColorFilter = (code) => {
    setSelectedColors((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleCardFlip = (cardId, e) => {
    if (e) e.stopPropagation();
    setCardFaceMap((prev) => ({
      ...prev,
      [cardId]: prev[cardId] === 1 ? 0 : 1
    }));
  };

  const mobileTab = inCommunity
    ? 'community'
    : showInspector ? 'inspect' : showCardBrowser ? 'cards' : 'deck';

  const goMobileTab = (tab) => {
    setShowCardBrowser(tab === 'cards');
    setShowInspector(tab === 'inspect');
    if (tab === 'community') window.location.hash = '#/community';
    else if (inCommunity) window.location.hash = '#/';
  };

  return (
    <div className="app-shell">
      <header className={`app-header${inCommunity ? '' : ' has-tools'}`}>
        <div className="app-header-inner">
          <a href="#/" className="app-brand" aria-label="ArcaneForge home">
            <span className="brand-mark"><Sparkles className="w-4 h-4" /></span>
            <h1 className="brand-name">ArcaneForge</h1>
          </a>
          <nav className="app-nav" aria-label="Primary">
            <a
              href="#/"
              className={`cm-btn${!inCommunity ? ' cm-btn-active' : ''}`}
              aria-label="Builder"
              aria-current={!inCommunity ? 'page' : undefined}
            >
              <Hammer className="w-4 h-4" />
              <span>Builder</span>
            </a>
            <a
              href="#/community"
              className={`cm-btn${inCommunity ? ' cm-btn-active' : ''}`}
              aria-label="Community"
              aria-current={inCommunity ? 'page' : undefined}
            >
              <Users className="w-4 h-4" />
              <span>Community</span>
            </a>
          </nav>

          {!inCommunity && (
            <div className="app-tools">
              <button
                type="button"
                onClick={() => setShowCardBrowser((current) => !current)}
                className={`cm-btn app-tool-panel${showCardBrowser ? ' cm-btn-active' : ''}`}
                aria-pressed={showCardBrowser}
                title="Browse cards"
              >
                <Search className="w-4 h-4" />
                <span className="app-tool-label">Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setShowInspector((current) => !current)}
                className={`cm-btn app-tool-panel${showInspector ? ' cm-btn-active' : ''}`}
                aria-pressed={showInspector}
                title="Inspect card"
              >
                <Eye className="w-4 h-4" />
                <span className="app-tool-label">Inspector</span>
              </button>
              <label className="deck-select">
                <Layers className="w-4 h-4" aria-hidden="true" />
                <select
                  value={activeDeck.id}
                  onChange={(e) => setActiveDeckId(e.target.value)}
                  aria-label="Select Active Deck"
                >
                  {decks.length === 0 && <option value="">{decksLoading ? 'Loading decks...' : 'No decks yet'}</option>}
                  {decks.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={() => {
                  setDeleteDeckError('');
                  setConfirmDeleteDeck(true);
                }}
                disabled={!activeDeck.id || decksLoading || deletingDeck}
                className="cm-btn"
                aria-label="Delete active deck"
                title="Delete active deck"
              >
                <Trash2 className="w-4 h-4" />
                <span className="app-tool-label">Delete</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNewDeckModal(true)}
                disabled={!profileReady || decksLoading}
                className="cm-btn app-new-deck"
                title="New Deck"
              >
                <Plus className="w-4 h-4" />
                <span className="app-new-deck-label">New</span>
              </button>
            </div>
          )}

          <div className="app-header-account">
            {profile && (
              <span className="cm-profile-chip" title="Your Google account name">
                <span className="cm-avatar" aria-hidden="true">
                  {profile.displayName.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate max-w-[9rem]">{profile.displayName}</span>
              </span>
            )}
            {profile ? (
              <button type="button" className="cm-btn" onClick={signOut} aria-label="Sign out" title="Sign out">
                <LogOut className="w-4 h-4" />
                <span className="app-account-label">Sign out</span>
              </button>
            ) : (
              <button type="button" className="cm-btn" disabled={!profileReady} onClick={() => setNameDialog(true)} aria-label="Sign in" title="Sign in">
                <LogIn className="w-4 h-4" />
                <span className="app-account-label">Sign in</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {toast && (
        <div className={`toast${toast.type === 'warn' ? ' is-warn' : ''}`} role="status">
          {toast.type === 'warn' ? (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {confirmDeleteDeck && (
        <ConfirmModal
          title="Delete this deck?"
          message={`"${activeDeck.name}" will be permanently deleted from your deck list.`}
          confirmLabel="Delete deck"
          busy={deletingDeck}
          error={deleteDeckError}
          onConfirm={deleteActiveDeck}
          onClose={() => {
            if (!deletingDeck) setConfirmDeleteDeck(false);
          }}
        />
      )}

      {showCompareModal && (
        <Modal title="Compare Decks" icon={ArrowRightLeft} onClose={() => setShowCompareModal(false)} size="lg" closeLabel="Close compare decks">
          <div className="cm-modal-body">
            <div className="cm-field">
              <label htmlFor="compare-source">Compare with</label>
              <select id="compare-source" value={compareDeckSource} onChange={(event) => {
                setCompareDeckSource(event.target.value);
                setCompareDeckId('');
                setComparison(null);
              }} className="cm-input">
                <option value="private">My decks</option>
                <option value="community">Community decks</option>
              </select>
            </div>
            {compareDeckSource === 'private' ? (
              <select aria-label="Deck to compare" value={compareDeckId} onChange={(event) => { setCompareDeckId(event.target.value); setComparison(null); }} className="cm-input">
                <option value="">Choose a deck to compare...</option>
                {decks.filter((deck) => deck.id !== activeDeck.id).map((deck) => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
              </select>
            ) : (
              <div className="pick-list">
                <input aria-label="Search community decks" value={communitySearch} onChange={(event) => { setCommunitySearch(event.target.value); setCommunityPage(1); setCompareDeckId(''); setComparison(null); }} placeholder="Search community decks..." className="cm-input" />
                {communityOptionsError ? <p role="alert" className="note is-warn">{communityOptionsError}</p> : !communityOptions ? <p role="status" className="note">Loading community decks...</p> : (
                  <>
                    {communityOptions.decks.map((deck) => (
                      <label key={deck.id} className="pick-row">
                        <input type="radio" name="compare-community-deck" checked={compareDeckId === deck.id} onChange={() => { setCompareDeckId(deck.id); setComparison(null); }} />
                        <span>{deck.title} <span className="text-slate-400">by {deck.author.displayName} · {deck.format}</span></span>
                      </label>
                    ))}
                    {!communityOptions.decks.length && <p className="note">No community decks found.</p>}
                    <div className="pager">
                      <button type="button" disabled={communityPage <= 1} onClick={() => setCommunityPage((page) => page - 1)} className="cm-btn cm-btn-sm">Previous</button>
                      <span>Page {communityOptions.page} of {communityOptions.pages}</span>
                      <button type="button" disabled={communityPage >= communityOptions.pages} onClick={() => setCommunityPage((page) => page + 1)} className="cm-btn cm-btn-sm">Next</button>
                    </div>
                  </>
                )}
              </div>
            )}
            <div className="btn-row">
              <button type="button" onClick={() => compareDecks(compareDeckId).catch((error) => triggerToast(error.message, 'warn'))} disabled={!compareDeckId} className="cm-btn cm-btn-primary">Compare</button>
            </div>
            {comparison && (
              <div className="compare-grid">
                {comparison.decks.map(({ deck, analytics: stats }) => (
                  <div key={deck.id} className="surface">
                    <strong>{deck.name}</strong>
                    <div className="stat-grid">
                      <span>Cards: {deck.entries.reduce((sum, entry) => sum + entry.quantity, 0)}</span>
                      <span>Avg CMC: {stats.avgCmc}</span>
                      <span>USD: ${stats.totalUsd}</span>
                      <span>EUR: €{stats.totalEur}</span>
                    </div>
                  </div>
                ))}
                <div className="surface is-wide">
                  <strong>{comparison.overlap.sharedCount} shared cards</strong> · {comparison.overlap.overlapPercent}% unique-name overlap
                  <p className="note mt-1">{comparison.overlap.shared.slice(0, 12).join(', ') || 'No shared cards'}</p>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {showBudgetModal && (
        <Modal title="Deck Budget" icon={DollarSign} onClose={() => setShowBudgetModal(false)} size="sm" closeLabel="Close deck budget">
          <div className="cm-modal-body">
            <div className="field-row">
              <input type="number" min="0" step="1" value={budgetLimit} onChange={(event) => setBudgetLimit(event.target.value)} placeholder="Budget limit" aria-label="Budget limit" className="cm-input" />
              <select value={budgetCurrency} onChange={(event) => setBudgetCurrency(event.target.value)} aria-label="Budget currency" className="cm-input"><option>USD</option><option>EUR</option></select>
            </div>
            <p className="note">
              Current deck: <strong>{budgetCurrency === 'EUR' ? `€${serverDeckView?.analytics?.totalEur || '0.00'}` : `$${serverDeckView?.analytics?.totalUsd || '0.00'}`}</strong>
            </p>
            <button type="button" onClick={() => saveBudget().catch((error) => triggerToast(error.message, 'warn'))} className="cm-btn cm-btn-primary cm-btn-block">Save Budget</button>
          </div>
        </Modal>
      )}

      {showRulesPopup && (
        <Modal
          title={`${activeDeck.format.toUpperCase()} Rules`}
          subtitle={validation.overall === 'legal' ? 'This deck passes every check.' : 'Automated validation of this deck.'}
          icon={ShieldCheck}
          onClose={() => setShowRulesPopup(false)}
          size="md"
          closeLabel="Close rules"
        >
          <div className="cm-modal-body">
            <RuleChecks checks={validation.checks} />
          </div>
        </Modal>
      )}

      {showVersionsModal && (
        <VersionHistory
          deck={activeDeck}
          label={versionLabel}
          setLabel={setVersionLabel}
          saving={snapshotSaving}
          onSave={() => saveVersion().catch((error) => triggerToast(error.message, 'warn'))}
          onRestore={(id) => restoreVersion(id).catch((error) => triggerToast(error.message, 'warn'))}
          onUndo={undoVersion}
          onClose={() => setShowVersionsModal(false)}
        />
      )}

      {/* ================================================================== */}
      {/* MAIN 3-COLUMN WORKSPACE                                            */}
      {/* ================================================================== */}
      <main
        className="game-workspace"
        style={{
          '--left-panel-width': `${showCardBrowser ? panelWidths.left : 0}px`,
          '--right-panel-width': `${showInspector ? panelWidths.right : 0}px`,
          ...(inCommunity ? { display: 'none' } : {})
        }}
      >
        {/* ---------------------------------------------------------------- */}
        {/* LEFT COLUMN (3 cols): LIVE SCRYFALL CARD SEARCH & FILTERS        */}
        {/* ---------------------------------------------------------------- */}
        <section
          className={`panel card-browser${showCardBrowser ? ' is-open' : ''}`}
          aria-label="Card browser"
        >
          <button
            type="button"
            className="panel-resize-handle panel-resize-handle-right"
            onPointerDown={(event) => startPanelDrag(event, 'left')}
            onPointerMove={movePanelDrag}
            onPointerUp={endPanelDrag}
            onPointerCancel={endPanelDrag}
            onLostPointerCapture={endPanelDrag}
            aria-label="Resize card browser"
            title="Drag to resize or close card browser"
          />
          <div className="panel-head">
            <h2 className="panel-title"><Search className="w-4 h-4" />Cards</h2>
            <span aria-live="polite" className="panel-status">
              {isSearching ? 'Searching…' : searchSource}
            </span>
            <button type="button" className="cm-icon-btn" onClick={() => setShowCardBrowser(false)} aria-label="Close card browser" title="Close">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="browser-filters">
            <div className="browser-search-row">
              <div className="search-field">
                <Search className="w-4 h-4" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search cards (e.g. Sol Ring, Dragon)"
                  aria-label="Search cards"
                  className="cm-input"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="cm-icon-btn search-clear"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                className={`cm-btn browser-filter-toggle${showFilters ? ' cm-btn-active' : ''}`}
                onClick={() => setShowFilters((current) => !current)}
                aria-expanded={showFilters}
                aria-label="Toggle filters"
              >
                <SlidersHorizontal className="w-4 h-4" />
                {(selectedColors.length > 0 || selectedType !== 'All' || minPrice !== '' || maxPrice !== '') && <span aria-hidden="true">•</span>}
              </button>
            </div>

            <div className={`browser-filter-body${showFilters ? ' is-open' : ''}`}>
              <div>
                <div className="filter-label">
                  <span>Color identity</span>
                  {selectedColors.length > 0 && (
                    <button type="button" onClick={() => setSelectedColors([])}>Clear</button>
                  )}
                </div>
                <div className="mana-filters">
                  {MANA_COLORS.map((mc) => {
                    const active = selectedColors.includes(mc.code);
                    return (
                      <button
                        type="button"
                        key={mc.code}
                        onClick={() => toggleColorFilter(mc.code)}
                        title={`Filter by ${mc.name} (${mc.code})`}
                        aria-pressed={active}
                        className={`chip${active ? ' is-active' : ''}`}
                      >
                        <span className={`mana-dot mana-${mc.code}`}>{mc.code}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="chip-row no-scrollbar" role="group" aria-label="Card type">
                {CARD_TYPES.map((type) => (
                  <button
                    type="button"
                    key={type}
                    onClick={() => setSelectedType(type)}
                    aria-pressed={selectedType === type}
                    className={`chip${selectedType === type ? ' is-active' : ''}`}
                  >
                    {type}
                  </button>
                ))}
              </div>

              <div className="price-filter">
                <select id="card-price-currency" value={priceCurrency} onChange={(event) => setPriceCurrency(event.target.value)} aria-label="Price currency" className="cm-input">
                  <option value="usd">USD</option>
                  <option value="eur">EUR</option>
                </select>
                <input aria-label="Minimum card price" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Min price" value={minPrice} onChange={(event) => setMinPrice(event.target.value)} className="cm-input" />
                <input aria-label="Maximum card price" type="number" inputMode="decimal" min="0" step="0.01" placeholder="Max price" value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} className="cm-input" />
              </div>
            </div>
          </div>

          <div className="browser-results">
            {searchResults.length === 0 ? (
              <div className="browser-empty">
                <Search aria-hidden="true" />
                <strong>{searchError || 'No Magic cards matched'}</strong>
                {!searchError && <p>Try a card name like &ldquo;Sol Ring&rdquo; or &ldquo;Atraxa&rdquo;, or clear the active filters.</p>}
              </div>
            ) : (
              searchResults.map((card) => {
                const faceIdx = cardFaceMap[card.id] || 0;
                const imgUrl = getCardImage(card, faceIdx);
                const canFlip = isDoubleFaced(card);
                const isLegendary =
                  (card.type_line || '').includes('Legendary') &&
                  ((card.type_line || '').includes('Creature') ||
                    (card.oracle_text || '').includes('can be your commander'));

                return (
                  <div
                    key={card.id}
                    onClick={() => {
                      setInspectedCard(card);
                      if (!isCompact) setShowInspector(true);
                    }}
                    className={`result-card${inspectedCard?.id === card.id ? ' is-selected' : ''}`}
                  >
                    <div className="result-thumb">
                      <img
                        src={imgUrl}
                        alt={card.name}
                        loading="lazy"
                        onError={(e) => repairCardImage(card, e, faceIdx)}
                      />
                      {canFlip && (
                        <button
                          type="button"
                          onClick={(e) => toggleCardFlip(card.id, e)}
                          title="Flip Double-Faced Card"
                          aria-label="Flip double-faced card"
                          className="result-flip"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    <div className="result-info">
                      <div>
                        <div className="result-title">
                          <h4>{card.name}</h4>
                          <ManaCostBadges
                            manaCost={
                              card.mana_cost || card.card_faces?.[faceIdx]?.mana_cost
                            }
                            size="sm"
                          />
                        </div>
                        <p className="result-type">{card.type_line}</p>
                      </div>

                      <div className="result-foot">
                        <span className="result-price">
                          {(minPrice !== '' || maxPrice !== '')
                            ? (card.prices?.[priceCurrency] != null ? `${priceCurrency === 'eur' ? '€' : '$'}${card.prices[priceCurrency]}` : '—')
                            : card.prices?.eur
                            ? `€${card.prices.eur}`
                            : card.prices?.usd
                            ? `$${card.prices.usd}`
                            : '—'}
                        </span>

                        {activeDeck.id && <div className="result-actions" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => addCardToDeck(card, 'mainboard')}
                            className="cm-btn cm-btn-sm cm-btn-primary"
                            title="Add to Mainboard"
                          >
                            <Plus className="w-3 h-3" />
                            Main
                          </button>

                          {activeDeck.format === 'commander' && isLegendary ? (
                            <button
                              type="button"
                              onClick={() => addCardToDeck(card, 'commander')}
                              className="cm-btn cm-btn-sm"
                              title="Set as Deck Commander"
                            >
                              <Crown className="w-3 h-3" />
                              Cmdr
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => addCardToDeck(card, 'sideboard')}
                              className="cm-btn cm-btn-sm"
                              title="Add to Sideboard"
                            >
                              <Plus className="w-3 h-3" />
                              Side
                            </button>
                          )}
                        </div>}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* CENTER WORKSPACE (6 cols): DECK HEADER, STATUS & VISUAL STACKS   */}
        {/* ---------------------------------------------------------------- */}
        {!activeDeck.id ? (
          <div className="empty-deck-message p-4 text-slate-300">
            {decksLoading ? 'Loading decks...' : 'No decks yet. Create a new deck to get started.'}
          </div>
        ) : (
        <section className="game-table">
          <div className="deck-hero">
            <div className="deck-hero-top">
              <input
                type="text"
                value={activeDeck.name}
                onChange={(e) =>
                   setDecks((current) =>
                     current.map((deck) =>
                       deck.id === activeDeck.id ? { ...deck, name: e.target.value } : deck
                     )
                   )
                }
                onBlur={(e) => {
                   if (!activeDeck.id) return;
                   deckFetch(`/api/decks/${encodeURIComponent(activeDeck.id)}`, {
                     method: 'PATCH',
                     headers: { 'Content-Type': 'application/json' },
                     body: JSON.stringify({ action: 'set-name', name: e.target.value })
                   });
                }}
                className="deck-name-input"
                aria-label="Deck Name"
              />
              <div className="segmented format-selector" role="group" aria-label="Deck format">
                {['commander', 'modern', 'standard'].map((fmt) => (
                  <button
                    type="button"
                    key={fmt}
                    onClick={() => handleFormatChange(fmt)}
                    aria-pressed={activeDeck.format === fmt}
                    className={`segmented-item${activeDeck.format === fmt ? ' is-active' : ''}`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="deck-actions" role="group" aria-label="Current deck actions">
              <button
                type="button"
                onClick={() => {
                  startNewOpeningHand(0);
                  setShowPlaytestModal(true);
                }}
                className="cm-btn"
                title="Test Hand"
              >
                <Shuffle className="w-4 h-4" /> <span>Test hand</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSeparatedStacks((current) => !current)}
                className={`cm-btn${showSeparatedStacks ? ' cm-btn-active' : ''}`}
                title={showSeparatedStacks ? 'Show one card stack' : 'Arrange cards by type'}
                aria-pressed={showSeparatedStacks}
              >
                <LayoutGrid className="w-4 h-4" /> <span>{showSeparatedStacks ? 'Single stack' : 'Stacks'}</span>
              </button>
              <button type="button" onClick={() => openPostDialog()} className="cm-btn" title="Share this deck with the community">
                <Share2 className="w-4 h-4" /> <span>Share</span>
              </button>
              <button type="button" onClick={() => cloneActiveDeck().catch((error) => triggerToast(error.message, 'warn'))} className="cm-btn" title="Clone deck">
                <Copy className="w-4 h-4" /> <span>Clone</span>
              </button>
              <button type="button" onClick={() => setShowCompareModal(true)} className="cm-btn" title="Compare decks">
                <ArrowRightLeft className="w-4 h-4" /> <span>Compare</span>
              </button>
              <button type="button" onClick={() => setShowVersionsModal(true)} className="cm-btn" title="Deck versions">
                <RotateCcw className="w-4 h-4" /> <span>Versions</span>
              </button>
            </div>

            <div className="deck-hero-status">
              <button
                type="button"
                onClick={() => setShowRulesPopup(true)}
                className={`rule-chip ${
                  validation.overall === 'legal'
                    ? 'is-legal'
                    : validation.overall === 'incomplete'
                    ? 'is-incomplete'
                    : 'is-illegal'
                }`}
              >
                {validation.overall === 'legal' ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : (
                  <ShieldAlert className="w-4 h-4" />
                )}
                <span>
                  {validation.overall === 'legal'
                    ? `${activeDeck.format.toUpperCase()} LEGAL`
                    : validation.overall === 'incomplete'
                    ? 'DECK INCOMPLETE'
                    : 'RULE VIOLATION'}
                </span>
                <ChevronRight className="w-3.5 h-3.5 opacity-70" />
              </button>

              <dl className="deck-stats">
                <div>
                  <dt>Mainboard</dt>
                  <dd>
                    {activeDeck.format === 'commander'
                      ? `${validation.counts.totalMainAndCommander} / 100`
                      : `${validation.counts.mainCount} / 60`}
                  </dd>
                </div>
                {activeDeck.format !== 'commander' && (
                  <div>
                    <dt>Sideboard</dt>
                    <dd>{validation.counts.sideCount} / 15</dd>
                  </div>
                )}
                <div>
                  <dt>Avg CMC</dt>
                  <dd>{analytics.avgCmc}</dd>
                </div>
                <div>
                  <dt>Value</dt>
                  <dd>
                    <span className="price-tag is-eur">€{analytics.totalEur}</span>{' '}
                    <span className="price-tag is-usd">${analytics.totalUsd}</span>
                  </dd>
                </div>
              </dl>

              {activeDeck.format === 'commander' && (
                <button
                  type="button"
                  onClick={handleInjectDemoViolation}
                  className="cm-btn cm-btn-sm cm-btn-danger-ghost"
                  title="Inject an off-color Black card (Demonic Tutor) to test the live Rules Engine!"
                >
                  Test Rule Alert
                </button>
              )}
            </div>
          </div>

          {/* Whole-deck analytics */}
          <div className="deck-analytics" aria-label="Deck analytics">
            <div className="deck-analytics-section deck-analytics-curve">
              <span className="deck-analytics-label">Mana curve</span>
              <div className="mini-curve" aria-label={`Average CMC ${analytics.avgCmc}`}>
                {analytics.curveBins.map((bin) => {
                  const maxCount = Math.max(
                    1,
                    ...analytics.curveBins.map((item) => item.count)
                  );
                  return (
                    <div className="mini-curve-column" key={bin.cmc}>
                      <span
                        className="mini-curve-bar"
                        style={{ height: `${Math.max(6, (bin.count / maxCount) * 72)}px` }}
                      />
                      <span className="mini-curve-label">{bin.cmc}</span>
                    </div>
                  );
                })}
              </div>
              <div className="mini-curve-average" aria-label="Average mana value">
                <span>AVG</span>
                <strong>{analytics.avgCmc}</strong>
              </div>
            </div>

            <div className="deck-analytics-section deck-analytics-colors">
              <span className="deck-analytics-label">Identity</span>
              <div className="mini-colors">
                {analytics.colorPieData.length === 0 && <span className="note">Colorless</span>}
                {analytics.colorPieData.map((item) => (
                  <div
                    className="mini-color"
                    key={item.code}
                    title={`${item.name}: ${item.value}`}
                  >
                    <span
                      className="mini-color-dot"
                      style={{ backgroundColor: item.accent }}
                    />
                    <span>{item.value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="deck-analytics-section deck-analytics-types">
              <span className="deck-analytics-label">Types</span>
              <div className="mini-types">
                {Object.entries(analytics.typeCounts).map(([type, count]) => (
                  <div className="mini-type" key={type}>
                    <span>{type}</span>
                    <strong>{count}</strong>
                  </div>
                ))}
              </div>
            </div>

          </div>

          <div className="deck-stage">
          {/* Card stack */}
          <div
              ref={cardFanRef}
              className={`card-fan${showSeparatedStacks ? ' is-separated' : ''}`}
              aria-label="Cards in the deck"
              onTouchStart={(event) => {
                const touch = event.touches[0];
                setTouchStart({ x: touch.clientX, y: touch.clientY });
              }}
              onTouchEnd={(event) => {
                if (showSeparatedStacks) return;
                if (!touchStart || !fanEntries.length) return;
                const touch = event.changedTouches[0];
                const deltaX = touch.clientX - touchStart.x;
                const deltaY = touch.clientY - touchStart.y;
                setTouchStart(null);

                if (Math.abs(deltaX) < 38 || Math.abs(deltaX) < Math.abs(deltaY)) return;
                setFanIndex((current) =>
                  deltaX < 0
                    ? (current + 1) % fanEntries.length
                    : (current - 1 + fanEntries.length) % fanEntries.length
                );
              }}
            >
              {showSeparatedStacks ? (
                cardTypeStacks.length > 0 ? (
                  <div className="card-stack-groups" aria-label="Cards arranged by type">
                    {cardTypeStacks.map((stack, stackIndex) => (
                      <section
                        className="card-type-stack"
                        key={stack.label}
                        style={{ '--stack-index': stackIndex }}
                        data-stack-index={stackIndex}
                        aria-label={`${stack.label}, ${stack.count} cards`}
                        onTouchStart={(event) => {
                          const touch = event.touches[0];
                          setMiniTouchStart({ x: touch.clientX, y: touch.clientY, label: stack.label });
                        }}
                        onTouchEnd={(event) => {
                          if (!miniTouchStart || miniTouchStart.label !== stack.label) return;
                          const touch = event.changedTouches[0];
                          const deltaX = touch.clientX - miniTouchStart.x;
                          const deltaY = touch.clientY - miniTouchStart.y;
                          setMiniTouchStart(null);
                          if (Math.abs(deltaX) < 38 || Math.abs(deltaX) < Math.abs(deltaY)) return;
                          const miniIndex = miniFanIndices[stack.label] || 0;
                          const forward = deltaX < 0;
                          const nextIndex = forward
                            ? (miniIndex + 1) % stack.entries.length
                            : (miniIndex - 1 + stack.entries.length) % stack.entries.length;
                          setMiniFanIndices((current) => ({
                            ...current,
                            [stack.label]: nextIndex
                          }));
                          setInspectedCard(stack.entries[nextIndex].card);
                        }}
                      >
                        <div className="card-type-stack-header">
                          <span>{stack.label}</span>
                          <strong>{stack.count}</strong>
                        </div>
                        <div className="card-type-stack-cards">
                          {stack.entries.map((entry, entryIndex) => {
                            const miniIndex = miniFanIndices[stack.label] || 0;
                            const offset = (
                              entryIndex - miniIndex + stack.entries.length
                            ) % stack.entries.length;
                            if (offset > 3) return null;

                            return (
                              <button
                                type="button"
                                className={`separated-card ${
                                  offset === 0 ? 'is-selected' : ''
                                }`}
                                key={`${entry.zone}-${entry.card.id}-${entry.card.name}`}
                                style={{ '--card-index': offset, zIndex: 10 - offset }}
                                onClick={() => {
                                  setMiniFanIndices((current) => ({
                                    ...current,
                                    [stack.label]: entryIndex
                                  }));
                                  setFanIndex(
                                    Math.max(0, fanEntries.findIndex(
                                      (item) =>
                                        item.card.id === entry.card.id &&
                                        item.card.name === entry.card.name
                                    ))
                                  );
                                  setInspectedCard(entry.card);
                                  if (!isCompact) setShowInspector(true);
                                }}
                                title={`${entry.card.name} — ${entry.quantity}×`}
                              >
                                <img
                                  src={getCardImage(entry.card, cardFaceMap[entry.card.id] || 0)}
                                  alt={entry.card.name}
                                  onError={(event) =>
                                    repairCardImage(entry.card, event, cardFaceMap[entry.card.id] || 0)
                                  }
                                />
                                {entry.quantity > 1 && (
                                  <span className="fan-card-count">{entry.quantity}</span>
                                )}
                              </button>
                            );
                          })}
                          <span className="mini-stack-status">
                            {(miniFanIndices[stack.label] || 0) + 1}/{stack.entries.length}
                          </span>
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className="empty-table">No cards on the table</div>
                )
              ) : fanEntries.length > 0 ? (
                <>
                  {fanEntries.map(({ card, quantity, zone }, index) => {
                    const offset =
                      (index - fanIndex + fanEntries.length) % fanEntries.length;
                    const isVisible = offset <= 3;

                    if (!isVisible) return null;

                    return (
                      <button
                        key={`${zone}-${card.name}`}
                        type="button"
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', `${zone}:${card.name}`);
                        }}
                        onDragOver={(event) => {
                          event.preventDefault();
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const source = event.dataTransfer
                            .getData('text/plain')
                            .split(':');
                          const sourceName = source.slice(1).join(':');
                          const sourceZone = source[0];
                          if (sourceName && sourceZone !== zone) {
                            moveCardZone(card, sourceZone, zone);
                          }
                          setFanIndex(index);
                        }}
                        className={`stack-card ${
                          offset === 0 ? 'is-current' : ''
                        }`}
                        style={{
                          '--card-offset': offset,
                          zIndex: 20 - offset,
                          transform: `translateX(${offset * 16}px) translateY(${offset * 16}px) rotate(${offset * 1.1}deg) scale(${offset === 0 ? 1 : 0.985 - offset * 0.012})`,
                        }}
                        onClick={() => {
                          setFanIndex(index);
                          setInspectedCard(card);
                          if (isCompact) {
                            if (offset === 0) {
                              setShowCardBrowser(false);
                              setShowInspector(true);
                            }
                            return;
                          }
                          setShowInspector((open) =>
                            inspectedCard?.id === card.id ? !open : true
                          );
                        }}
                        title={`${card.name} — drag to reorder`}
                      >
                        <img
                          src={getCardImage(card, cardFaceMap[card.id] || 0)}
                          alt={card.name}
                          draggable="false"
                          onError={(e) =>
                            repairCardImage(card, e, cardFaceMap[card.id] || 0)
                          }
                        />
                        {quantity > 1 && (
                          <span className="fan-card-count">{quantity}</span>
                        )}
                        {zone === 'commander' && (
                          <span className="fan-card-zone">
                            <Crown className="w-3 h-3" />
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <div className="stack-status">
                    <button
                      type="button"
                      onClick={() => setFanIndex((current) => (current - 1 + fanEntries.length) % fanEntries.length)}
                      aria-label="Previous card"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="stack-status-count">{fanIndex + 1} / {fanEntries.length}</span>
                    <button
                      type="button"
                      onClick={() => setFanIndex((current) => (current + 1) % fanEntries.length)}
                      aria-label="Next card"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              ) : (
                <div className="empty-table">No cards on the table</div>
              )}
            </div>

          <aside className="deck-table-panel" aria-label="Deck card table">
            <div className="deck-list-header">
              <span>Deck list</span>
              <strong>{activeDeck.entries.reduce((sum, entry) => sum + entry.quantity, 0)}</strong>
            </div>
            <div className="deck-list-scroll" ref={deckListScrollRef}>
              {activeDeck.entries.length === 0 && (
                <p className="note p-3">Your deck is empty. Open the card browser to add cards.</p>
              )}
              {DECK_ZONES.map(({ zone: groupZone, label }) => {
                const rows = activeDeck.entries.filter((entry) => entry.zone === groupZone);
                if (!rows.length) return null;
                return (
                  <div key={groupZone}>
                    <div className="deck-list-group">
                      <span>{label}</span>
                      <span>{rows.reduce((sum, entry) => sum + entry.quantity, 0)}</span>
                    </div>
                    {rows.map(({ card, quantity, zone }) => (
                      <div
                        key={`${zone}-${card.id}-${card.name}`}
                        data-deck-card-id={card.id}
                        className={`deck-list-row${inspectedCard?.id === card.id ? ' is-selected' : ''}`}
                      >
                        <button
                          type="button"
                          className="deck-list-main"
                          onClick={() => {
                            setInspectedCard(card);
                            if (!isCompact) setShowInspector(true);
                            setFanIndex(
                              Math.max(
                                0,
                                fanEntries.findIndex(
                                  (entry) =>
                                    entry.card.id === card.id &&
                                    entry.card.name === card.name
                                )
                              )
                            );
                          }}
                        >
                          <img
                            src={getCardImage(card, cardFaceMap[card.id] || 0)}
                            alt=""
                            onError={(event) =>
                              repairCardImage(card, event, cardFaceMap[card.id] || 0)
                            }
                          />
                          <span className="deck-list-text">
                            <span className="deck-list-name">{card.name}</span>
                            <ManaCostBadges manaCost={card.mana_cost} size="sm" />
                          </span>
                        </button>
                        {zone === 'commander' ? (
                          <span className="qty-fixed" title="Commander"><Crown className="w-3.5 h-3.5" />Cmdr</span>
                        ) : (
                          <div className="qty-stepper" role="group" aria-label={`Quantity of ${card.name}`}>
                            <button
                              type="button"
                              onClick={() => changeCardQuantity(card.name, zone, -1)}
                              aria-label={quantity > 1 ? `Remove one ${card.name}` : `Remove ${card.name} from deck`}
                              title={quantity > 1 ? 'Remove one' : 'Remove from deck'}
                            >
                              {quantity > 1 ? <Minus className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                            </button>
                            <span aria-live="polite">{quantity}</span>
                            <button
                              type="button"
                              onClick={() => changeCardQuantity(card.name, zone, 1)}
                              aria-label={`Add one ${card.name}`}
                              title="Add one"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </aside>
          </div>
        </section>
        )}

        {/* ---------------------------------------------------------------- */}
        {/* RIGHT PANEL (3 cols): CARD INSPECTOR, ANALYTICS & RULES CHECKLIST */}
        {/* ---------------------------------------------------------------- */}
        <aside className={`panel card-inspector${showInspector ? ' is-open' : ''}`} aria-label="Card inspector">
          <button
            type="button"
            className="panel-resize-handle panel-resize-handle-left"
            onPointerDown={(event) => startPanelDrag(event, 'right')}
            onPointerMove={movePanelDrag}
            onPointerUp={endPanelDrag}
            onPointerCancel={endPanelDrag}
            onLostPointerCapture={endPanelDrag}
            aria-label="Resize card inspector"
            title="Drag to resize or close card inspector"
          />
          <div className="panel-head">
            <h2 className="panel-title"><Eye className="w-4 h-4" />Inspector</h2>
            <span className="panel-head-spacer" />
            {isDoubleFaced(inspectedCard) && (
              <button type="button" onClick={() => toggleCardFlip(inspectedCard.id)} className="cm-btn cm-btn-sm">
                <RefreshCw className="w-3 h-3" />
                Flip
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowInspector(false)}
              className="cm-icon-btn"
              title="Close card inspector"
              aria-label="Close card inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="panel-body">
            {inspectedCard ? (
              <>
                <div className="inspector-card-image">
                  <img
                    src={getCardImage(
                      inspectedCard,
                      cardFaceMap[inspectedCard.id] || 0
                    )}
                    alt={inspectedCard.name}
                    onError={(e) =>
                      repairCardImage(
                        inspectedCard,
                        e,
                        cardFaceMap[inspectedCard.id] || 0
                      )
                    }
                  />
                </div>

                <div className="surface space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-extrabold">{inspectedCard.name}</h3>
                    <ManaCostBadges manaCost={inspectedCard.mana_cost} size="sm" />
                  </div>
                  <p className="text-xs font-semibold text-amber-300">{inspectedCard.type_line}</p>
                  <p className="note">Data: {cardSourceLabel(inspectedCard.card_data_source)}</p>
                  <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed max-h-32 overflow-y-auto pr-1">
                    {inspectedCard.oracle_text ||
                      inspectedCard.card_faces?.[0]?.oracle_text ||
                      'No Oracle text.'}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="price-tag is-eur">€{inspectedCard.prices?.eur || '0.20'}</span>
                      <span className="price-tag is-usd">${inspectedCard.prices?.usd || '0.25'}</span>
                    </div>
                    {activeDeck.id && (
                      <button type="button" onClick={() => addCardToDeck(inspectedCard, 'mainboard')} className="cm-btn cm-btn-sm cm-btn-primary">
                        <Plus className="w-3 h-3" /> Add to deck
                      </button>
                    )}
                  </div>
                </div>

                <div className="surface link-list space-y-1.5 text-xs">
                  <h3 className="font-bold text-slate-200">Also in decks</h3>
                  {decks.filter((deck) => deck.id !== activeDeck.id && deck.entries?.some(
                    (entry) => entry.card?.name?.toLowerCase() === inspectedCard.name.toLowerCase()
                  )).map((deck) => (
                    <div key={deck.id}>
                      <a href={`#/deck/${encodeURIComponent(deck.id)}`} onClick={() => setActiveDeckId(deck.id)}>{deck.name}</a>
                      <span className="text-slate-400"> · {profile?.displayName || 'Guest'} (your deck)</span>
                    </div>
                  ))}
                  {cardDecksError ? <p role="alert" className="note is-warn">Could not load community decks: {cardDecksError}</p> : !cardDecks ? (
                    <p role="status" className="note">Loading community decks...</p>
                  ) : (
                    <>
                      {cardDecks.decks.map((deck) => (
                        <div key={deck.id}>
                          <a href={`#/community/deck/${encodeURIComponent(deck.id)}`}>{deck.title}</a>
                          <span className="text-slate-400"> · {deck.author.displayName} (community)</span>
                        </div>
                      ))}
                      {!cardDecks.total && <p className="note">No community decks contain this card.</p>}
                      {cardDecks.pages > 1 && (
                        <div className="pager">
                          <button type="button" disabled={cardDeckPage <= 1} onClick={() => setCardDeckPage((page) => page - 1)} className="cm-btn cm-btn-sm">Previous</button>
                          <span>Page {cardDecks.page} of {cardDecks.pages}</span>
                          <button type="button" disabled={cardDeckPage >= cardDecks.pages} onClick={() => setCardDeckPage((page) => page + 1)} className="cm-btn cm-btn-sm">Next</button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <p className="inspector-empty">Select a card from the deck or the browser to inspect it.</p>
            )}

            {activeDeck.id && <div className="surface space-y-3">
              <div className="segmented is-block" role="tablist" aria-label="Deck insights">
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'analytics'}
                  onClick={() => setRightTab('analytics')}
                  className={`segmented-item${rightTab === 'analytics' ? ' is-active' : ''}`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  Analytics
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'rules'}
                  onClick={() => setRightTab('rules')}
                  className={`segmented-item${rightTab === 'rules' ? ' is-active' : ''}`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Rules
                  {validation.overall !== 'legal' && <span className="status-dot" aria-label="Needs attention" />}
                </button>
              </div>

              {rightTab === 'analytics' ? (
                <div className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-slate-300">Mana curve (non-land)</span>
                      <span className="text-[11px] text-amber-300 font-semibold">Avg {analytics.avgCmc} CMC</span>
                    </div>
                    <div className="h-36 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={analytics.curveBins} margin={{ top: 5, right: 5, left: -24, bottom: 0 }}>
                          <XAxis dataKey="cmc" stroke="#8fa3ae" fontSize={11} tickLine={false} />
                          <YAxis stroke="#6b7f8b" fontSize={10} tickLine={false} allowDecimals={false} />
                          <RechartsTooltip
                            cursor={{ fill: 'rgba(238, 237, 230, 0.06)' }}
                            contentStyle={{
                              backgroundColor: '#121a22',
                              border: '1px solid #2a3945',
                              borderRadius: '6px',
                              fontSize: '12px'
                            }}
                          />
                          <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                            {analytics.curveBins.map((entry, idx) => (
                              <Cell key={idx} fill={entry.count > 0 ? '#91adbc' : '#1c2832'} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-bold text-slate-300 block mb-2">Color identity</span>
                    <div className="space-y-1.5">
                      {analytics.colorPieData.length === 0 && <p className="note">Colorless</p>}
                      {analytics.colorPieData.map((item) => (
                        <div key={item.code} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className="w-3 h-3 rounded-full" style={{ backgroundColor: item.accent }} />
                            <span className="text-slate-300 font-medium">{item.name}</span>
                          </div>
                          <span className="font-bold text-slate-200">{item.value} cards</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-800">
                    <span className="text-xs font-bold text-slate-300 block mb-2">Card types</span>
                    <div className="mini-types">
                      {Object.entries(analytics.typeCounts).map(([type, count]) => (
                        <div className="mini-type" key={type}>
                          <span>{type}</span>
                          <strong>{count}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="note">
                    Automated validation against official <strong className="uppercase">{activeDeck.format}</strong> rules.
                  </p>
                  <RuleChecks checks={validation.checks} />
                  {!profile && (
                    <button type="button" onClick={handleResetDemoDecks} className="cm-btn cm-btn-sm">
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset demo decks
                    </button>
                  )}
                </div>
              )}
            </div>}
          </div>
        </aside>
      </main>

      {isCompact && (
        <nav className="mobile-tabbar" aria-label="Mobile navigation">
          <button
            type="button"
            className={`mobile-tab${mobileTab === 'deck' ? ' is-active' : ''}`}
            onClick={() => goMobileTab('deck')}
            aria-current={mobileTab === 'deck' ? 'page' : undefined}
          >
            <Hammer />
            <span>Deck</span>
          </button>
          <button
            type="button"
            className={`mobile-tab${mobileTab === 'cards' ? ' is-active' : ''}`}
            onClick={() => goMobileTab('cards')}
            aria-current={mobileTab === 'cards' ? 'page' : undefined}
          >
            <Search />
            <span>Cards</span>
          </button>
          <button
            type="button"
            className={`mobile-tab${mobileTab === 'inspect' ? ' is-active' : ''}`}
            onClick={() => goMobileTab('inspect')}
            aria-current={mobileTab === 'inspect' ? 'page' : undefined}
          >
            <Eye />
            <span>Inspect</span>
          </button>
          <button
            type="button"
            className={`mobile-tab${mobileTab === 'community' ? ' is-active' : ''}`}
            onClick={() => goMobileTab('community')}
            aria-current={mobileTab === 'community' ? 'page' : undefined}
          >
            <Users />
            <span>Community</span>
          </button>
        </nav>
      )}

      {/* ================================================================== */}
      {/* COMMUNITY: BROWSE / DECK DETAIL                                    */}
      {/* ================================================================== */}
      {inCommunity && (
        <CommunityPage
          route={route}
          profile={profile}
          ensureProfile={ensureProfile}
          notify={triggerToast}
          refreshToken={communityVersion}
          onShare={() => openPostDialog()}
          onEdit={(deck) => openPostDialog(deck)}
        />
      )}

      {nameDialog && (
        <SignInModal onClose={() => setNameDialog(false)} />
      )}

      {postDialog && (
        <PostDeckModal
          decks={decks}
          activeDeckId={activeDeck.id}
          editing={postDialog.editing}
          profile={profile}
          onClose={() => setPostDialog(null)}
          onSaved={(id, wasEdit) => {
            setPostDialog(null);
            setCommunityVersion((version) => version + 1);
            triggerToast(wasEdit ? 'Post updated.' : 'Your deck is now live in the community!');
            window.location.hash = `#/community/deck/${encodeURIComponent(id)}`;
          }}
        />
      )}

      {/* ================================================================== */}
      {/* MODAL 1: OPENING HAND & LONDON MULLIGAN SIMULATOR                  */}
      {/* ================================================================== */}
      {showPlaytestModal && (
        <Modal
          title="Opening Hand & Mulligan Simulator"
          subtitle={`Shuffled from ${activeDeck.name} • Mulligans: ${mulliganCount} • Library: ${playtestLibrary.length} cards`}
          icon={Shuffle}
          onClose={() => setShowPlaytestModal(false)}
          size="2xl"
          closeLabel="Close playtest"
        >
          <div className="cm-modal-body">
            <div className="hand-grid">
              {playtestHand.map((card, idx) => (
                <div key={`${card.id}-${idx}`} className="hand-card">
                  <img
                    src={getCardImage(card)}
                    alt={card.name}
                    onError={(e) => repairCardImage(card, e)}
                  />
                  <span className="hand-card-name">{card.name}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaytestHand((current) => current.filter((_, handIndex) => handIndex !== idx));
                      setPlaytestBattlefield((current) => [...current, card]);
                    }}
                    className="cm-btn cm-btn-sm cm-btn-block"
                  >
                    Play
                  </button>
                </div>
              ))}
            </div>

            <div className="zone-grid">
              {[
                ['Battlefield', playtestBattlefield, setPlaytestBattlefield],
                ['Graveyard', playtestGraveyard, setPlaytestGraveyard],
                ['Exile', playtestExile, setPlaytestExile]
              ].map(([title, cards, setter]) => (
                <div key={title} className="zone-box">
                  <div className="zone-box-head">
                    <span>{title}</span><span>{cards.length}</span>
                  </div>
                  <div className="zone-cards">
                    {cards.map((card, index) => (
                      <button
                        type="button"
                        key={`${card.id}-${index}`}
                        title={`Return ${card.name} to hand`}
                        onClick={() => {
                          setter((current) => current.filter((_, cardIndex) => cardIndex !== index));
                          setPlaytestHand((current) => [...current, card]);
                        }}
                        className="chip"
                      >
                        {card.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="playtest-foot">
              <div className="btn-row">
                <button
                  type="button"
                  onClick={() => {
                    setPlaytestTurn((current) => current + 1);
                    setPlaytestMana(playtestTurn);
                    drawOnePlaytestCard();
                  }}
                  className="cm-btn"
                >
                  Next turn ({playtestTurn + 1})
                </button>
                <button type="button" onClick={() => setPlaytestMana((current) => current + 1)} className="cm-btn">
                  Mana {playtestMana}
                </button>
                <button type="button" onClick={() => startNewOpeningHand(0)} className="cm-btn cm-btn-primary">
                  <Shuffle className="w-4 h-4" />
                  New 7-card hand
                </button>
                <button type="button" onClick={() => startNewOpeningHand(mulliganCount + 1)} className="cm-btn">
                  Mulligan to {Math.max(1, 7 - (mulliganCount + 1))}
                </button>
                <button type="button" onClick={drawOnePlaytestCard} className="cm-btn">
                  Draw 1 card
                </button>
              </div>
              <span className="note">
                Lands in hand:{' '}
                <strong className="text-emerald-400">
                  {
                    playtestHand.filter((c) =>
                      (c.type_line || '').toLowerCase().includes('land')
                    ).length
                  }
                </strong>{' '}
                / {playtestHand.length}
              </span>
            </div>
          </div>
        </Modal>
      )}

      {/* ================================================================== */}
      {/* MODAL 2: MTG ARENA IMPORT / EXPORT                                 */}
      {/* ================================================================== */}
      {showImportExportModal && (
        <Modal
          title="Decklist Import & Export"
          subtitle="Export the selected deck or import a list into a new deck using the name and format from New Deck."
          icon={ArrowRightLeft}
          onClose={() => { if (!isImporting) setShowImportExportModal(false); }}
          size="2xl"
          closeLabel="Back to New Deck"
        >
          <div className="cm-modal-body">
            <div className="two-col">
              <div className="col-stack">
                <div className="col-head">
                  <label htmlFor="decklist-export">
                    {activeDeck.id ? `Export: ${activeDeck.name}` : 'No deck selected to export'}
                  </label>
                  <div className="btn-row">
                    <select
                      value={exportFormat}
                      onChange={(event) => setExportFormat(event.target.value)}
                      className="cm-input"
                      aria-label="Export format"
                    >
                      <option value="arena">MTG Arena</option>
                      <option value="moxfield">Moxfield</option>
                      <option value="mtgo">MTGO</option>
                      <option value="csv">CSV</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleCopyExport}
                      disabled={!activeDeck.id || !exportedArenaText}
                      className="cm-btn cm-btn-primary"
                    >
                      {copiedExport ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy list
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <textarea
                  id="decklist-export"
                  readOnly
                  value={exportedArenaText}
                  className="cm-input mono-area"
                />
              </div>

              <div className="col-stack">
                <div className="col-head">
                  <label htmlFor={importMode === 'link' ? 'decklist-import-link' : 'decklist-import'}>
                    Import new deck: {newDeckName.trim() || '(enter a deck name)'}
                  </label>
                  <button
                    type="button"
                    onClick={handleImportDeckText}
                    disabled={isImporting}
                    className="cm-btn cm-btn-primary"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {isImporting ? 'Resolving via Scryfall...' : 'Import new deck'}
                  </button>
                </div>
                <div className="segmented">
                  <button type="button" onClick={() => { setImportMode('text'); setImportError(''); }} className={`segmented-item${importMode === 'text' ? ' is-active' : ''}`}>Decklist text</button>
                  <button type="button" onClick={() => { setImportMode('link'); setImportError(''); }} className={`segmented-item${importMode === 'link' ? ' is-active' : ''}`}>Deck link</button>
                </div>
                {importMode === 'link' ? (
                  <>
                    <input
                      id="decklist-import-link"
                      type="url"
                      value={importLink}
                      onChange={(e) => { setImportLink(e.target.value); setImportError(''); }}
                      placeholder="https://www.moxfield.com/decks/..."
                      className="cm-input"
                    />
                    <p className="note">Paste a public Moxfield or Archidekt deck link. Private decks and unsupported links cannot be imported.</p>
                  </>
                ) : (
                  <>
                    <textarea
                      id="decklist-import"
                      value={importText}
                      onChange={(e) => { setImportText(e.target.value); setImportError(''); }}
                      placeholder={`Commander\n1 Niv-Mizzet, Parun\n\nDeck\n1 Sol Ring\n1 Counterspell\n\nSideboard\n1 Lightning Bolt`}
                      className="cm-input mono-area"
                    />
                    <p className="note">Use Commander, Deck and Sideboard headings to assign zones. Card data comes from Scryfall or the local snapshot if rate-limited.</p>
                  </>
                )}
                {importError && <p role="alert" className="note is-error">{importError}</p>}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* ================================================================== */}
      {/* MODAL 3: NEW DECK MODAL                                            */}
      {/* ================================================================== */}
      {showNewDeckModal && !showImportExportModal && (
        <Modal title="Create New Deck" icon={Plus} onClose={() => setShowNewDeckModal(false)} size="md" closeLabel="Close new deck">
          <form onSubmit={handleCreateDeck} className="cm-form">
            <div className="cm-field">
              <label htmlFor="new-deck-name">Deck name</label>
              <input
                id="new-deck-name"
                type="text"
                required
                autoFocus
                value={newDeckName}
                onChange={(e) => setNewDeckName(e.target.value)}
                placeholder="e.g., Atraxa Superfriends"
                className="cm-input"
              />
            </div>

            <div className="cm-field">
              <span id="new-deck-format-label" className="text-xs font-bold">Format & validation ruleset</span>
              <div className="segmented is-block" role="group" aria-labelledby="new-deck-format-label">
                {['commander', 'modern', 'standard'].map((fmt) => (
                  <button
                    type="button"
                    key={fmt}
                    onClick={() => setNewDeckFormat(fmt)}
                    aria-pressed={newDeckFormat === fmt}
                    className={`segmented-item${newDeckFormat === fmt ? ' is-active' : ''}`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            <div className="cm-modal-actions">
              <button
                type="button"
                onClick={() => { setImportError(''); setShowImportExportModal(true); }}
                className="cm-btn cm-btn-left"
              >
                <ArrowRightLeft className="w-4 h-4" /> Import / Export
              </button>
              <button type="button" onClick={() => setShowNewDeckModal(false)} className="cm-btn">
                Cancel
              </button>
              <button type="submit" className="cm-btn cm-btn-primary">
                Create deck
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* ================================================================== */}
      {/* MODAL 4: SCHOOL PROJECT SYSTEM ARCHITECTURE & TECH STACK OVERVIEW  */}
      {/* ================================================================== */}
      {showArchitectureModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-4xl w-full p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  School Project Defense Reference
                </span>
                <h2 className="text-lg font-extrabold text-slate-100">
                  ArcaneForge Full-Stack System Architecture
                </h2>
              </div>
              <button
                onClick={() => setShowArchitectureModal(false)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 font-bold text-sm">
                  <Globe className="w-4 h-4" />
                  1. React + Tailwind Client
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Manages optimistic deck state, real-time mana curve analytics (Recharts),
                  London Mulligan hand simulation, and lazy-loads card scans directly from
                  Scryfall&apos;s CDN (<code className="text-amber-300">cards.scryfall.io</code>).
                </p>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-violet-400 font-bold text-sm">
                  <Server className="w-4 h-4" />
                  2. FastAPI / Node.js Backend
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Exposes REST endpoints (<code className="text-violet-300">/api/decks</code>,{' '}
                  <code className="text-violet-300">/api/cards/search</code>), enforces
                  Commander/Modern legality rules on save, and parses MTG Arena text imports.
                </p>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-emerald-400 font-bold text-sm">
                  <Database className="w-4 h-4" />
                  3. PostgreSQL + JSONB Cache
                </div>
                <p className="text-slate-300 leading-relaxed">
                  Uses relational tables (<code className="text-emerald-300">users</code>,{' '}
                  <code className="text-emerald-300">decks</code>,{' '}
                  <code className="text-emerald-300">deck_cards</code>) joined with a local{' '}
                  <code className="text-emerald-300">cards</code> table storing Scryfall
                  double-faced layouts and prices in a <code className="text-emerald-300">JSONB</code> column.
                </p>
              </div>
            </div>

            <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-4 text-xs space-y-2">
              <h4 className="font-bold text-slate-200">
                Relational Database Schema Summary (PostgreSQL)
              </h4>
              <pre className="text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed">
{`CREATE TABLE cards (
  scryfall_id UUID PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  cmc NUMERIC(4,1) NOT NULL,
  type_line VARCHAR(255),
  color_identity VARCHAR(10)[],
  legalities JSONB,      -- {"commander": "legal", "modern": "legal"}
  prices JSONB           -- {"eur": "1.85", "usd": "1.99"}
);

CREATE TABLE decks (
  id UUID PRIMARY KEY,
  user_id UUID REFERENCES users(id),
  name VARCHAR(120) NOT NULL,
  format VARCHAR(32) NOT NULL -- 'commander' | 'modern' | 'standard'
);

CREATE TABLE deck_cards (
  deck_id UUID REFERENCES decks(id) ON DELETE CASCADE,
  card_id UUID REFERENCES cards(scryfall_id),
  zone VARCHAR(24) NOT NULL,  -- 'commander' | 'mainboard' | 'sideboard'
  quantity INT NOT NULL DEFAULT 1,
  PRIMARY KEY (deck_id, card_id, zone)
);`}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}