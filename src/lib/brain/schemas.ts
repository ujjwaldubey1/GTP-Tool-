import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { LIMITS, SUPPRESSION_TYPES } from "../domain/constants";
import { normalizeDomain, normalizeEmail } from "../domain/normalize";
import { BRAIN_FILES, type BrainFileName } from "./files";

export { BRAIN_FILES, type BrainFileName };

/** Kept so older tests can import the symbol. Coming-soon names now live in each workspace brain. */
export const COMING_SOON_PRODUCTS: readonly string[] = [];
export const MAX_BRAIN_FILE_BYTES = 20_000;

const text = z.string().trim().min(1);
const id = z.string().regex(/^[a-z0-9_]+$/, "use lowercase letters, digits and underscores");
const list = z.array(text);
const points = (max: number) => z.number().int().min(0).max(max);

const domain = z.string().transform((value, ctx) => {
  const result = normalizeDomain(value);
  if (!result) {
    ctx.addIssue({ code: "custom", message: `invalid domain "${value}"` });
    return z.NEVER;
  }
  return result;
});

function uniqueBy<T>(items: T[], key: (item: T) => string) {
  return new Set(items.map(key)).size === items.length;
}

export const icpSchema = z.strictObject({
  min_score: points(100),
  segments: z
    .array(z.strictObject({ id, label: text, match: list.min(1), fit: points(20), offer: text }))
    .min(1)
    .refine((s) => uniqueBy(s, (x) => x.id), "segment ids must be unique"),
  disqualifiers: z
    .array(
      z.strictObject({
        id,
        reason: text,
        kind: z.literal("suppressed_domain").optional(),
        segments: list.default([]),
        keywords: list.default([]),
        domains: z.array(domain).default([]),
      }),
    )
    .min(1)
    .refine((d) => uniqueBy(d, (x) => x.id), "disqualifier ids must be unique"),
});

export const signalsSchema = z
  .strictObject({
    require_source_url: z.literal(true),
    require_signal_date: z.literal(true),
    signals: z
      .array(z.strictObject({ type: id, rank: z.number().int().min(1), weight: points(20), criteria: text, aliases: z.array(id).default([]) }))
      .min(1)
      .refine((s) => uniqueBy(s.flatMap((x) => [x.type, ...x.aliases]), (t) => t), "signal types must be unique"),
    freshness: z
      .array(z.strictObject({ max_age_days: z.number().int().min(0), timing: points(25) }))
      .min(1)
      .refine((w) => w.every((x, i) => i === 0 || x.max_age_days > w[i - 1].max_age_days), "freshness windows must be in ascending order"),
    stale_after_days: z.number().int().min(1),
    strength: z.strictObject({
      first_hand: points(20),
      reported: points(20),
      inferred: points(20),
      per_extra_signal: points(20),
      max_extra: points(20),
    }),
    source: z.strictObject({
      company_domain: points(15),
      other: points(15),
      groups: z.array(z.strictObject({ name: text, score: points(15), hosts: z.array(domain).min(1) })),
    }),
  })
  .refine((s) => s.freshness.every((w) => w.max_age_days <= s.stale_after_days), {
    message: "freshness windows cannot exceed stale_after_days",
    path: ["freshness"],
  });

export const personasSchema = z.strictObject({
  personas: z
    .array(z.strictObject({ id, title: text, keywords: list.min(1), stage: text.optional(), cares_about: list.min(1) }))
    .min(1),
});

export function isProofUrl(value: string): boolean {
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.port && url.hostname.includes(".");
  } catch {
    return false;
  }
}

const proofItem = z.discriminatedUnion("status", [
  z.strictObject({
    id,
    status: z.literal("verified"),
    claim: text,
    url: z.string().refine(isProofUrl, "proof url must be an https link"),
  }),
  z.strictObject({
    id,
    status: z.literal("todo"),
    claim: text.refine((c) => c.includes("TODO"), "todo proof items must be marked TODO"),
  }),
]);

export const proofSchema = z.strictObject({
  proof: z.array(proofItem).min(1).refine((p) => uniqueBy(p, (x) => x.id), "proof ids must be unique"),
  coming_soon: list,
});

export const voiceSchema = z.strictObject({
  max_sentences: z.number().int().min(1).max(10),
  max_words: z.number().int().min(1).max(300),
  tone: list.min(1),
  banned_phrases: list.min(1),
  never_pitch: list,
  examples: z.strictObject({ winning: list, rejected: list }),
});

export const suppressionSchema = z.strictObject({
  entries: z
    .array(
      z
        .strictObject({
          type: z.enum(SUPPRESSION_TYPES),
          value: z.string(),
          reason: text.max(LIMITS.reasonMax),
        })
        .transform((entry, ctx) => {
          const value = entry.type === "domain" ? normalizeDomain(entry.value) : normalizeEmail(entry.value);
          if (!value) {
            ctx.addIssue({ code: "custom", message: `invalid ${entry.type} "${entry.value}"`, path: ["value"] });
            return z.NEVER;
          }
          return { ...entry, value };
        }),
    )
    .max(1000)
    .refine((e) => uniqueBy(e, (x) => `${x.type}:${x.value}`), "duplicate suppression entries"),
});

export const BRAIN_SCHEMAS = {
  "icp.md": icpSchema,
  "signals.md": signalsSchema,
  "personas.md": personasSchema,
  "proof.md": proofSchema,
  "voice.md": voiceSchema,
  "suppression.md": suppressionSchema,
} satisfies Record<BrainFileName, z.ZodType>;

export type BrainData<F extends BrainFileName> = z.output<(typeof BRAIN_SCHEMAS)[F]>;
export type BrainFile<F extends BrainFileName> = { filename: F; data: BrainData<F>; body: string; content: string };
export type ParseResult<F extends BrainFileName> = { ok: true; file: BrainFile<F> } | { ok: false; errors: string[] };

function mentionedTerm(value: string, terms: string[]): string | undefined {
  const lower = value.toLowerCase();
  return terms.find((term) => term && lower.includes(term.toLowerCase()));
}

export function parseBrainFile<F extends BrainFileName>(filename: F, content: string): ParseResult<F> {
  if (typeof content !== "string") return { ok: false, errors: ["content must be text"] };
  if (new TextEncoder().encode(content).length > MAX_BRAIN_FILE_BYTES) {
    return { ok: false, errors: [`file is larger than ${MAX_BRAIN_FILE_BYTES} bytes`] };
  }
  const normalized = content.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(normalized);
  if (!match) return { ok: false, errors: ["missing YAML frontmatter between --- lines"] };

  let raw: unknown;
  try {
    raw = parseYaml(match[1], { maxAliasCount: 0, uniqueKeys: true });
  } catch (error) {
    return { ok: false, errors: [`invalid YAML: ${error instanceof Error ? error.message.split("\n")[0] : "parse error"}`] };
  }
  const parsed = BRAIN_SCHEMAS[filename].safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "frontmatter"}: ${i.message}`) };
  }
  const body = match[2];
  const data = parsed.data as BrainData<F>;
  if (filename === "proof.md") {
    const proof = data as BrainData<"proof.md">;
    for (const item of proof.proof) {
      if (item.status === "verified") {
        const hit = mentionedTerm(item.claim, proof.coming_soon);
        if (hit) return { ok: false, errors: [`proof: ${hit} is coming soon and cannot be presented as live`] };
      }
    }
    const bodyHit = mentionedTerm(body, proof.coming_soon);
    if (bodyHit) return { ok: false, errors: [`body: ${bodyHit} is coming soon; list it only in coming_soon or never_pitch`] };
  }
  if (filename === "voice.md") {
    const voice = data as BrainData<"voice.md">;
    const bodyHit = mentionedTerm(body, voice.never_pitch);
    if (bodyHit) return { ok: false, errors: [`body: ${bodyHit} is coming soon; list it only in coming_soon or never_pitch`] };
  }
  return { ok: true, file: { filename, data, body, content: normalized } };
}
