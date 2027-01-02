import type { Account, Person } from "../db";
import type { FetchLike } from "../providers/http";
import { requestCrm } from "./http";
import { nonEmpty, safeCrmError } from "./redact";
import type { CrmActivity, CrmDealUpdate, CrmProviderOptions, CrmPushResult, CrmSyncProvider } from "./types";

const BASE = "https://api.hubapi.com";
const TIMEOUT_MS = 10_000;

export class HubSpotCrmProvider implements CrmSyncProvider {
  readonly name = "hubspot" as const;
  private readonly token: string;
  private readonly fetcher: FetchLike;

  constructor(options: CrmProviderOptions) {
    const token = options.token?.trim();
    if (!token) throw new Error("Missing HUBSPOT_ACCESS_TOKEN");
    this.token = token;
    this.fetcher = options.fetcher ?? fetch;
  }

  private headers() {
    return { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" };
  }

  private async request(path: string, init: RequestInit) {
    try {
      const { body } = await requestCrm(this.fetcher, `${BASE}${path}`, { ...init, headers: this.headers() }, TIMEOUT_MS, [this.token], "hubspot");
      return body;
    } catch (error) {
      throw new Error(safeCrmError(error, [this.token]));
    }
  }

  private async search(object: "companies" | "contacts", property: string, value: string): Promise<string | null> {
    const body = await this.request(`/crm/v3/objects/${object}/search`, {
      method: "POST",
      body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: property, operator: "EQ", value }] }], limit: 1 }),
    });
    const results = Array.isArray(body.results) ? body.results : [];
    const id = results[0] && typeof results[0] === "object" ? (results[0] as { id?: unknown }).id : null;
    return typeof id === "string" ? id : null;
  }

  async pushCompany(account: Account): Promise<CrmPushResult> {
    const existing = await this.search("companies", "domain", account.domain);
    const properties: Record<string, string> = { domain: account.domain };
    const name = nonEmpty(account.name);
    if (name) properties.name = name;
    if (existing) {
      await this.request(`/crm/v3/objects/companies/${existing}`, { method: "PATCH", body: JSON.stringify({ properties }) });
      return { remoteId: existing, action: "updated" };
    }
    const created = await this.request("/crm/v3/objects/companies", { method: "POST", body: JSON.stringify({ properties }) });
    if (typeof created.id !== "string") throw new Error("hubspot company create returned no id");
    return { remoteId: created.id, action: "created" };
  }

  async pushContact(person: Person, companyRemoteId?: string): Promise<CrmPushResult> {
    const email = person.email?.trim().toLowerCase();
    if (!email) throw new Error("contact email is required");
    const existing = await this.search("contacts", "email", email);
    const properties: Record<string, string> = { email };
    const name = nonEmpty(person.name);
    if (name) {
      const [firstname, ...rest] = name.split(/\s+/);
      properties.firstname = firstname;
      if (rest.length) properties.lastname = rest.join(" ");
    }
    const title = nonEmpty(person.title);
    if (title) properties.jobtitle = title;
    let remoteId = existing;
    let action: CrmPushResult["action"] = "updated";
    if (existing) {
      await this.request(`/crm/v3/objects/contacts/${existing}`, { method: "PATCH", body: JSON.stringify({ properties }) });
    } else {
      const created = await this.request("/crm/v3/objects/contacts", { method: "POST", body: JSON.stringify({ properties }) });
      if (typeof created.id !== "string") throw new Error("hubspot contact create returned no id");
      remoteId = created.id;
      action = "created";
    }
    if (companyRemoteId && remoteId) {
      await this.request(`/crm/v3/objects/contacts/${remoteId}/associations/companies/${companyRemoteId}/contact_to_company`, { method: "PUT" });
    }
    return { remoteId: remoteId!, action };
  }

  async pushActivity(activity: CrmActivity, contactRemoteId: string): Promise<CrmPushResult> {
    const bodyText =
      activity.kind === "reply"
        ? `Reply ${activity.reply?.outcome ?? ""} ${activity.reply?.notes ?? ""}`.trim()
        : `Sent: ${activity.send?.subject ?? ""}`.trim();
    const created = await this.request("/crm/v3/objects/notes", {
      method: "POST",
      body: JSON.stringify({
        properties: { hs_note_body: bodyText || "GTM activity", hs_timestamp: new Date().toISOString() },
        associations: [{ to: { id: contactRemoteId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 202 }] }],
      }),
    });
    if (typeof created.id !== "string") throw new Error("hubspot note create returned no id");
    return { remoteId: created.id, action: "created" };
  }

  async pullDealUpdates(remoteCompanyIds: string[]): Promise<CrmDealUpdate[]> {
    const updates: CrmDealUpdate[] = [];
    for (const companyId of remoteCompanyIds) {
      const body = await this.request(`/crm/v3/objects/companies/${companyId}/associations/deals`, { method: "GET" });
      const results = Array.isArray(body.results) ? body.results : [];
      for (const row of results) {
        const dealId = row && typeof row === "object" ? String((row as { id?: unknown }).id ?? "") : "";
        if (!dealId) continue;
        const deal = await this.request(`/crm/v3/objects/deals/${dealId}?properties=dealstage,amount,hs_lastmodifieddate`, { method: "GET" });
        const props = deal.properties && typeof deal.properties === "object" ? (deal.properties as Record<string, unknown>) : {};
        const stage = typeof props.dealstage === "string" ? props.dealstage : "";
        if (!stage) continue;
        updates.push({
          remoteCompanyId: companyId,
          dealStage: stage,
          dealAmount: typeof props.amount === "string" && props.amount ? Number(props.amount) : undefined,
          updatedAt: typeof props.hs_lastmodifieddate === "string" ? props.hs_lastmodifieddate : new Date().toISOString(),
        });
      }
    }
    return updates;
  }
}
