// When each festival falls (the first day), so the home page can put the ones coming up first.
// These only decide the order of the tiles, so a day either way does not matter. Add the next
// year's dates when they are known.
const DATES = {
  christmas: ['2026-12-25', '2027-12-25', '2028-12-25'],
  'new-year': ['2027-01-01', '2028-01-01', '2029-01-01'],
  'pongal-sankranti': ['2027-01-14', '2028-01-14', '2029-01-14'],
  'republic-day': ['2027-01-26', '2028-01-26', '2029-01-26'],
  'lunar-new-year': ['2027-02-06', '2028-01-26', '2029-02-13'],
  'basant-panchami': ['2027-02-11', '2028-01-31', '2029-01-20'],
  valentines: ['2027-02-14', '2028-02-14', '2029-02-14'],
  'ramadan-eid': ['2027-03-09', '2028-02-26', '2029-02-14'],
  holi: ['2027-03-22', '2028-03-11', '2029-03-01'],
  easter: ['2027-03-28', '2028-04-16', '2029-04-01'],
  halloween: ['2026-10-31', '2027-10-31', '2028-10-31'],
  diwali: ['2027-10-29', '2028-10-17', '2029-11-05'],
  hanukkah: ['2026-12-04', '2027-12-24', '2028-12-12'],
};

const DAY = 86400000;

// True when one of the festivals starts within the next 6 weeks, or began in the last 3 days.
export function comingSoon(festivals, now = new Date()) {
  return [].concat(festivals || []).some(f => (DATES[f] || []).some(d => {
    const ahead = (Date.parse(d + 'T00:00:00Z') - now.getTime()) / DAY;
    return ahead <= 42 && ahead >= -3;
  }));
}

// The next start date (a Date, UTC midnight) of any of these festivals within the coming 8 weeks, or null.
export function nextDate(festivals, now = new Date(), weeks = 8) {
  let best = null;
  for (const f of [].concat(festivals || [])) for (const d of DATES[f] || []) {
    const t = Date.parse(d + 'T00:00:00Z');
    const ahead = (t - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / DAY;
    if (ahead >= 0 && ahead <= weeks * 7 && (!best || t < best)) best = t;
  }
  return best === null ? null : new Date(best);
}
