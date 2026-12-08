export function createCommunityMockData() {
  const profiles = [
    { id: 'mock-player-1', displayName: 'Mira (demo)' },
    { id: 'mock-player-2', displayName: 'Rowan (demo)' },
    { id: 'mock-player-3', displayName: 'Ash (demo)' }
  ];
  const now = Date.now();
  const date = (hours) => new Date(now - hours * 60 * 60 * 1000).toISOString();
  const card = (id, name, mana_cost, cmc, type_line, color_identity, imageId) => ({
    id, name, mana_cost, cmc, type_line, color_identity,
    image_uris: { normal: `https://cards.scryfall.io/normal/front/${imageId}.jpg` }
  });
  const decks = [
    {
      id: 'mock-community-spells', authorId: profiles[0].id, title: 'Izzet Spellslinger (demo)',
      description: 'Draw cards and turn every spell into value.', format: 'commander', tags: ['spellslinger', 'demo'],
      entries: [
        { card: card('mock-niv', 'Niv-Mizzet, Parun', '{U}{U}{U}{R}{R}{R}', 6, 'Legendary Creature - Dragon Wizard', ['U', 'R'], '3/0/3035a97f-5104-4b56-84a4-5206e75607fc'), quantity: 1, zone: 'commander' },
        { card: card('mock-counterspell', 'Counterspell', '{U}{U}', 2, 'Instant', ['U'], '8/4/8493131c-0a7b-4be6-a8a2-0b425f4f67fb'), quantity: 1, zone: 'mainboard' }
      ],
      createdAt: date(4), updatedAt: date(4)
    },
    {
      id: 'mock-community-burn', authorId: profiles[1].id, title: 'Modern Burn (demo)',
      description: 'A fast red deck focused on direct damage.', format: 'modern', tags: ['burn', 'demo'],
      entries: [
        { card: card('mock-bolt', 'Lightning Bolt', '{R}', 1, 'Instant', ['R'], 'f/2/f29ba16f-c8fb-42fe-aabf-87089cb214a7'), quantity: 4, zone: 'mainboard' }
      ],
      createdAt: date(12), updatedAt: date(12)
    },
    {
      id: 'mock-community-tokens', authorId: profiles[2].id, title: 'Red Prowess (demo)',
      description: 'Cheap spells and creatures make for an aggressive start.', format: 'modern', tags: ['prowess', 'demo'],
      entries: [
        { card: card('mock-swiftspear', 'Monastery Swiftspear', '{R}', 1, 'Creature - Human Monk', ['R'], 'd/6/d66d4303-7265-4e09-8c37-c3e6bc137a10'), quantity: 4, zone: 'mainboard' }
      ],
      createdAt: date(24), updatedAt: date(24)
    }
  ].map((deck) => ({ ...deck, sourceDeckId: null }));
  const comments = [
    { id: 'mock-comment-1', deckId: decks[0].id, userId: profiles[1].id, body: 'The card draw plan looks fun!', createdAt: date(3) },
    { id: 'mock-comment-2', deckId: decks[0].id, userId: profiles[2].id, body: 'What would you add for protection?', createdAt: date(2) },
    { id: 'mock-comment-3', deckId: decks[1].id, userId: profiles[0].id, body: 'Lightning Bolt is always a classic.', createdAt: date(10) },
    { id: 'mock-comment-4', deckId: decks[2].id, userId: profiles[1].id, body: 'I like this aggressive approach.', createdAt: date(20) }
  ];
  return { profiles, sessions: [], decks, ratings: [], comments };
}
