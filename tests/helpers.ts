import { openStore, type Store } from "../src/lib/db";

export const ctx = { actor: "test" };

export function memoryStore(): Store {
  return openStore(":memory:");
}

export const exampleAccount = {
  name: "Example Protocol",
  website: "HTTPS://WWW.Example-Protocol.example/docs?ref=x",
  segment: "web3",
  sourceUrl: "https://news.example/launch",
  sourceDate: "2026-12-20",
};

export const HEADER = "name,website,segment,source_url,source_date";
