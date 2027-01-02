import type { Account, Person, Reply, Send } from "../db";
import type { CrmSyncProviderName } from "../domain/constants";
import type { FetchLike } from "../providers/http";

export type CrmPushResult = { remoteId: string; action: "created" | "updated" | "dry_run" };

export type CrmDealUpdate = {
  remoteCompanyId: string;
  dealStage: string;
  dealAmount?: number;
  updatedAt: string;
};

export type CrmActivity = {
  kind: "send" | "reply";
  send?: Send;
  reply?: Reply;
};

export interface CrmSyncProvider {
  readonly name: CrmSyncProviderName;
  pushCompany(account: Account): Promise<CrmPushResult>;
  pushContact(person: Person, companyRemoteId?: string): Promise<CrmPushResult>;
  pushActivity(activity: CrmActivity, contactRemoteId: string): Promise<CrmPushResult>;
  pullDealUpdates(remoteCompanyIds: string[]): Promise<CrmDealUpdate[]>;
}

export type CrmProviderOptions = {
  token?: string;
  fetcher?: FetchLike;
};

export type CrmSyncSummary = {
  provider: CrmSyncProviderName;
  pushed: number;
  skipped: number;
  errors: number;
  capReached: boolean;
  details: string[];
};

export type CrmPullSummary = {
  provider: CrmSyncProviderName;
  pulled: number;
  details: string[];
};
