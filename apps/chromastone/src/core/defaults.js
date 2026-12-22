// Settings as shipped. On their own so the popup can read them without loading the planner.
export const DEFAULTS = {
  scope: 'current', // 'current' | 'all'
  includeGrouped: false, // also re-sort tabs that already sit in groups
  adoptIntoExisting: true, // let loose tabs join a matching group you already have
  minGroupSize: 2,
  splitAt: 6, // a category with this many tabs may split into per-site groups
  siteMin: 3, // ...for sites with at least this many tabs
  autoMinNew: 3, // auto-tidy only creates brand-new groups of at least this size
  emoji: false,
  collapseAfter: false,
  dedupe: 'preview', // 'preview' (offered in the popup) | 'always' | 'off'
  closeBlanks: true,
  nameUnnamed: true,
  ungroupSingles: false,
  staleDays: 0, // 0 = off
  autoTidy: false,
  chill: false, // Big Chill: sleep tabs left alone for an hour
};
