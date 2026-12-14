// The Studio's colour guide and checklist rules (public/page-model.js and public/pdf.js),
// so the website and the printed sheet show the same thing the Studio does.

const HUE=/\b(white|black|orange|brown|red|yellow|green|blue|grey|gray|pink|purple|violet|tan|gold|golden|cream|silver|beige|turquoise)\b/i;
function colourGroups(list){
  const groups=new Map();
  for(const item of list){
    let text=String(item).trim(),name,rest,tip='';
    const colon=text.indexOf(':'),tipped=text.match(/^([a-z]+)-tipped\s+(.*)$/i);
    if(colon>0){name=text.slice(0,colon).trim();rest=text.slice(colon+1)}
    else if(tipped){name=tipped[1];rest=tipped[2];tip=' tip'}
    else{
      const words=text.split(/\s+/);
      let n=0;
      for(let i=0;i<Math.min(3,words.length);i++)if(HUE.test(words[i]))n=i+1;
      n=n||1;
      name=words.slice(0,n).join(' ');rest=words.slice(n).join(' ');
    }
    if(!name)continue;
    const hues=name.match(new RegExp(HUE.source,'gi'));
    const mixed=/-| and /i.test(name); /* "orange-red" and "black and white" are their own colours */
    const key=(hues&&!mixed?hues[hues.length-1]:name).toLowerCase().replace('gray','grey');
    const parts=rest.replace(/\b(bushy|fluffy)\b/gi,'').split(/\s*(?:,|&|\band\b)\s*/i).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean).map(x=>x+tip);
    const group=groups.get(key);
    if(!group)groups.set(key,{name:name,parts:parts});
    else{
      if(group.name.toLowerCase()!==name.toLowerCase())group.name=key;
      group.parts.push(...parts.filter(x=>!group.parts.includes(x)));
    }
  }
  return [...groups.values()].slice(0,4).map(g=>({name:g.name.charAt(0).toUpperCase()+g.name.slice(1),
    parts:g.parts.length>1?g.parts.slice(0,-1).join(', ')+' and '+g.parts[g.parts.length-1]:g.parts[0]||''}));
}

// What the Studio planned to draw around the built-in forest animals; used when a page has no list of its own.
const AROUND = {"Fox":"a mouse near the tree roots, a rabbit, a bird nest with eggs, a blackberry bramble, two apples, a beetle on a leaf","Deer":"acorns under an oak branch, a clump of grass and clover, low shrub twigs with leaves, wild mushrooms, a few fallen apples","Bear":"blackberries and blueberry bushes, a fish beside a small stream at the edge, a honeycomb in a hollow log, ants on the log, acorns, roots and grasses","Wolf":"a rabbit hiding by a fern, a mouse, a beaver at the far stream edge, a bird on a branch, berries on a bush","Rabbit":"clover, dandelions, grass tufts, a carrot-like wild root, young leaves and twigs, a burrow entrance under the roots","Squirrel":"acorns, pine cones, hazelnuts, walnuts, mushrooms on the log, seeds and berries, a leafy nest (drey) in the tree","Raccoon":"a crayfish and a small frog at the water, a fish, berries, an apple, eggs in a nest, insects on a log","Hedgehog":"earthworms, beetles, caterpillars, a snail, a slug on a leaf, a pile of leaves for its nest","Moose":"water lilies and pond plants, willow and birch twigs, young tree leaves, bark on a branch, tall reeds","Badger":"earthworms in the soil, beetles, a bees' nest in the ground, bulbs and roots, berries, a mushroom","Chipmunk":"acorns, sunflower-like seeds, berries, small mushrooms, a beetle, a burrow hole under the stump","Skunk":"beetles and grubs in the soil, earthworms, berries, eggs in a ground nest, a mouse, fallen fruit","Porcupine":"tree bark and twigs, pine needles, green leaves, apples, clover and buds","Beaver":"chewed tree stumps, willow and aspen branches, water lilies, pond plants, its lodge of sticks in the water","Lynx":"a snowshoe hare, a grouse bird, a mouse, a squirrel on a branch, a red deer fawn far in the background","Bobcat":"a rabbit, a mouse, a squirrel, a bird on a branch, a vole near the grass","Wild boar":"acorns, beech nuts, roots and bulbs, earthworms, mushrooms, fallen apples","Elk":"tall grasses, wildflowers, tree bark, young aspen shoots, shrub leaves","Cougar":"a deer in the distance, a raccoon, a rabbit, a porcupine by the tree, a bird","Tiger":"a deer (chital) in the background, a wild boar, a peacock, a forest stream to drink from, bamboo stems","Leopard":"an antelope in the distance, a monkey on another branch, a hare, a bird, a wild boar piglet","Giant panda":"bamboo stems, bamboo leaves and shoots, a small stream, mountain rocks, a few wildflowers","Red panda":"bamboo leaves and shoots, berries, acorns, blossoms, bird eggs in a nest, mushrooms","Koala":"eucalyptus leaves and branches, gum nuts, eucalyptus flowers, a baby koala on its back","Opossum":"berries, apples, beetles and insects, a snail, a frog, eggs in a nest","Weasel":"a mouse, a vole, a rabbit, a bird egg nest, a frog by the grass","Bison":"tall grasses, sedges, wildflowers, twigs and shrubs, a small calf nearby","Snake":"a mouse, a frog, a lizard, eggs in a nest, a small bird on a branch","Frog":"a fly, a dragonfly, a moth, a worm, a snail, frogspawn and tadpoles in the water","Salamander":"earthworms, slugs, beetles, small spiders, insect larvae, ferns and moss"};

/* The tick list: the items seen in the drawing, else the list from the scene */
export function findsOf(p,s){
  const seen=(s.checklist||[]).map(x=>String(x).trim()).filter(Boolean);
  const list=seen.length?seen:(s.around||(Object.hasOwn(AROUND,p.t)&&p.c==='Forest Animals'?AROUND[p.t]:'')).split(',').map(x=>x.trim().replace(/^(a|an|the|two|some|a few)\s+/i,'').replace(/\s*\(.*?\)/g,'')).filter(Boolean)
    .map(x=>x.split(/\s+(near|on|beside|in|at|under)\s+/)[0].replace(/\b(bush|bushes|patch|patches)\b/gi,' ').trim().split(/\s+/).slice(0,2).join(' ')).filter(Boolean);
  return list.slice(0,6).map(x=>x.charAt(0).toUpperCase()+x.slice(1));
}

export { colourGroups };
