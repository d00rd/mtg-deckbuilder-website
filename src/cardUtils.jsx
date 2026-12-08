import React from 'react';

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
  const sizeClasses = size === 'sm'
    ? 'w-4 h-4 text-[10px]'
    : 'w-5 h-5 text-xs';

  const renderSymbols = (str, groupIdx) => {
    const matches = str.match(/\{([^}]+)\}/g) || [];
    return matches.map((raw, idx) => {
      const symbol = raw.replace(/[{}]/g, '');
      let styleClass = 'bg-slate-300 text-slate-900 border-slate-400';
      if (symbol === 'W') styleClass = 'bg-amber-100 text-amber-950 border-amber-300';
      else if (symbol === 'U') styleClass = 'bg-sky-500 text-white border-sky-300';
      else if (symbol === 'B') styleClass = 'bg-zinc-800 text-zinc-100 border-zinc-500';
      else if (symbol === 'R') styleClass = 'bg-rose-600 text-white border-rose-400';
      else if (symbol === 'G') styleClass = 'bg-emerald-600 text-white border-emerald-400';
      else if (symbol.includes('/')) styleClass = 'bg-gradient-to-br from-amber-300 to-sky-500 text-slate-950 border-white/50';

      return (
        <span
          key={`${groupIdx}-${idx}`}
          className={`inline-flex items-center justify-center rounded-full font-bold border shadow-sm leading-none select-none ${sizeClasses} ${styleClass}`}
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
