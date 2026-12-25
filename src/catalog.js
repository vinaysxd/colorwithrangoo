// Site text, group emoji and fact labels.
// Categories, their names and their groups all come from the Studio; nothing here lists them.

export const SITE = {
  name: 'Rangoo',
  domain: 'colorwithrangoo.com',
  email: 'hello@colorwithrangoo.com',
  tagline: 'Free coloring pages with real facts about the world',
  blurb: 'Every page comes with a fact sheet. Download both as one PDF, print them, or color right here on screen.',
  footer: '© Rangoo. Free for personal and classroom use, not for resale.',
  // shown on the About page when filled in: "Rangoo is made by <maker> in <city>", and the profile links
  maker: '', city: '',
  social: { pinterest: '', instagram: '' },
};

// The home page's "Popular pages" row: page ids, most used first (the Studio's Analytics, "Top pages").
// The website cannot read the counts itself. While this is empty the row shows the newest pages, as "New pages".
export const POPULAR_PAGES = [];

// Looks for groups the Studio may name. A habitat shows only when it has published pages;
// a group that is not listed here still gets its own tile.
export const HABITATS = [
  { id: 'forest', name: 'Forest', blurb: 'Animals, birds, bugs, plants and flowers of the world\'s forests.', emoji: '🌲' },
  { id: 'ocean', name: 'Ocean', blurb: 'Life under the waves and along the shore.', emoji: '🐋' },
  { id: 'desert', name: 'Desert', blurb: 'Creatures and plants that live with very little water.', emoji: '🌵' },
  { id: 'mountains', name: 'Mountains', blurb: 'Life high up where it is cold and rocky.', emoji: '🏔️' },
  { id: 'rivers-and-lakes', name: 'Rivers and Lakes', blurb: 'Fresh-water animals and plants.', emoji: '🏞️' },
  { id: 'grasslands', name: 'Grasslands', blurb: 'Wide open plains and the animals that roam them.', emoji: '🌾' },
  { id: 'polar', name: 'Polar', blurb: 'Animals of the icy Arctic and Antarctic.', emoji: '🐧' },
  { id: 'rainforest', name: 'Rainforest', blurb: 'The busiest, greenest places on Earth.', emoji: '🦜' },
];

// Holidays: themed pages and holiday categories.
export const THEMES = { id: 'seasonal', name: 'Themes', blurb: 'Holiday and festival coloring pages with fun facts', emoji: '🎄' };

// Anything with no other home, including pages whose category is hidden or deleted.
export const MORE = { id: 'more', name: 'More', blurb: 'More coloring pages to explore.', emoji: '🖍️' };

export const THEME_EMOJI = {
  christmas: '🎄', halloween: '🎃', diwali: '🪔', easter: '🐣', thanksgiving: '🦃',
  hanukkah: '🕎', holi: '🎨', eid: '🌙', 'new-year': '🎉', valentine: '💝',
  valentines: '💝', 'ramadan-eid': '🌙', 'pongal-sankranti': '🌾', 'republic-day': '🇮🇳', 'lunar-new-year': '🧧', 'basant-panchami': '🌼',
};
// The habitats a page can be tagged with (the Studio's "habitat" attribute), for the tiles and headings.
export const HABITAT_EMOJI = {
  forest: '🌲', jungle: '🦜', ocean: '🐋', arctic: '🐧', desert: '🌵', farm: '🐄', grassland: '🌾', mountains: '🏔️', home: '🏠', garden: '🌻', 'river-wetlands': '🏞️',
};

/* ---------- the fact section of a colouring page ---------- */
// The three picture cards for each subject type: [fact field, icon, heading].
// A card whose field is empty is left out. Pages without a type get the animal cards.
export const FACT_CARDS = {
  animal: [['home', '🏠', 'Home'], ['food', '🍎', 'Food'], ['size', '📏', 'Size']],
  object: [['madeOf', '🧱', 'Made of'], ['whereSeen', '📍', 'Where you see it'], ['size', '📏', 'Size']],
  food: [['madeFrom', '🥣', 'Made from'], ['whenEaten', '📅', 'When we eat it'], ['taste', '😋', 'Taste']],
  character: [['home', '🏠', 'Home'], ['favourite', '❤️', 'Favourite thing'], ['skill', '⭐', 'Superpower']],
  vehicle: [['goes', '🛣️', 'Where it goes'], ['carries', '📦', 'What it carries'], ['size', '📏', 'Size']],
  place_or_scene: [['whereIs', '🗺️', 'Where it is'], ['findThere', '🔎', 'What you find there'], ['bestTime', '📅', 'Best time to visit']],
  plant: [['grows', '🌱', 'Where it grows'], ['needs', '💧', 'What it needs'], ['size', '📏', 'Size']],
};
// Facts with no card of their own are listed for grown-ups under these headings.
export const EXTRA_FACTS = { skill: 'Special skill', usedFor: 'What it’s for', howMade: 'How it’s made', moves: 'How it moves' };

// The face beside the speech bubble. In this order: an "emoji" set on the page in the Studio; an animal
// found in the subject, then in the name (the longest name wins, so "polar bear" beats "bear"); the
// emoji of the page's theme; else none.
export const ANIMAL_EMOJI = {
  kangaroo: '🦘', fox: '🦊', 'arctic fox': '🦊', bear: '🐻', 'polar bear': '🐻‍❄️', deer: '🦌', reindeer: '🦌', elk: '🦌', moose: '🫎',
  owl: '🦉', rabbit: '🐰', hare: '🐰', wolf: '🐺', squirrel: '🐿️', chipmunk: '🐿️', hedgehog: '🦔', penguin: '🐧',
  panda: '🐼', 'red panda': '🐼', raccoon: '🦝', beaver: '🦫', bird: '🐦', eagle: '🦅', robin: '🐦', frog: '🐸', turtle: '🐢',
  fish: '🐟', whale: '🐋', dolphin: '🐬', butterfly: '🦋', bee: '🐝', badger: '🦡', bison: '🦬', kitten: '🐱', cat: '🐱',
  dog: '🐶', koala: '🐨', tiger: '🐯', snake: '🐍',
};
// The soft background of a colouring page: [light mode, dark mode]. The page's theme is looked up
// first, then its category, then its habitat; a page with none of these keeps the site background.
export const TINTS = {
  christmas: ['#fdecea', '#2a1b1a'], halloween: ['#fdeedd', '#2a2015'], diwali: ['#fff1d6', '#2a2313'], easter: ['#f3ecfb', '#221d2b'],
  forest: ['#eaf5e4', '#17241a'], polar: ['#e8f3fd', '#162330'], ocean: ['#e2f4f5', '#12262a'], desert: ['#fbf0da', '#2a2417'],
  mountains: ['#edeff5', '#1d2029'], 'rivers-and-lakes': ['#e4f2fa', '#14252c'], grasslands: ['#f6f4d8', '#252514'], rainforest: ['#e1f5ea', '#12261c'],
};

// Labels for the fact fields saved by the Studio, in the order they are shown.
// The colour guide and the checklist have their own sections.
export const FACT_FIELDS = [
  ['home', 'Where it lives'],
  ['size', 'How big it is'],
  ['food', 'What it eats'],
  ['skill', 'Special skill'],
  ['wow', 'Wow fact'],
  ['know', 'Did you know?'],
];
