import { resolveTxt } from "node:dns/promises";
import { DEFAULT_DKIM_SELECTORS, type DnsCheckStatus, type DomainHealthStatus } from "../domain/constants";
import { normalizeDomain, nowUtc } from "../domain/normalize";
import { getStore } from "../db";
import type { DomainHealthCheck, Repository } from "../db";
import type { Context } from "../db/repository";

export type DnsTxtResolver = (name: string) => Promise<string[]>;

export type DomainHealthResult = {
  domain: string;
  spfStatus: DnsCheckStatus;
  spfRecord: string | null;
  dmarcStatus: DnsCheckStatus;
  dmarcPolicy: string | null;
  dmarcRecord: string | null;
  dkimStatus: DnsCheckStatus;
  dkimSelectorMatched: string | null;
  overallStatus: DomainHealthStatus;
  score: number;
  recommendations: string[];
};

export type DomainHealthOptions = {
  dkimSelectors?: string[];
  dnsResolver?: DnsTxtResolver;
};

const DNS_TIMEOUT_MS = 3000;

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("dns timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Production TXT lookup. Tests inject a mock resolver instead. */
export const nodeDnsTxtResolver: DnsTxtResolver = async (name) => {
  try {
    const rows = await withTimeout(resolveTxt(name), DNS_TIMEOUT_MS);
    return rows.map((parts) => parts.join(""));
  } catch {
    return [];
  }
};

function compact(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function spfRecords(records: string[]) {
  return records.map(compact).filter((row) => /^v=spf1\b/i.test(row));
}

function parseDmarcPolicy(record: string | null): string | null {
  if (!record) return null;
  const match = /(?:^|;)\s*p\s*=\s*([a-z]+)/i.exec(record);
  return match?.[1]?.toLowerCase() ?? null;
}

function isDkimRecord(record: string) {
  const value = compact(record);
  return /v\s*=\s*DKIM1/i.test(value) || (/\bp\s*=/.test(value) && /k\s*=\s*rsa/i.test(value) === false && /\bp\s*=\s*[A-Za-z0-9+/=]/.test(value));
}

function scorePart(status: DnsCheckStatus, pass: number, warn: number) {
  if (status === "pass") return pass;
  if (status === "warn") return warn;
  return 0;
}

export async function checkDomainHealth(domainInput: string, options: DomainHealthOptions = {}): Promise<DomainHealthResult> {
  const domain = normalizeDomain(domainInput);
  if (!domain) throw new Error("enter a valid sending domain");
  const resolve = options.dnsResolver ?? nodeDnsTxtResolver;
  const selectors = [...(options.dkimSelectors?.filter(Boolean) ?? []), ...DEFAULT_DKIM_SELECTORS].filter(
    (selector, index, all) => all.indexOf(selector) === index,
  );
  const recommendations: string[] = [];

  const spfTxt = await resolve(domain);
  const spfs = spfRecords(spfTxt);
  let spfStatus: DnsCheckStatus = "pass";
  let spfRecord: string | null = spfs[0] ?? null;
  if (spfs.length === 0) {
    spfStatus = "critical";
    recommendations.push(`Publish a TXT SPF record on ${domain} that starts with v=spf1 and ends with -all.`);
  } else if (spfs.some((row) => /(?:^|\s)\+all\s*$/i.test(row) || /\s\+all(?:\s|$)/i.test(row))) {
    spfStatus = "critical";
    spfRecord = spfs.find((row) => /\+all/i.test(row)) ?? spfRecord;
    recommendations.push(`Replace +all on ${domain}. An open SPF record lets any server send as this domain.`);
  } else if (spfs.length > 1) {
    spfStatus = "warn";
    recommendations.push(`Keep one SPF record on ${domain}. Multiple v=spf1 records break SPF evaluation.`);
  } else if (/\s~all\s*$/i.test(spfs[0])) {
    recommendations.push(`SPF on ${domain} uses ~all. Prefer -all once every sending host is listed.`);
  } else if (!/\s-all\s*$/i.test(spfs[0]) && !/\s~all\s*$/i.test(spfs[0])) {
    spfStatus = "warn";
    recommendations.push(`End the SPF record on ${domain} with ~all or -all.`);
  }

  const dmarcTxt = await resolve(`_dmarc.${domain}`);
  const dmarcRecords = dmarcTxt.map(compact).filter((row) => /v\s*=\s*DMARC1/i.test(row));
  const dmarcRecord = dmarcRecords[0] ?? null;
  const dmarcPolicy = parseDmarcPolicy(dmarcRecord);
  let dmarcStatus: DnsCheckStatus = "pass";
  if (!dmarcRecord) {
    dmarcStatus = "critical";
    recommendations.push(`Publish TXT _dmarc.${domain} with v=DMARC1 and p=quarantine or p=reject.`);
  } else if (dmarcPolicy === "none" || !dmarcPolicy) {
    dmarcStatus = "warn";
    recommendations.push(`Raise DMARC on ${domain} from p=${dmarcPolicy ?? "missing"} to p=quarantine or p=reject.`);
  } else if (dmarcPolicy !== "quarantine" && dmarcPolicy !== "reject") {
    dmarcStatus = "warn";
    recommendations.push(`Set DMARC p=quarantine or p=reject on ${domain}.`);
  }

  let dkimStatus: DnsCheckStatus = "warn";
  let dkimSelectorMatched: string | null = null;
  for (const selector of selectors) {
    const records = await resolve(`${selector}._domainkey.${domain}`);
    const match = records.map(compact).find((row) => /v\s*=\s*DKIM1/i.test(row) || /\bp\s*=/.test(row));
    if (match && isDkimRecord(match)) {
      dkimStatus = "pass";
      dkimSelectorMatched = selector;
      break;
    }
  }
  if (dkimStatus !== "pass") {
    recommendations.push(`Publish a DKIM TXT record at <selector>._domainkey.${domain} with v=DKIM1 and a p= key. Tried: ${selectors.join(", ")}.`);
  }

  const score = scorePart(spfStatus, 40, 20) + scorePart(dmarcStatus, 40, 20) + scorePart(dkimStatus, 20, 20);
  const overallStatus: DomainHealthStatus =
    spfStatus === "critical" || dmarcStatus === "critical" ? "critical" : spfStatus === "warn" || dmarcStatus === "warn" || dkimStatus === "warn" ? "warning" : "healthy";

  return {
    domain,
    spfStatus,
    spfRecord,
    dmarcStatus,
    dmarcPolicy,
    dmarcRecord,
    dkimStatus,
    dkimSelectorMatched,
    overallStatus,
    score,
    recommendations,
  };
}

export async function runAndSaveDomainHealthCheck(
  workspaceId: string | undefined,
  domain: string,
  options: DomainHealthOptions & { repo?: Repository; actor?: string } = {},
): Promise<DomainHealthCheck> {
  const repo = options.repo ?? getStore().repo;
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  void workspaceId;
  const result = await checkDomainHealth(domain, options);
  return repo.saveDomainHealthCheck(
    {
      ...result,
      checkedAt: nowUtc(),
    },
    { actor } satisfies Context,
  );
}

export function latestCriticalDns(repo: Repository, domain: string): DomainHealthCheck | null {
  const latest = repo.latestDomainHealth(domain);
  return latest?.overallStatus === "critical" ? latest : null;
}
