import fs from "node:fs";
import path from "node:path";
import { BRAIN_FILES } from "../src/lib/brain/files";
import { openStore, type Store } from "../src/lib/db";

export const ctx = { actor: "test" };
export const TEST_BRAIN_DIR = path.join(process.cwd(), "tests", "fixtures", "brain");

export function memoryStore(): Store {
  return openStore(":memory:");
}

export function copyTestBrain(dir: string): void {
  for (const filename of BRAIN_FILES) fs.copyFileSync(path.join(TEST_BRAIN_DIR, filename), path.join(dir, filename));
}

export const exampleAccount = {
  name: "Example Protocol",
  website: "HTTPS://WWW.Example-Protocol.example/docs?ref=x",
  segment: "web3",
  sourceUrl: "https://news.example/launch",
  sourceDate: "2026-12-20",
};

export const HEADER = "name,website,segment,source_url,source_date";
