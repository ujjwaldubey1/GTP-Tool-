import "./env";
import { openStore } from "../src/lib/db";

const store = openStore();
console.log(`Migrations applied to ${store.path}`);
store.close();
