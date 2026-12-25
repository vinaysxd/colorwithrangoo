// The website's side of the Studio's taxonomy (colorstudio/public/taxonomy.js): 10 main categories, their
// sub-collections (tags) and the tags that span them. Keep the two files in step.
// A page carries one `mainCategory` and a flat list of `tags`; "Category › Sub-tag" is only how they are shown.
// A page without the two fields saved is placed by its older category, the way the Studio's backfill does it.
// The Studio's "Lower-competition" tag is for planning, so it has no page and is never shown.

// [address, name shown, what the title says: "Free Printable <this> Coloring Pages", icon, sub-collections]
// sub-collection: [address, the Studio's tag, name shown, what the title says, festival date key]
export const CATEGORIES = [
  ['animals', 'Animals', 'Animal', 'paw', [
    ['pets', 'Pets', 'Pets', 'Pet'], ['ocean', 'Ocean', 'Ocean', 'Ocean Animal'], ['farm', 'Farm', 'Farm', 'Farm Animal'], ['forest', 'Forest', 'Forest', 'Forest Animal'],
    ['safari-jungle', 'Safari & Jungle', 'Safari & Jungle', 'Safari and Jungle Animal'], ['birds', 'Birds', 'Birds', 'Bird'], ['bugs-minibeasts', 'Bugs & Minibeasts', 'Bugs & Minibeasts', 'Bug and Minibeast'], ['arctic', 'Arctic', 'Arctic', 'Arctic Animal'], ['desert', 'Desert', 'Desert', 'Desert Animal']]],
  ['festivals', 'Festivals & Seasons', 'Festival', 'calendar', [
    ['christmas', 'Christmas', 'Christmas', 'Christmas', 'christmas'], ['hanukkah', 'Hanukkah', 'Hanukkah', 'Hanukkah', 'hanukkah'], ['seasons', 'Seasons', 'Seasons', 'Season'], ['diwali', 'Diwali', 'Diwali', 'Diwali', 'diwali'], ['halloween', 'Halloween', 'Halloween', 'Halloween', 'halloween'],
    ['holi', 'Holi', 'Holi', 'Holi', 'holi'], ['easter', 'Easter', 'Easter', 'Easter', 'easter'], ['pongal-sankranti', 'Pongal & Sankranti', 'Pongal & Sankranti', 'Pongal and Sankranti', 'pongal-sankranti'],
    ['republic-independence-day', 'Republic/Independence Day', 'Republic & Independence Day', 'Republic and Independence Day', 'republic-day'], ['valentines', "Valentine's", "Valentine's Day", "Valentine's Day", 'valentines'],
    ['birthday', 'Birthday', 'Birthday', 'Birthday'], ['new-year', 'New Year', 'New Year', 'New Year', 'new-year'], ['lunar-new-year', 'Lunar New Year', 'Lunar New Year', 'Lunar New Year', 'lunar-new-year']]],
  ['dinosaurs', 'Dinosaurs', 'Dinosaur', 'leaf', [
    ['famous-dinosaurs', 'Famous', 'Famous dinosaurs', 'Famous Dinosaur'], ['flying-sea-reptiles', 'Flying & sea reptiles', 'Flying & sea reptiles', 'Flying and Sea Reptile'], ['dino-scenes-babies', 'Scenes & babies', 'Dino scenes & babies', 'Baby Dinosaur']]],
  ['fantasy', 'Fantasy & Magic', 'Fantasy', 'star', [
    ['unicorns', 'Unicorns', 'Unicorns', 'Unicorn'], ['dragons', 'Dragons', 'Dragons', 'Dragon'], ['mermaids', 'Mermaids', 'Mermaids', 'Mermaid'], ['fairies', 'Fairies', 'Fairies', 'Fairy'], ['castles-wizards', 'Castles & wizards', 'Castles & wizards', 'Castle and Wizard']]],
  ['nature', 'Nature & Space', 'Nature', 'tree', [
    ['flowers', 'Flowers', 'Flowers', 'Flower'], ['space-planets', 'Space & planets', 'Space & planets', 'Space and Planet'], ['landscapes-scenes', 'Landscapes & scenes', 'Landscapes & scenes', 'Landscape'], ['trees-plants', 'Trees & plants', 'Trees & plants', 'Tree and Plant'], ['weather-sky', 'Weather & sky', 'Weather & sky', 'Weather and Sky']]],
  ['vehicles', 'Vehicles', 'Vehicle', 'route', [
    ['cars-trucks', 'Cars & trucks', 'Cars & trucks', 'Car and Truck'], ['construction', 'Construction', 'Construction', 'Construction Vehicle'], ['planes', 'Planes', 'Planes', 'Plane'], ['trains', 'Trains', 'Trains', 'Train'], ['boats', 'Boats', 'Boats', 'Boat'], ['emergency-vehicles', 'Emergency', 'Emergency vehicles', 'Emergency Vehicle']]],
  ['learning', 'Learning', 'Learning', 'book', [
    ['alphabet', 'Alphabet', 'Alphabet', 'Alphabet'], ['numbers-counting', 'Numbers', 'Numbers', 'Number'], ['shapes', 'Shapes', 'Shapes', 'Shape'], ['body-basics', 'Body & basics', 'Body & basics', 'Body and Basics'], ['colours', 'Colours', 'Colors', 'Color Learning']]],
  ['patterns', 'Patterns & Mandalas', 'Mandala', 'palette', [
    ['simple-mandalas', 'Simple', 'Simple mandalas', 'Simple Mandala'], ['animal-mandalas', 'Animal', 'Animal mandalas', 'Animal Mandala'], ['floral-mandalas', 'Floral', 'Floral mandalas', 'Floral Mandala'], ['geometric-zentangle', 'Geometric & zentangle', 'Geometric & zentangle', 'Geometric and Zentangle']]],
  ['food', 'Food & Treats', 'Food', 'food', [
    ['cupcakes-cakes', 'Cupcakes & cakes', 'Cupcakes & cakes', 'Cupcake and Cake'], ['ice-cream-sweets', 'Ice cream & sweets', 'Ice cream & sweets', 'Ice Cream and Sweets'], ['fruit-veg', 'Fruit & veg', 'Fruit & veg', 'Fruit and Vegetable'], ['fast-food', 'Fast food', 'Fast food', 'Fast Food'], ['drinks', 'Drinks', 'Drinks', 'Drink']]],
  ['people', 'People & Jobs', 'People and Jobs', 'smile', [
    ['community-helpers', 'Community helpers', 'Community helpers', 'Community Helper'], ['astronauts-explorers', 'Astronauts & explorers', 'Astronauts & explorers', 'Astronaut and Explorer'], ['families', 'Families', 'Families', 'Family'], ['faces-emotions', 'Faces & emotions', 'Faces & emotions', 'Faces and Emotions'], ['around-the-world', 'Around the world', 'Around the world', 'Around the World']]],
].map(([id, name, seo, icon, subs]) => ({ id, name, seo, icon, subs: subs.map(([sid, tag, label, subSeo, festival]) => ({ id: sid, tag, name: label, seo: subSeo, festival, parent: id })) }));

export const CROSS = [{ id: 'cute', tag: 'Cute', name: 'Cute', seo: 'Cute' }, { id: 'scenes', tag: 'Scenes', name: 'Scenes', seo: 'Scene' }];

// older category -> [main category, tags]
const LEGACY = {
  pets: ['animals', 'Pets'], ocean: ['animals', 'Ocean'], farm: ['animals', 'Farm'], forest: ['animals', 'Forest'], 'forest-animals': ['animals', 'Forest'],
  'forest-scenes': ['animals', 'Forest', 'Scenes'], 'safari-jungle': ['animals', 'Safari & Jungle'], desert: ['animals', 'Desert'],
  birds: ['animals', 'Birds'], 'forest-birds': ['animals', 'Birds', 'Forest'], 'bugs-minibeasts': ['animals', 'Bugs & Minibeasts'],
  'forest-insects': ['animals', 'Bugs & Minibeasts', 'Forest'], arctic: ['animals', 'Arctic'],
  christmas: ['festivals', 'Christmas'], 'winter-holidays': ['festivals', 'Christmas'], 'seasons-4': ['festivals', 'Seasons'], seasons: ['festivals', 'Seasons'],
  diwali: ['festivals', 'Diwali'], halloween: ['festivals', 'Halloween'], holi: ['festivals', 'Holi'], easter: ['festivals', 'Easter'],
  'pongal-sankranti': ['festivals', 'Pongal & Sankranti'], 'republic-independence-day': ['festivals', 'Republic/Independence Day'],
  'valentine-s-day': ['festivals', "Valentine's"], birthday: ['festivals', 'Birthday'], 'new-year': ['festivals', 'New Year'], 'lunar-new-year': ['festivals', 'Lunar New Year'],
  'famous-dinosaurs': ['dinosaurs', 'Famous'], hanukkah: ['festivals', 'Hanukkah'], 'flying-sea-reptiles': ['dinosaurs', 'Flying & sea reptiles'], 'dino-scenes-babies': ['dinosaurs', 'Scenes & babies'],
  unicorns: ['fantasy', 'Unicorns'], dragons: ['fantasy', 'Dragons'], mermaids: ['fantasy', 'Mermaids'], fairies: ['fantasy', 'Fairies'], 'castles-wizards': ['fantasy', 'Castles & wizards'],
  flowers: ['nature', 'Flowers'], 'forest-flowers': ['nature', 'Flowers'], 'space-planets': ['nature', 'Space & planets'],
  'landscapes-scenes': ['nature', 'Landscapes & scenes', 'Scenes'], 'trees-plants': ['nature', 'Trees & plants'],
  'forest-trees-and-plants': ['nature', 'Trees & plants'], 'forest-fungi-and-mosses': ['nature', 'Trees & plants'], 'weather-sky': ['nature', 'Weather & sky'],
  'cars-trucks': ['vehicles', 'Cars & trucks'], construction: ['vehicles', 'Construction'], 'planes-flying': ['vehicles', 'Planes'], trains: ['vehicles', 'Trains'],
  'boats-ships': ['vehicles', 'Boats'], 'emergency-vehicles': ['vehicles', 'Emergency'],
  alphabet: ['learning', 'Alphabet'], 'alphabet-a-z': ['learning', 'Alphabet'], 'numbers-counting': ['learning', 'Numbers'], shapes: ['learning', 'Shapes'],
  'body-basics': ['learning', 'Body & basics'], colours: ['learning', 'Colours'],
  'simple-mandalas': ['patterns', 'Simple'], 'animal-mandalas': ['patterns', 'Animal'], 'floral-mandalas': ['patterns', 'Floral'], 'geometric-zentangle': ['patterns', 'Geometric & zentangle'],
};

// a category named after a sub-collection ("fruit-veg") belongs to it
for (const c of CATEGORIES) for (const s of c.subs) if (!Object.hasOwn(LEGACY, s.id) && !/^(famous-dinosaurs|.*-mandalas)$/.test(s.id)) LEGACY[s.id] = [c.id, s.tag];

// tags the Studio has since renamed
const RENAMED = { 'Famous dinosaurs': 'Famous' };

const byId = id => CATEGORIES.find(c => c.id === id);
const KNOWN = new Set([...CATEGORIES.flatMap(c => c.subs), ...CROSS].map(s => s.tag));
const known = list => [...new Set([].concat(list || []).map(t => RENAMED[t] || String(t)))].filter(t => KNOWN.has(t));

/* A Studio record's place: { main, tags }. `older` is its older category, `style` its style tags. */
export function placeOf(record, older, style = []) {
  if (byId(record.mainCategory)) return { main: record.mainCategory, tags: known(record.tags) };
  const hit = Object.hasOwn(LEGACY, older) ? LEGACY[older] : null;
  if (!hit) return { main: '', tags: [] };
  let [main, ...tags] = hit;
  // Hanukkah pages were filed under Christmas
  const festivals = [].concat(record.attrs?.festival || []);
  if (String(record.theme || '').toLowerCase() === 'hanukkah' || (festivals.includes('hanukkah') && !festivals.includes('christmas'))) tags = tags.map(t => (t === 'Christmas' ? 'Hanukkah' : t));
  if (style.includes('cute')) tags.push('Cute');
  if (style.includes('scene')) tags.push('Scenes');
  return { main, tags: known(tags) };
}

/* The page's main category and the first of its tags that is inside it (as the Studio picks it): { category, sub } (either may be undefined). */
export function trailOf(page) {
  const category = byId(page.main);
  return { category, sub: category && page.taxTags.map(t => category.subs.find(s => s.tag === t)).find(Boolean) };
}
