// Prints what Goop would do for each fixture session. Handy while tuning the planner.
//   node tools/demo-plan.mjs [dev|trip|shop|messy]

import { buildPlan, displayTitle } from '../src/core/plan.js';
import { devSession, tripSession, shoppingSession, messySession } from '../test/fixtures.js';

const sessions = { dev: devSession, trip: tripSession, shop: shoppingSession, messy: messySession };
const which = process.argv[2] ? [process.argv[2]] : Object.keys(sessions);

for (const name of which) {
  const tabs = sessions[name]();
  const plan = buildPlan({ tabs, groups: [], settings: {} });
  console.log(`\n=== ${name} (${tabs.length} tabs) ===`);
  for (const g of plan.groups) {
    console.log(`  [${g.color}] ${displayTitle(g)}  (${g.kind}, ${g.tabIds.length}) — ${g.reason}`);
    for (const id of g.tabIds) console.log(`       · ${plan.tabs[id].title.slice(0, 70)}`);
  }
  for (const f of plan.fixes) console.log(`  fix: ${f.kind} ${f.tabIds?.length ?? ''} tabs`);
  console.log(`  loose: ${plan.stats.loose}`);
}
