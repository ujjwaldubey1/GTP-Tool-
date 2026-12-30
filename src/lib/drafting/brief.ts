import type { Brain } from "../brain/loader";
import { COMING_SOON_PRODUCTS, isProofUrl } from "../brain/schemas";
import type { Account, Person, Signal } from "../db";
import { DRAFT_LIMITS } from "../domain/constants";
import { getContactability } from "../domain/contactability";
import { domainAndParents, emailDomain, normalizeDate, normalizeEmail, normalizeUrl } from "../domain/normalize";
import { isSharedInbox } from "../enrichment/waterfall";
import { findDisqualifiers, scoreAccount } from "../qualification/engine";
import { buildWhyNow } from "../scoring/signals";
import { contentWords, countWords, findBannedPhrases, findProducts, hasWords, splitSentences, stem } from "./text";
import type { BriefPersona, BriefProof, BriefResult, GateReason, VoiceConstraints } from "./types";

export type GateContext = {
  /** Reason from the database suppression list, if any. */
  suppressed?: string | null;
  /** True when this opportunity already has a non-dropped draft. */
  duplicate?: boolean;
  /** All signals for the account, used to recheck disqualifiers. */
  signals?: Signal[];
  now?: Date;
};

type VerifiedProof = { id: string; claim: string; url: string };

export function voiceConstraints(brain: Brain): VoiceConstraints {
  return {
    maxWords: Math.min(DRAFT_LIMITS.maxWords, brain.voice.max_words),
    maxSentences: Math.min(DRAFT_LIMITS.maxSentences, brain.voice.max_sentences),
    tone: [...brain.voice.tone],
    bannedPhrases: [...brain.voice.banned_phrases],
    neverPitch: [...new Set([...COMING_SOON_PRODUCTS, ...brain.proof.coming_soon, ...brain.voice.never_pitch])],
  };
}

/** Only verified, cited, single-sentence claims that pass the voice rules can be used. */
export function verifiedProofs(brain: Brain): VerifiedProof[] {
  const voice = voiceConstraints(brain);
  return brain.proof.proof.flatMap((item) => {
    if (item.status !== "verified" || !("url" in item) || !isProofUrl(item.url)) return [];
    if (/\btodo\b|\btbd\b|verify with founder/i.test(item.claim)) return [];
    if (findProducts(item.claim, voice.neverPitch).length || findBannedPhrases(item.claim, voice.bannedPhrases).length) return [];
    if (splitSentences(item.claim).length !== 1) return [];
    return [{ id: item.id, claim: item.claim, url: item.url }];
  });
}

export function selectPersona(person: Pick<Person, "title">, brain: Brain): BriefPersona {
  const personas = brain.personas.personas;
  let best: { persona: (typeof personas)[number]; keyword: string } | null = null;
  if (person.title) {
    for (const persona of personas) {
      for (const keyword of persona.keywords) {
        if (hasWords(person.title, keyword) && (!best || keyword.length > best.keyword.length)) best = { persona, keyword };
      }
    }
  }
  const persona = best?.persona ?? personas[0];
  return { id: persona.id, title: persona.title, caresAbout: [...persona.cares_about], matched: !!best, matchedKeyword: best?.keyword ?? null };
}

const segmentKey = (value: string) => value.trim().toLowerCase().replace(/[\s_]+/g, "-");

export function findSegment(account: Pick<Account, "segment">, brain: Brain) {
  if (!account.segment) return undefined;
  const key = segmentKey(account.segment);
  return brain.icp.segments.find((s) => s.match.some((m) => segmentKey(m) === key));
}

/** Preferred proof ids for the shipped brain files. Other ids are ranked by word overlap. */
const PREFERRED: Record<string, Record<string, string[]>> = {
  web3_contracts: {
    contract_deployment: ["languages", "web5_audit_live"],
    launch_or_funding: ["web5_audit_live", "languages"],
    security_hiring: ["swc", "web5_audit_live"],
    default: ["web5_audit_live", "fixes_and_pdf"],
  },
  pre_launch: { default: ["web5_audit_live", "fixes_and_pdf"] },
  ai_built_apps: { default: ["frontend", "services"] },
  fintech_saas: { default: ["services", "security_engineer"] },
};

const PERSONA_PROOF: Record<string, string> = {
  vp_engineering: "fixes_and_pdf",
  contract_lead: "fixes_and_pdf",
  security_lead: "services",
};

export function selectProof(account: Account, signal: Signal, persona: BriefPersona, brain: Brain): BriefProof | null {
  const candidates = verifiedProofs(brain);
  if (!candidates.length) return null;
  const segment = findSegment(account, brain);
  const type = brain.signals.signals.find((r) => r.type === signal.signalType || r.aliases.includes(signal.signalType))?.type ?? signal.signalType;
  const table = segment ? PREFERRED[segment.id] : undefined;
  const preferred = table?.[type] ?? table?.default ?? [];
  const context = new Set(
    contentWords([segment?.offer ?? "", segment?.label ?? "", signal.description, ...persona.caresAbout].join(" ")).map(stem),
  );
  const budget = voiceConstraints(brain).maxWords - 20;

  const ranked = candidates
    .map((proof, index) => {
      const overlap = contentWords(proof.claim).filter((w) => context.has(stem(w))).length;
      const rank = preferred.indexOf(proof.id);
      const preference = rank >= 0 ? 20 - rank * 5 : 0;
      const onChain = segment?.id === "web3_contracts" || segment?.id === "pre_launch";
      const personaBonus = PERSONA_PROOF[persona.id] === proof.id && (proof.id !== "fixes_and_pdf" || onChain) ? 3 : 0;
      const tooLong = countWords(proof.claim) > budget ? -100 : 0;
      return { proof, index, score: preference + personaBonus + overlap + tooLong, rank, overlap };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const top = ranked[0];
  const reason =
    top.rank >= 0
      ? `preferred for ${segment!.id} with ${type}`
      : top.overlap > 0
        ? `shares ${top.overlap} terms with the segment, signal and persona`
        : "first verified claim in proof.md";
  return { ...top.proof, reason };
}

export function isUsableSignal(signal: Signal | null | undefined, account: Account, now = new Date()): signal is Signal {
  return !!signal && signal.accountId === account.id && !!normalizeUrl(signal.sourceUrl) && !!normalizeDate(signal.signalDate, now) && !!signal.description?.trim();
}

/** The signal qualification scored highest, then fresh signals by signals.md rank and date. */
export function selectTopSignal(account: Account, signals: Signal[], brain: Brain, now = new Date()): Signal | null {
  const usable = signals.filter((s) => isUsableSignal(s, account, now));
  const rankOf = (s: Signal) => brain.signals.signals.find((r) => r.type === s.signalType || r.aliases.includes(s.signalType))?.rank ?? 999;
  return (
    usable
      .map((s) => ({ s, score: scoreAccount(account, [s], brain.icp, brain.signals, now).score ?? 0, rank: rankOf(s) }))
      .sort((a, b) => b.score - a.score || a.rank - b.rank || b.s.signalDate.localeCompare(a.s.signalDate) || b.s.id - a.s.id)[0]?.s ?? null
  );
}

function brainSuppression(account: Account, person: Person | null, brain: Brain): string | null {
  const email = normalizeEmail(person?.email ?? person?.droppedEmail);
  const domains = [...domainAndParents(account.domain), ...(email ? domainAndParents(emailDomain(email)) : [])];
  const hit = brain.suppression.entries.find((e) => (e.type === "email" ? e.value === email : domains.includes(e.value)));
  return hit ? `suppressed ${hit.type} ${hit.value}: ${hit.reason}` : null;
}

/** Runs the pre-draft gate and, when it passes, assembles the cited research brief. */
export function buildResearchBrief(
  account: Account,
  person: Person | null,
  signal: Signal | null,
  brain: Brain,
  gate: GateContext = {},
): BriefResult {
  const drop = (reason: GateReason, detail: string): BriefResult => ({ ok: false, status: "DROP", reason, detail });

  const suppressed = gate.suppressed ?? brainSuppression(account, person, brain) ?? (account.qualificationStatus === "suppressed" ? "account is suppressed" : null);
  if (suppressed) return drop("suppressed", suppressed);

  if (account.qualificationStatus !== "shortlisted") return drop("not_shortlisted", `qualification status is ${account.qualificationStatus ?? "not run"}`);
  if (account.status !== "new" && account.status !== "qualified") return drop("not_shortlisted", `account status is ${account.status}`);
  const disqualified = findDisqualifiers(account, gate.signals ?? (signal ? [signal] : []), brain.icp);
  if (disqualified.length) return drop("not_shortlisted", disqualified[0]);

  if (!person || person.accountId !== account.id) return drop("contact_not_eligible", "no contact for this account");
  const contact = getContactability(person);
  if (contact.status !== "ELIGIBLE" || !person.email || person.emailVerificationStatus !== "valid") {
    return drop("contact_not_eligible", `${contact.status}: ${contact.reason}`);
  }
  if (isSharedInbox(person.email)) return drop("contact_not_eligible", "shared inbox");

  if (!isUsableSignal(signal, account, gate.now)) return drop("no_link_no_signal", "no signal with both an http(s) source URL and a valid date");

  const persona = selectPersona(person, brain);
  const proof = selectProof(account, signal, persona, brain);
  if (!proof) return drop("no_verified_proof", "proof.md has no verified, non-TODO claim");

  if (gate.duplicate) return drop("duplicate_opportunity", "a draft already exists for this person, signal and source URL");

  const segment = findSegment(account, brain);
  return {
    ok: true,
    brief: {
      company: { id: account.id, name: account.name, domain: account.domain, segment: account.segment, offer: segment?.offer ?? null },
      contact: { id: person.id, name: person.name, title: person.title, sourceUrl: person.sourceUrl },
      persona,
      signal: {
        id: signal.id,
        type: signal.signalType,
        description: signal.description,
        date: signal.signalDate,
        sourceUrl: signal.sourceUrl,
        whyNow: signal.whyNow ?? buildWhyNow(signal),
      },
      proof,
      voice: voiceConstraints(brain),
      brainVersion: brain.version,
    },
  };
}
