import type { Account, Person } from "../db";
import type { FetchLike } from "../providers/http";
import { requestCrm } from "./http";
import { nonEmpty, safeCrmError } from "./redact";
import type { CrmActivity, CrmDealUpdate, CrmProviderOptions, CrmPushResult, CrmSyncProvider } from "./types";

const BASE = "https://api.attio.com";
const TIMEOUT_MS = 10_000;

export class AttioCrmProvider implements CrmSyncProvider {
  readonly name = "attio" as const;
  private readonly token: string;
  private readonly fetcher: FetchLike;

  constructor(options: CrmProviderOptions) {
    const token = options.token?.trim();
    if (!token) throw new Error("Missing ATTIO_API_KEY");
    this.token = token;
    this.fetcher = options.fetcher ?? fetch;
  }

  private headers() {
    return { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" };
  }

  private async request(path: string, init: RequestInit) {
    try {
      const { body } = await requestCrm(this.fetcher, `${BASE}${path}`, { ...init, headers: this.headers() }, TIMEOUT_MS, [this.token], "attio");
      return body;
    } catch (error) {
      throw new Error(safeCrmError(error, [this.token]));
    }
  }

  private recordId(body: Record<string, unknown>): string {
    const data = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : body;
    const id = data.id && typeof data.id === "object" ? (data.id as { record_id?: unknown }).record_id : data.id;
    if (typeof id !== "string" || !id) throw new Error("attio upsert returned no record id");
    return id;
  }

  async pushCompany(account: Account): Promise<CrmPushResult> {
    const values: Record<string, unknown> = { domains: [account.domain] };
    const name = nonEmpty(account.name);
    if (name) values.name = name;
    const body = await this.request("/v2/objects/companies/records?matching_attribute=domains", {
      method: "PUT",
      body: JSON.stringify({ data: { values } }),
    });
    return { remoteId: this.recordId(body), action: "updated" };
  }

  async pushContact(person: Person, companyRemoteId?: string): Promise<CrmPushResult> {
    const email = person.email?.trim().toLowerCase();
    if (!email) throw new Error("contact email is required");
    const values: Record<string, unknown> = { email_addresses: [email] };
    const name = nonEmpty(person.name);
    if (name) values.name = name;
    const title = nonEmpty(person.title);
    if (title) values.job_title = title;
    if (companyRemoteId) values.company = [{ target_object: "companies", target_record_id: companyRemoteId }];
    const body = await this.request("/v2/objects/people/records?matching_attribute=email_addresses", {
      method: "PUT",
      body: JSON.stringify({ data: { values } }),
    });
    return { remoteId: this.recordId(body), action: "updated" };
  }

  async pushActivity(activity: CrmActivity, contactRemoteId: string): Promise<CrmPushResult> {
    const content =
      activity.kind === "reply"
        ? `Reply ${activity.reply?.outcome ?? ""} ${activity.reply?.notes ?? ""}`.trim()
        : `Sent: ${activity.send?.subject ?? ""}`.trim();
    const body = await this.request("/v2/notes", {
      method: "POST",
      body: JSON.stringify({
        data: {
          parent_object: "people",
          parent_record_id: contactRemoteId,
          title: activity.kind === "reply" ? "GTM reply" : "GTM send",
          content: content || "GTM activity",
        },
      }),
    });
    const data = body.data && typeof body.data === "object" ? (body.data as { id?: { note_id?: string } }) : {};
    const remoteId = data.id?.note_id;
    if (!remoteId) throw new Error("attio note create returned no id");
    return { remoteId, action: "created" };
  }

  async pullDealUpdates(remoteCompanyIds: string[]): Promise<CrmDealUpdate[]> {
    const updates: CrmDealUpdate[] = [];
    for (const companyId of remoteCompanyIds) {
      const body = await this.request(`/v2/objects/companies/records/${companyId}`, { method: "GET" });
      const data = body.data && typeof body.data === "object" ? (body.data as Record<string, unknown>) : {};
      const values = data.values && typeof data.values === "object" ? (data.values as Record<string, unknown>) : {};
      const stageRaw = values.deal_stage ?? values.stage;
      const stage = Array.isArray(stageRaw)
        ? String((stageRaw[0] as { status?: { title?: string }; value?: string } | undefined)?.status?.title ?? (stageRaw[0] as { value?: string } | undefined)?.value ?? "")
        : typeof stageRaw === "string"
          ? stageRaw
          : "";
      if (!stage) continue;
      updates.push({ remoteCompanyId: companyId, dealStage: stage, updatedAt: new Date().toISOString() });
    }
    return updates;
  }
}
