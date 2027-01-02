import { BRAIN_FILES, type BrainFileName } from "../brain/files";
import { parseBrainFile } from "../brain/schemas";
import { normalizeDomain, normalizeUrl } from "../domain/normalize";

export type ProofClaimInput = { claim: string; url: string };

export type BrainGeneratorInput = {
  productName: string;
  productUrl: string;
  tagline: string;
  icpSegments: string[];
  alternatives: string[];
  proofs: ProofClaimInput[];
  doNotPitch: string[];
  suppressionDomains: string[];
  buyingSignals?: string[];
  personas?: string[];
};

export type GeneratedBrain = Record<BrainFileName, string>;

function yamlList(values: string[]): string {
  return values.length ? `[${values.map((v) => JSON.stringify(v)).join(", ")}]` : "[]";
}

function slugId(value: string, fallback: string): string {
  const id = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return id || fallback;
}

function lines(values: string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter(Boolean))];
}

function proofUrl(value: string): string | null {
  const url = normalizeUrl(value);
  return url && url.startsWith("https://") ? url : null;
}

/** Deterministic six-file brain. Missing proof URLs become explicit TODO slots. */
export function generateBrainFiles(input: BrainGeneratorInput): GeneratedBrain {
  const product = input.productName.trim();
  const tagline = input.tagline.trim() || `${product} for B2B teams.`;
  const site = proofUrl(input.productUrl) ?? input.productUrl.trim();
  const segments = lines(input.icpSegments);
  const alternatives = lines(input.alternatives);
  const buyingSignals = lines(input.buyingSignals ?? []);
  const personaLabels = lines(input.personas ?? []);
  const banned = lines(input.doNotPitch);
  const suppressed = lines(input.suppressionDomains)
    .map((d) => normalizeDomain(d))
    .filter((d): d is string => !!d);
  const verified = input.proofs
    .map((p, i) => ({ id: `proof_${i + 1}`, claim: p.claim.trim(), url: proofUrl(p.url) }))
    .filter((p) => p.claim && p.url);

  const segmentYaml =
    segments.length > 0
      ? segments
          .map((label, i) => {
            const id = slugId(label, `segment_${i + 1}`);
            const match = slugId(label, id).replace(/_/g, "-");
            return `  - id: ${id}\n    label: ${JSON.stringify(label)}\n    match: [${JSON.stringify(match)}, ${JSON.stringify(label.toLowerCase())}]\n    fit: 16\n    offer: ${JSON.stringify(product)}`;
          })
          .join("\n")
      : `  - id: core\n    label: ${JSON.stringify(`${product} buyers`)}\n    match: [b2b, saas]\n    fit: 16\n    offer: ${JSON.stringify(product)}`;

  const proofYaml = [
    ...verified.map((p) => `  - id: ${p.id}\n    status: verified\n    claim: ${JSON.stringify(p.claim)}\n    url: ${p.url}`),
    `  - id: case_studies\n    status: todo\n    claim: ${JSON.stringify("Named customer case studies: TODO (verify with founder before outbound)")}`,
    `  - id: client_outcomes\n    status: todo\n    claim: ${JSON.stringify("Quantified client outcomes: TODO (verify with founder before outbound)")}`,
  ].join("\n");

  const suppressionYaml =
    suppressed.length > 0
      ? suppressed.map((d) => `  - type: domain\n    value: ${d}\n    reason: competitor or customer`).join("\n")
      : "[]";

  const files: GeneratedBrain = {
    "icp.md": `---
min_score: 60
segments:
${segmentYaml}
disqualifiers:
  - id: suppressed_domain
    reason: Domain is on the suppression list
    kind: suppressed_domain
  - id: no_shipped_product
    reason: No shipped product to evaluate
    segments: [idea-stage, pre-product]
    keywords: [no product yet, idea stage]
---

# ${product} ICP

${tagline}

Target teams with a public reason to evaluate ${product} now.

## Competitive alternatives

${(alternatives.length ? alternatives : ["Doing nothing", "A general-purpose incumbent"]).map((a) => `- ${a}`).join("\n")}

## What ${product} offers today

${product} is live at ${site}. Pitch only capabilities that exist today.
`,
    "signals.md": `---
require_source_url: true
require_signal_date: true
signals:
${
  buyingSignals.length
    ? buyingSignals
        .map((label, i) => {
          const id = slugId(label, `signal_${i + 1}`);
          return `  - type: ${id}\n    rank: ${i + 1}\n    weight: ${Math.max(8, 18 - i * 2)}\n    criteria: ${JSON.stringify(label)}`;
        })
        .join("\n")
    : `  - type: launch_or_funding
    rank: 1
    weight: 18
    criteria: Dated product launch or funding announcement
    aliases: [launch, funding]
  - type: hiring
    rank: 2
    weight: 16
    criteria: Open role related to the buying problem
  - type: new_leader
    rank: 3
    weight: 14
    criteria: Announced new executive in the buying function
  - type: leadership_post
    rank: 4
    weight: 12
    criteria: Public post by a founder or functional lead
  - type: category_incident
    rank: 5
    weight: 8
    criteria: Publicly reported incident in the same category`
}
freshness:
  - { max_age_days: 14, timing: 25 }
  - { max_age_days: 30, timing: 15 }
  - { max_age_days: 60, timing: 7 }
stale_after_days: 60
strength:
  first_hand: 14
  reported: 10
  inferred: 4
  per_extra_signal: 2
  max_extra: 6
source:
  company_domain: 15
  other: 5
  groups:
    - { name: code_host, score: 13, hosts: [github.com, gitlab.com] }
    - { name: news, score: 11, hosts: [techcrunch.com, reuters.com, bloomberg.com] }
    - { name: social, score: 7, hosts: [x.com, twitter.com, linkedin.com] }
---

# Buying signals

No link, no signal. Every signal needs a public http(s) URL and a date.
`,
    "personas.md": `---
personas:
${
  personaLabels.length
    ? personaLabels
        .map((label) => {
          const id = slugId(label, "persona");
          const keywords = [...new Set(label.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1))];
          return `  - id: ${id}\n    title: ${JSON.stringify(label)}\n    keywords: ${yamlList(keywords.length ? keywords : [id])}\n    cares_about: [workflow fit, proof the product works today]`;
        })
        .join("\n")
    : `  - id: founder
    title: Founder / CEO
    keywords: [founder, ceo, co-founder, cofounder]
    cares_about: [time to value, buyer trust]
  - id: cto
    title: CTO / VP Engineering
    keywords: [cto, vp engineering, head of engineering]
    cares_about: [workflow fit, engineering time]
  - id: ops_product
    title: Head of Operations / Product
    keywords: [head of operations, head of product, product lead]
    cares_about: [setup time, fewer manual steps]`
}
---

# Buyer personas

Target the person closest to the buying signal. These are working hypotheses.
`,
    "proof.md": `---
proof:
${proofYaml}
coming_soon: ${yamlList(banned)}
---

# Proof

Use only \`verified\` items and cite their URL. Never use a \`todo\` item in outbound.

## Against the alternatives

${(alternatives.length ? alternatives : ["The status quo"]).map((a) => `- **${a}:** ${product} is the live alternative.`).join("\n")}
`,
    "voice.md": `---
max_sentences: 3
max_words: 54
tone: [plain English, direct, specific, zero hype]
banned_phrases:
  - hope you're well
  - hope you are well
  - supercharge
  - seamless
  - game-changer
  - synergy
never_pitch: ${yamlList(banned)}
examples:
  winning: []
  rejected: []
---

# Voice

Write like an operator talking to another operator.

1. Open with one dated, public fact about the prospect.
2. Connect that fact to ${product}.
3. Ask one short question.

Never present an unreleased feature as available.
`,
    "suppression.md": `---
entries:
${suppressionYaml === "[]" ? "  []" : suppressionYaml}
---

# Suppression

List every domain or email this workspace must not contact.
`,
  };

  if (suppressed.length === 0) {
    files["suppression.md"] = `---
entries: []
---

# Suppression

List every domain or email this workspace must not contact.
`;
  }

  for (const filename of BRAIN_FILES) {
    const parsed = parseBrainFile(filename, files[filename]);
    if (!parsed.ok) throw new Error(`${filename}: ${parsed.errors.join("; ")}`);
  }
  return files;
}
