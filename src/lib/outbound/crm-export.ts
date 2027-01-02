import fs from "node:fs";
import path from "node:path";
import { toCsv } from "../csv";
import { getStore, type Repository } from "../db";
import { CRM_COLUMNS, type CrmExportProvider, type CrmRecord, type OutboundOptions } from "./types";

export function buildCrmRecords(repo: Repository): CrmRecord[] {
  const approvals = new Map(repo.listApprovals().map((a) => [a.draftId, a]));
  const sends = new Map<number, ReturnType<Repository["listSends"]>[number]>();
  for (const send of [...repo.listSends()].sort((a, b) => a.id - b.id)) {
    if (!sends.has(send.draftId)) sends.set(send.draftId, send);
  }
  const latestReply = new Map<number, ReturnType<Repository["listReplies"]>[number]>();
  for (const reply of repo.listReplies()) if (!latestReply.has(reply.sendId)) latestReply.set(reply.sendId, reply);

  return repo.listOutboundDrafts().flatMap((draft) => {
    const approval = approvals.get(draft.id);
    const brief = draft.researchBrief;
    if (approval?.decision !== "approved" || !brief) return [];
    const account = repo.getAccount(draft.accountId);
    const person = draft.personId ? repo.getPerson(draft.personId) : null;
    const send = sends.get(draft.id);
    const reply = send ? latestReply.get(send.id) : undefined;
    return [
      {
        domain: account?.domain ?? brief.company.domain,
        company_name: account?.name ?? brief.company.name,
        contact_name: person?.name ?? brief.contact.name,
        contact_email: send?.recipientEmail ?? person?.email ?? "",
        title: person?.title ?? brief.contact.title ?? "",
        signal_type: brief.signal.type,
        signal_url: brief.signal.sourceUrl,
        signal_date: brief.signal.date,
        draft_status: draft.status,
        approver_name: approval.approverName,
        approved_at: approval.decidedAt,
        send_status: send?.status ?? "",
        sent_at: send?.sentAt ?? "",
        reply_outcome: reply?.outcome ?? "",
        reply_notes: reply?.notes ?? "",
      },
    ];
  });
}

export function crmCsv(records: CrmRecord[]): string {
  return toCsv([...CRM_COLUMNS], records);
}

export class CsvFileCrmExport implements CrmExportProvider {
  readonly name = "csv";
  constructor(private readonly file: string) {}

  async export(records: CrmRecord[]) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, crmCsv(records), "utf8");
    return { location: this.file, count: records.length };
  }
}

export function exportCrmCsv(options: OutboundOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const records = buildCrmRecords(repo);
  const summary = {
    total: records.length,
    approved: records.filter((r) => r.draft_status === "approved").length,
    sent: records.filter((r) => r.draft_status === "sent").length,
    replied: records.filter((r) => r.reply_outcome).length,
  };
  repo.recordExport({ kind: "crm", ...summary }, { actor });
  return { csv: crmCsv(records), records, summary };
}

export async function exportToCrm(provider: CrmExportProvider, options: OutboundOptions = {}) {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  try {
    const result = await provider.export(buildCrmRecords(repo));
    repo.recordExport({ kind: "crm", provider: provider.name, ...result }, { actor });
    return result;
  } catch (error) {
    repo.logFailure({ actor }, "export", "export.crm", error);
    throw error;
  }
}
