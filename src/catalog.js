// Site structure: habitat → category → pages.
// A page belongs to a category when its record has `category` set to a category id,
// or when its page id starts with "<category id>-" (for example "forest-animals-red-fox").
// To add a habitat or category, add it here and redeploy. Categories with no
// published pages show as "Coming soon".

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

export const CATEGORIES = [
  { id: 'forest-animals', habitat: 'forest', name: 'Forest Animals', blurb: 'Mammals and reptiles that live in forests.' },
  { id: 'forest-birds', habitat: 'forest', name: 'Forest Birds', blurb: 'Birds of forests and woodlands.' },
  { id: 'forest-insects', habitat: 'forest', name: 'Forest Insects', blurb: 'Insects, spiders and other small creatures of the forest.' },
  { id: 'forest-trees-and-plants', habitat: 'forest', name: 'Forest Trees and Plants', blurb: 'Trees, ferns, vines and other forest plants.' },
  { id: 'forest-flowers', habitat: 'forest', name: 'Forest Flowers', blurb: 'Wildflowers and flowering plants of the forest.' },
  { id: 'forest-fungi-and-mosses', habitat: 'forest', name: 'Forest Fungi and Mosses', blurb: 'Mushrooms, lichens and mosses.' },
  { id: 'forest-scenes', habitat: 'forest', name: 'Forest Scenes', blurb: 'Whole forest scenes that bring everything together.' },
];

// Age versions a page can have, in the order they are shown. The keys must match
// the Studio's list (public/versions.js there).
export const AGE_VERSIONS = [
  { key: '4-6', age: 'Ages 4–6', level: 'Easy' },
  { key: '6-8', age: 'Ages 6–8', level: 'Detailed' },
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
