import type { Brain } from "../brain/loader";
import { DRAFT_LIMITS } from "../domain/constants";
import { verifiedProofs, voiceConstraints } from "./brief";
import { claimCore, contentWords, countWords, extractUrls, findBannedPhrases, findProducts, fold, hasWords, maskUrls, numbersIn, splitSentences, stem } from "./text";
import type { CheckId, DraftCandidate, ResearchBrief, ValidationResult, ValidatorCheck } from "./types";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split("-").map(Number);
  const month = MONTHS[m - 1];
  const short = month.slice(0, 3);
  return [iso, `${month} ${d}`, `${short} ${d}`, `${d} ${month}`, `${d} ${short}`, `${m}/${d}/${y}`];
}

const SOCIAL_PROOF = [
  /\b(our|my) (customers?|clients?|users?)\b/i,
  /\b(customers?|clients?|teams?|companies|protocols?) (like|such as|including)\b/i,
  /\btrusted by\b/i,
  /\b(we|i)('ve| have)? (helped|saved|audited|secured|protected|worked with|partnered)\b/i,
  /\bcase stud(y|ies)\b/i,
  /\bguarantee(d|s)?\b/i,
  /\btodo\b/i,
];

const NUMBER_WORDS = /\b(percent|hundreds?|thousands?|millions?|billions?|dozens?|twice|double|triple)\b/gi;

/** Deterministic checks every draft must pass before it can be saved as pending_review. */
export function validateDraft(candidate: DraftCandidate, brief: ResearchBrief, brain: Brain): ValidationResult {
  const subject = typeof candidate?.subject === "string" ? candidate.subject.trim() : "";
  const body = typeof candidate?.body === "string" ? candidate.body.trim() : "";
  const voice = voiceConstraints(brain);
  const maxWords = Math.min(voice.maxWords, brief.voice.maxWords);
  const maxSentences = Math.min(voice.maxSentences, brief.voice.maxSentences);
  const wordCount = countWords(body);
  const sentences = splitSentences(body);
  const sentenceCount = sentences.length;
  const all = `${subject}\n${body}`;
  const checks: ValidatorCheck[] = [];
  const check = (id: CheckId, label: string, passed: boolean, detail: string) => checks.push({ id, label, passed, detail });

  check("missing_content", "content", !!subject && !!body, !subject ? "subject is empty" : !body ? "body is empty" : "subject and body present");

  const subjectWords = countWords(subject);
  const subjectOk = subjectWords <= DRAFT_LIMITS.subjectMaxWords && !/[\r\n]/.test(subject) && extractUrls(subject).length === 0;
  check("subject_invalid", "subject", subjectOk, subjectOk ? `${subjectWords} words` : `subject must be one line of at most ${DRAFT_LIMITS.subjectMaxWords} words without links`);

  check("word_count_exceeded", "words", wordCount <= maxWords, `${wordCount} / ${maxWords} words`);
  check("sentence_count_exceeded", "sentences", sentenceCount <= maxSentences, `${sentenceCount} / ${maxSentences} sentences`);

  if (brief.voice.noExclamationMarks) {
    const bang = subject.includes("!") || body.includes("!");
    check("exclamation_mark_disallowed", "no exclamation marks", !bang, bang ? "subject or body contains !" : "no exclamation marks");
  }
  if (brief.voice.lowercaseSubject) {
    const lower = subject === subject.toLowerCase();
    check("subject_not_lowercase", "lowercase subject", lower, lower ? "subject is lowercase" : "subject must be lowercase");
  }

  const banned = findBannedPhrases(all, [...new Set([...voice.bannedPhrases, ...brief.voice.bannedPhrases])]);
  check("banned_phrase", "no banned phrases", banned.length === 0, banned.length ? `found ${banned.map((b) => `"${b}"`).join(", ")}` : "none found");

  const products = findProducts(all, [...new Set([...voice.neverPitch, ...brief.voice.neverPitch, ...brain.proof.coming_soon, ...brain.voice.never_pitch])]);
  check("coming_soon_product", "no coming-soon products", products.length === 0, products.length ? `mentions ${products.join(", ")}` : "none found");
  check("do_not_pitch_violation", "do not pitch", products.length === 0, products.length ? `mentions ${products.join(", ")}` : "none found");

  const first = sentences[0] ?? "";
  const namesCompany = (text: string) => hasWords(text, brief.company.name) || hasWords(text, brief.company.domain);
  const companyOk = namesCompany(first);
  check("missing_company", "company", companyOk, companyOk ? `opens with ${brief.company.name}` : `first sentence must name ${brief.company.name} or ${brief.company.domain}`);

  const signalUrl = brief.signal.sourceUrl;
  const signalUrlOk = candidate?.citedSignalUrl === signalUrl && body.includes(signalUrl);
  check("signal_url_mismatch", "signal URL", signalUrlOk, signalUrlOk ? signalUrl : `draft must cite ${signalUrl}`);

  const companyWords = new Set(contentWords(`${brief.company.name} ${brief.company.domain}`).map(stem));
  const factWords = contentWords(brief.signal.description).filter((w) => !companyWords.has(stem(w)));
  const firstWords = new Set(contentWords(first).map(stem));
  const factHit = factWords.length === 0 ? true : factWords.some((w) => firstWords.has(stem(w)));
  const dated = dateForms(brief.signal.date).some((form) => fold(first).includes(fold(form)));
  const known = [signalUrl, brief.proof.url];
  const bodyUrls = extractUrls(body, known);
  const linkedFirst = first.includes("URL") && bodyUrls[0] === signalUrl;
  const missing = [!dated && `date ${brief.signal.date}`, !factHit && "a fact from the signal", !linkedFirst && "the signal URL"].filter(Boolean);
  check("missing_signal", "dated signal", missing.length === 0, missing.length ? `first sentence is missing ${missing.join(", ")}` : `signal from ${brief.signal.date}`);

  const proof = verifiedProofs(brain).find((p) => p.id === brief.proof.id && p.claim === brief.proof.claim && p.url === brief.proof.url);
  const proofUrl = brief.proof.url;
  const proofUrlOk = !!proof && candidate?.citedProofUrl === proofUrl && body.includes(proofUrl);
  check("proof_url_mismatch", "proof URL", proofUrlOk, proofUrlOk ? proofUrl : `draft must cite ${proofUrl}`);

  const core = claimCore(brief.proof.claim);
  const flatBody = body.replace(/\s+/g, " ");
  const quoted = !!proof && flatBody.toLowerCase().includes(core.toLowerCase());
  const proofSentence = sentences.find((s) => fold(s).includes(fold(maskUrls(core))));
  const proofLinked = !!proofSentence && bodyUrls[1] === proofUrl && proofSentence.includes("URL") && proofSentence !== first;
  check(
    "unverified_proof",
    "verified proof",
    quoted && proofLinked,
    !proof ? "proof is not a verified proof.md entry" : !quoted ? `body must state proof ${proof.id} as written in proof.md` : !proofLinked ? "proof URL must sit beside the proof claim" : `proof ${proof.id}`,
  );

  const urls = extractUrls(all, known);
  const unknown = urls.filter((u) => u !== signalUrl && u !== proofUrl);
  check("unknown_url", "known links", unknown.length === 0 && urls.length <= 2, unknown.length ? `unexpected link ${unknown[0]}` : urls.length > 2 ? "too many links" : "only cited links");

  const evidence = [brief.company.name, brief.company.domain, brief.contact.name, brief.signal.description, brief.signal.date, brief.proof.claim].join(" ");
  const allowedNumbers = new Set(numbersIn(evidence).flatMap((n) => [n, String(Number(n))]));
  const invented = numbersIn(all).filter((n) => !allowedNumbers.has(n) && !allowedNumbers.has(String(Number(n))));
  const rest = fold(maskUrls(all, " ")).replace(fold(core), " ");
  const evidenceFolded = fold(evidence);
  const social = SOCIAL_PROOF.map((r) => rest.match(r)?.[0]).find((hit) => hit && !evidenceFolded.includes(hit));
  const numberWord = (rest.match(NUMBER_WORDS) ?? []).find((w) => !evidenceFolded.includes(w));
  const percent = /%/.test(rest) && !evidence.includes("%");
  const ungrounded = invented.length ? `number ${invented[0]} is not in the evidence` : social ? `unsupported claim "${social}"` : numberWord ? `unsupported quantity "${numberWord}"` : percent ? "unsupported percentage" : null;
  check("ungrounded_claim", "grounded", !ungrounded, ungrounded ?? "no unsupported metrics or customer claims");

  const last = sentences.at(-1) ?? "";
  const askOk = sentenceCount >= 2 && /\?["')\]]*$/.test(last) && last !== proofSentence;
  check("missing_ask", "ask", askOk, askOk ? "ends with a question" : "last sentence must be a question");

  const failures = checks.filter((c) => !c.passed);
  return { ok: failures.length === 0, wordCount, sentenceCount, maxWords, maxSentences, checks, failures };
}

export function describeFailures(result: ValidationResult): string {
  return result.failures.map((f) => `${f.id}: ${f.detail}`).join("; ");
}
