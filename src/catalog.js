// Site text, group emoji and fact labels.
// Categories, their names and their groups all come from the Studio; nothing here lists them.

export const SITE = {
  name: 'Rangoo',
  domain: 'colorwithrangoo.com',
  tagline: 'Free coloring pages that teach kids about the world',
  blurb: 'Every page comes with a fact sheet. Download both as one PDF, print them, or color right here on screen. Made for children aged 4 to 8.',
  footer: '© Rangoo. Free for personal and classroom use, not for resale.',
};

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
};

// One age per page, in the order filters show them. The keys match the Studio's.
export const AGES = [
  { key: '2-4', label: 'Ages 2–4' },
  { key: '4-6', label: 'Ages 4–6' },
  { key: '6-8', label: 'Ages 6–8' },
  { key: '8-12', label: 'Ages 8–12' },
  { key: 'adults', label: 'Adults' },
];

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
