// Site text, group names/emoji and fact labels.
// Categories belong to the Studio (env.STUDIO.listCategories()). The list at the bottom
// is only used if that call fails.

export const SITE = {
  name: 'Rangoo',
  domain: 'coloringwithrangoo.com',
  tagline: 'Free coloring pages that teach kids about the world',
  blurb: 'Every page comes with a fact sheet. Download both as one PDF, print them, or color right here on screen. Made for children aged 4 to 8.',
};

export const HABITATS = [
  {
    id: 'forest',
    name: 'Forest',
    blurb: 'Animals, birds, bugs, plants and flowers of the world\'s forests.',
    emoji: '🌲',
  },
  { id: 'ocean', name: 'Ocean', blurb: 'Life under the waves and along the shore.', emoji: '🐋' },
  { id: 'desert', name: 'Desert', blurb: 'Creatures and plants that live with very little water.', emoji: '🌵' },
  { id: 'mountains', name: 'Mountains', blurb: 'Life high up where it is cold and rocky.', emoji: '🏔️' },
  { id: 'rivers-and-lakes', name: 'Rivers and Lakes', blurb: 'Fresh-water animals and plants.', emoji: '🏞️' },
  { id: 'grasslands', name: 'Grasslands', blurb: 'Wide open plains and the animals that roam them.', emoji: '🌾' },
  { id: 'polar', name: 'Polar', blurb: 'Animals of the icy Arctic and Antarctic.', emoji: '🐧' },
  { id: 'rainforest', name: 'Rainforest', blurb: 'The busiest, greenest places on Earth.', emoji: '🦜' },
];

// Holiday categories and themed pages.
export const SEASONAL = { id: 'seasonal', name: 'Seasonal', blurb: 'Holiday and festival coloring pages with fun facts', emoji: '🎄' };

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
export const FACT_FIELDS = [
  ['home', 'Where it lives'],
  ['size', 'How big it is'],
  ['food', 'What it eats'],
  ['skill', 'Special skill'],
  ['wow', 'Wow fact'],
  ['know', 'Did you know?'],
  ['colors', 'Colors to use'],
  ['activity', 'Try this'],
];

// Fallback only: see the note at the top.
export const FALLBACK_CATEGORIES = [
  { id: 'forest-animals', group: 'Forest', name: 'Forest Animals', blurb: 'Mammals and reptiles that live in forests.' },
  { id: 'forest-birds', group: 'Forest', name: 'Forest Birds', blurb: 'Birds of forests and woodlands.' },
  { id: 'forest-insects', group: 'Forest', name: 'Forest Insects', blurb: 'Insects, spiders and other small creatures of the forest.' },
  { id: 'forest-trees-and-plants', group: 'Forest', name: 'Forest Trees and Plants', blurb: 'Trees, ferns, vines and other forest plants.' },
  { id: 'forest-flowers', group: 'Forest', name: 'Forest Flowers', blurb: 'Wildflowers and flowering plants of the forest.' },
  { id: 'forest-fungi-and-mosses', group: 'Forest', name: 'Forest Fungi and Mosses', blurb: 'Mushrooms, lichens and mosses.' },
  { id: 'forest-scenes', group: 'Forest', name: 'Forest Scenes', blurb: 'Whole forest scenes that bring everything together.' },
];
