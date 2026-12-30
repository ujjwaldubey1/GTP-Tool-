import type { InboundLead, Repository } from "../db";

export type InboundRow = Omit<InboundLead, "rawEnrichment">;

export type InboundView = {
  leads: InboundRow[];
  metrics: ReturnType<Repository["getInboundMetrics"]>;
  liveEnrichment: boolean;
  liveSlack: boolean;
};

export function loadInboundView(repo: Repository, testDataset: boolean, env: Record<string, string | undefined> = process.env): InboundView {
  return {
    leads: repo.listInboundLeads().map((lead) => {
      const row: Partial<InboundLead> = { ...lead };
      delete row.rawEnrichment;
      return row as InboundRow;
    }),
    metrics: repo.getInboundMetrics(),
    liveEnrichment: !testDataset && !!env.EXA_API_KEY?.trim(),
    liveSlack: !testDataset && !!env.SLACK_INBOUND_WEBHOOK_URL?.trim(),
  };
}
