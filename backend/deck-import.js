const LINK_IMPORTS = {
  moxfield: {
    hosts: new Set(['moxfield.com', 'www.moxfield.com']),
    api: (url) => {
      const match = url.pathname.match(/^\/decks\/([a-z0-9-]+)\/?$/i);
      return match && `https://api2.moxfield.com/v3/decks/all/${match[1]}`;
    }
  },
  archidekt: {
    hosts: new Set(['archidekt.com', 'www.archidekt.com']),
    api: (url) => {
      const match = url.pathname.match(/^\/decks\/(\d+)\/?$/i);
      return match && `https://archidekt.com/api/decks/${match[1]}/`;
    }
  }
};

function importError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getEntries(board) {
  if (!board || typeof board !== 'object') return [];
  if (Array.isArray(board)) return board;
  if (Array.isArray(board.cards)) return board.cards;
  return Object.values(board);
}

function cardName(entry) {
  return entry?.card?.name ||
    entry?.card?.oracleCard?.name ||
    entry?.oracleCard?.name ||
    entry?.name ||
    '';
}

function quantity(entry) {
  const value = Number(entry?.quantity ?? entry?.count ?? 1);
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

function formatEntries(groups) {
  return groups
    .filter((group) => group.entries.length)
    .map((group) => [
      group.heading,
      ...group.entries.map((entry) => `${quantity(entry)} ${cardName(entry)}`)
    ].join('\n'))
    .join('\n');
}

function parseMoxfield(data) {
  const boards = data?.boards || {};
  const groups = [
    { key: 'commanders', heading: 'Commander' },
    { key: 'commander', heading: 'Commander' },
    { key: 'mainboard', heading: 'Deck' },
    { key: 'sideboard', heading: 'Sideboard' }
  ];
  const seen = new Set();
  return formatEntries(groups.map(({ key, heading }) => {
    const entries = getEntries(boards[key] || data[key])
      .filter((entry) => cardName(entry));
    const uniqueEntries = entries.filter((entry) => {
      const id = `${heading}:${cardName(entry)}:${quantity(entry)}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    return { heading, entries: uniqueEntries };
  }));
}

function parseArchidekt(data) {
  const groups = { commander: [], mainboard: [], sideboard: [] };
  for (const entry of Array.isArray(data?.cards) ? data.cards : []) {
    const categories = (entry.categories || []).map((category) =>
      String(category.name || category).toLowerCase()
    );
    const zone = categories.some((category) => category.includes('commander'))
      ? 'commander'
      : categories.some((category) => category.includes('sideboard'))
        ? 'sideboard'
        : 'mainboard';
    if (cardName(entry)) groups[zone].push(entry);
  }
  return formatEntries([
    { heading: 'Commander', entries: groups.commander },
    { heading: 'Deck', entries: groups.mainboard },
    { heading: 'Sideboard', entries: groups.sideboard }
  ]);
}

export function getLinkImportProvider(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw importError('Enter a valid Moxfield or Archidekt deck link.');
  }
  if (url.protocol !== 'https:') {
    throw importError('Deck links must use HTTPS.');
  }
  const provider = Object.entries(LINK_IMPORTS).find(([, config]) => config.hosts.has(url.hostname.toLowerCase()));
  if (!provider) throw importError('Only Moxfield and Archidekt deck links are supported.');
  const apiUrl = provider[1].api(url);
  if (!apiUrl) throw importError(`That is not a valid ${provider[0]} deck link.`);
  return { name: provider[0], apiUrl };
}

export async function importDecklistFromUrl(value, fetchImpl = globalThis.fetch) {
  const provider = getLinkImportProvider(value);
  const response = await fetchImpl(provider.apiUrl, {
    redirect: 'error',
    headers: { Accept: 'application/json', 'User-Agent': 'mtg-deckbuilder deck importer' },
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) {
    throw importError(`Could not load the ${provider.name} deck (${response.status}).`, 502);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw importError(`The ${provider.name} response was not valid JSON.`, 502);
  }
  const text = provider.name === 'moxfield' ? parseMoxfield(data) : parseArchidekt(data);
  if (!text) throw importError(`No cards were found in that ${provider.name} deck.`, 400);
  return { provider: provider.name, text };
}
