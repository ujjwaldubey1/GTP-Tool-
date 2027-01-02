import type { Account, Person } from "../db";
import type { CrmActivity, CrmDealUpdate, CrmPushResult, CrmSyncProvider } from "./types";

export class DryRunCrmProvider implements CrmSyncProvider {
  readonly name = "dry_run" as const;

  async pushCompany(account: Account): Promise<CrmPushResult> {
    return { remoteId: `dry-run-account-${account.id}`, action: "dry_run" };
  }

  async pushContact(person: Person): Promise<CrmPushResult> {
    return { remoteId: `dry-run-person-${person.id}`, action: "dry_run" };
  }

  async pushActivity(activity: CrmActivity): Promise<CrmPushResult> {
    const id = activity.kind === "reply" ? activity.reply?.id : activity.send?.id;
    return { remoteId: `dry-run-${activity.kind}-${id ?? 0}`, action: "dry_run" };
  }

  async pullDealUpdates(): Promise<CrmDealUpdate[]> {
    return [];
  }
}
