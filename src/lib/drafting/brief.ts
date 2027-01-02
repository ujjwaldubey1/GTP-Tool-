import type { Brain } from "../brain/loader";
import { isProofUrl } from "../brain/schemas";
import type { Account, Person, Signal } from "../db";
import { DRAFT_LIMITS } from "../domain/constants";
import { getContactability } from "../domain/contactability";
import { domainAndParents, emailDomain, normalizeDate, normalizeEmail, normalizeUrl } from "../domain/normalize";
import { isSharedInbox } from "../enrichment/waterfall";
import { findDisqualifiers, scoreAccount } from "../qualification/engine";
import { buildWhyNow } from "../scoring/signals";
import { contentWords, countWords, findBannedPhrases, findProducts, hasWords, splitSentences, stem } from "./text";
import { DRAFT_LIMITS as VOICE_CEILING } from "../domain/constants";
import { presetLimits, type WorkspaceVoiceSettings } from "./styles";
import type { BriefPersona, BriefProof, BriefResult, GateReason, VoiceConstraints, VoiceExampleBrief } from "./types";

export type GateContext = {
  /** Reason from the database suppression list, if any. */
  suppressed?: string | null;
  /** True when this opportunity already has a non-dropped draft. */
  duplicate?: boolean;
  /** All signals for the account, used to recheck disqualifiers. */
  signals?: Signal[];
  now?: Date;
  voice?: {
    settings: WorkspaceVoiceSettings;
    winning: VoiceExampleBrief[];
    rejected: VoiceExampleBrief[];
  };
};

type VerifiedProof = { id: string; claim: string; url: string };

export function voiceConstraints(brain: Brain, overlay?: GateContext["voice"]): VoiceConstraints {
  const base: VoiceConstraints = {
    maxWords: Math.min(DRAFT_LIMITS.defaultMaxWords, DRAFT_LIMITS.maxWords, brain.voice.max_words),
    maxSentences: Math.min(DRAFT_LIMITS.defaultMaxSentences, DRAFT_LIMITS.maxSentences, brain.voice.max_sentences),
    tone: [...brain.voice.tone],
    bannedPhrases: [...brain.voice.banned_phrases],
    neverPitch: [...new Set([...brain.proof.coming_soon, ...brain.voice.never_pitch])],
  };
  if (!overlay) return base;
  const settings = overlay.settings;
  const preset = presetLimits(settings.activePreset);
  return {
    ...base,
    maxWords: Math.min(VOICE_CEILING.maxWords, brain.voice.max_words, settings.maxWords, preset.maxWords),
    maxSentences: Math.min(VOICE_CEILING.maxSentences, brain.voice.max_sentences, settings.maxSentences, preset.maxSentences),
    bannedPhrases: [...new Set([...base.bannedPhrases, ...settings.extraBannedPhrases])],
    stylePreset: settings.activePreset,
    ctaStyle: settings.ctaStyle,
    lowercaseSubject: settings.lowercaseSubject,
    noExclamationMarks: settings.noExclamationMarks,
    customDirectives: [...settings.customDirectives],
    winningExamples: overlay.winning.slice(0, 3),
    rejectedExamples: overlay.rejected.slice(0, 2),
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

export function selectProof(account: Account, signal: Signal, persona: BriefPersona, brain: Brain): BriefProof | null {
  const candidates = verifiedProofs(brain);
  if (!candidates.length) return null;
  const segment = findSegment(account, brain);
  const context = new Set(
    contentWords([segment?.offer ?? "", segment?.label ?? "", signal.description, ...persona.caresAbout].join(" ")).map(stem),
  );
  const budget = voiceConstraints(brain).maxWords - 20;

  const ranked = candidates
    .map((proof, index) => {
      const overlap = contentWords(proof.claim).filter((w) => context.has(stem(w))).length;
      const tooLong = countWords(proof.claim) > budget ? -100 : 0;
      return { proof, index, score: overlap + tooLong, overlap };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const top = ranked[0];
  const reason = top.overlap > 0 ? `shares ${top.overlap} terms with the segment, signal and persona` : "first verified claim in proof.md";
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
  if (!proof) return drop("product_not_configured", "Configure your product in Onboarding or add a verified claim with an https URL in Brain -> proof.md");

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
      voice: voiceConstraints(brain, gate.voice),
      brainVersion: brain.version,
    },
  };
}
