import React from 'react';

// Where a card's data came from; `card_data_source` on cards and `source` on search responses share these values.
const CARD_SOURCES = {
  'scryfall-live': { short: 'Scryfall live', long: 'Scryfall API (retrieved live)' },
  'scryfall-cache': { short: 'Scryfall cache', long: 'Scryfall API cache' },
  'oracle-file': { short: 'Local Oracle snapshot', long: 'Local Oracle snapshot (may be outdated)' }
};

export function cardSourceLabel(source, { short = false, stale = false } = {}) {
  const label = CARD_SOURCES[source]?.[short ? 'short' : 'long'];
  if (!label) return short ? 'Card source unknown' : 'Source unknown';
  return stale ? `${label} (stale)` : label;
}

// Categorize a card into primary deckbuilding group
export function getPrimaryCategory(typeLine = '') {
  const lower = typeLine.toLowerCase();
  if (lower.includes('land')) return 'Lands';
  if (lower.includes('creature')) return 'Creatures';
  if (lower.includes('planeswalker')) return 'Planeswalkers';
  if (lower.includes('instant') || lower.includes('sorcery')) return 'Instants & Sorceries';
  if (lower.includes('artifact') || lower.includes('enchantment') || lower.includes('battle')) return 'Artifacts & Enchantments';
  return 'Other Spells';
}

// Parse Scryfall mana cost string like "{2}{U}{U}{R}" into crisp visual badges
export function ManaCostBadges({ manaCost, size = 'sm' }) {
  if (!manaCost) return null;
  // Handle split/double-faced mana costs like "{1}{U} // {2}{R}"
  const parts = manaCost.split('//');
  const sizeClass = size === 'sm' ? '' : ' is-md';

  const renderSymbols = (str, groupIdx) => {
    const matches = str.match(/\{([^}]+)\}/g) || [];
    return matches.map((raw, idx) => {
      const symbol = raw.replace(/[{}]/g, '');
      let colorClass = '';
      if ('WUBRG'.includes(symbol) && symbol.length === 1) colorClass = ` mana-${symbol}`;
      else if (symbol.includes('/')) colorClass = ' mana-hybrid';

      return (
        <span
          key={`${groupIdx}-${idx}`}
          className={`mana-pip${sizeClass}${colorClass}`}
          title={`Mana symbol ${raw}`}
        >
          {symbol}
        </span>
      );
    });
  };

  return (
    <div className="inline-flex items-center gap-0.5 flex-wrap">
      {parts.map((part, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <span className="text-slate-500 text-xs mx-0.5">//</span>}
          {renderSymbols(part, idx)}
        </React.Fragment>
      ))}
    </div>
  );
}
