export type GateReason =
  | "suppressed"
  | "not_shortlisted"
  | "contact_not_eligible"
  | "no_link_no_signal"
  | "no_verified_proof"
  | "product_not_configured"
  | "duplicate_opportunity";

export type BriefPersona = {
  id: string;
  title: string;
  caresAbout: string[];
  /** False when no title keyword matched and the fallback persona was used. */
  matched: boolean;
  matchedKeyword: string | null;
};

export type BriefSignal = {
  id: number;
  type: string;
  description: string;
  date: string;
  sourceUrl: string;
  whyNow: string;
};

export type BriefProof = {
  id: string;
  claim: string;
  url: string;
  reason: string;
};

export type VoiceExampleBrief = {
  subject: string;
  body: string;
  reason: string;
};

export type VoiceConstraints = {
  maxWords: number;
  maxSentences: number;
  tone: string[];
  bannedPhrases: string[];
  neverPitch: string[];
  stylePreset?: import("../domain/constants").StylePreset;
  ctaStyle?: import("../domain/constants").CtaStyle;
  lowercaseSubject?: boolean;
  noExclamationMarks?: boolean;
  customDirectives?: string[];
  winningExamples?: VoiceExampleBrief[];
  rejectedExamples?: VoiceExampleBrief[];
};

export type ResearchBrief = {
  company: { id: number; name: string; domain: string; segment: string | null; offer: string | null };
  contact: { id: number; name: string; title: string | null; sourceUrl: string };
  persona: BriefPersona;
  signal: BriefSignal;
  proof: BriefProof;
  voice: VoiceConstraints;
  brainVersion: string;
};

export type BriefResult =
  | { ok: true; brief: ResearchBrief }
  | { ok: false; status: "DROP"; reason: GateReason; detail: string };

export type DraftCandidate = {
  subject: string;
  body: string;
  citedSignalUrl: string;
  citedProofUrl: string;
};

export type CheckId =
  | "missing_content"
  | "subject_invalid"
  | "word_count_exceeded"
  | "sentence_count_exceeded"
  | "banned_phrase"
  | "coming_soon_product"
  | "do_not_pitch_violation"
  | "missing_company"
  | "missing_signal"
  | "signal_url_mismatch"
  | "proof_url_mismatch"
  | "unverified_proof"
  | "ungrounded_claim"
  | "unknown_url"
  | "missing_ask"
  | "exclamation_mark_disallowed"
  | "subject_not_lowercase";

export type ValidatorCheck = { id: CheckId; label: string; passed: boolean; detail: string };

export type ValidationResult = {
  ok: boolean;
  wordCount: number;
  sentenceCount: number;
  maxWords: number;
  maxSentences: number;
  checks: ValidatorCheck[];
  failures: ValidatorCheck[];
};

export type DraftRequest = {
  brief: ResearchBrief;
  /** Present only on the single repair attempt. */
  repair?: { previous: DraftCandidate; failures: ValidatorCheck[] };
};

export interface DraftGeneratorProvider {
  readonly name: string;
  readonly model: string;
  /** True for paid LLM providers. Only these get one repair retry. */
  readonly live: boolean;
  generate(request: DraftRequest): Promise<DraftCandidate>;
}
