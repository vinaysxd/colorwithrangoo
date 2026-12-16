// Words the search treats as the same. Edit freely: each line is one group, and a search for any
// word in a group also finds pages with the others. Words are written in plain lower case.
export const SYNONYMS = [
  ['bunny', 'rabbit'],
  ['kitty', 'kitten', 'cat'],
  ['puppy', 'dog'],
  ['xmas', 'christmas'],
  ['colour', 'color'],
  ['hathi', 'elephant'],
  ['mor', 'peacock'],
  ['sher', 'lion'],
  ['bagh', 'tiger'],
];

// Words that say nothing about the picture. They are ignored when searching.
export const STOPWORDS = ['a', 'an', 'the', 'of', 'and', 'with', 'for', 'in', 'on', 'free', 'printable', 'coloring', 'color', 'colouring', 'colour', 'page', 'pages', 'picture', 'pictures', 'sheet', 'sheets'];
