// Addresses that moved. When a page or collection gets a new id in the Studio, add the old one here
// so the old address leads to the new one (a 301) instead of an error.
// { 'old-id': 'new-id' }
export const REDIRECTS = {
  pages: {},
  // the older categories and collections, now sub-collections of the 10 main categories
  collections: {
    'forest-animals': 'forest',
    'forest-scenes': 'forest',
    'forest-birds': 'birds',
    'forest-insects': 'bugs-minibeasts',
    'forest-flowers': 'flowers',
    'forest-trees-and-plants': 'trees-plants',
    'forest-fungi-and-mosses': 'trees-plants',
    'winter-holidays': 'christmas',
    'alphabet-a-z': 'alphabet',
    seasonal: 'festivals',
    'seasons-4': 'seasons',
    'valentine-s-day': 'valentines',
    'planes-flying': 'planes',
    'boats-ships': 'boats',
  },
};
