import { DEMO_DB_PATH, openStore } from "../src/lib/db";
import { seedDemo } from "../src/lib/demo";

const store = openStore(DEMO_DB_PATH);
const { run } = seedDemo(store.repo);
console.log(
  `DEMO dataset in ${store.path}: created ${run.createdCount}, duplicate ${run.duplicateCount}, ` +
    `suppressed ${run.suppressedCount}, rejected ${run.rejectedCount}`,
);
console.log("Open it with: npm run dev:demo");
store.close();
