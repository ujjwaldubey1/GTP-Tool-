import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openStore } from "../src/lib/db";
import { importAccountsCsv } from "../src/lib/import/accounts-csv";
import { ctx, HEADER } from "./helpers";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-test-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("persistence", () => {
  it("keeps accounts, suppression and events after reopening", () => {
    const file = path.join(dir, "test.db");
    const csv = `${HEADER}\nExample Protocol,example-protocol.example,web3,https://news.example/launch,2026-12-20\n`;

    const first = openStore(file);
    importAccountsCsv(first.repo, csv, { actor: "test" });
    first.repo.addSuppression({ type: "email", value: "x@blocked.example", reason: "opt-out", addedBy: "Ujjwal" }, ctx);
    const eventCount = first.repo.listAllEvents().length;
    first.close();

    const second = openStore(file);
    expect(second.repo.listAccounts().map((a) => a.domain)).toEqual(["example-protocol.example"]);
    expect(second.repo.listSuppression()).toHaveLength(1);
    expect(second.repo.listAllEvents()).toHaveLength(eventCount);

    const again = importAccountsCsv(second.repo, csv, { actor: "test" });
    expect(again.run).toMatchObject({ createdCount: 0, duplicateCount: 1 });
    expect(second.repo.listAccounts()).toHaveLength(1);
    second.close();
  });
});
