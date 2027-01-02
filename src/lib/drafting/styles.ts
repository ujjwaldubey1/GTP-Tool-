import { z } from "zod";
import { CTA_STYLES, DRAFT_LIMITS, STYLE_PRESETS, type CtaStyle, type StylePreset } from "../domain/constants";

export type StylePresetDef = {
  id: StylePreset;
  label: string;
  prompt: string;
  maxWords: number;
  maxSentences: number;
};

export const STYLE_PRESET_DEFS: Record<StylePreset, StylePresetDef> = {
  direct_founder: {
    id: "direct_founder",
    label: "Direct founder",
    prompt: "Peer-to-peer, plain text, concise. One direct low-pressure question. No hype.",
    maxWords: 54,
    maxSentences: 3,
  },
  technical_peer: {
    id: "technical_peer",
    label: "Technical peer",
    prompt: "Architecture-first. Cite a concrete repo, stack or launch detail. Offer a concrete technical artifact such as a sample, benchmark or short Loom.",
    maxWords: 54,
    maxSentences: 3,
  },
  consultative_exec: {
    id: "consultative_exec",
    label: "Consultative exec",
    prompt: "Outcome and risk framed for a VP or C-suite reader. One crisp verified proof point. Respectful low-friction ask.",
    maxWords: 54,
    maxSentences: 3,
  },
  short_punchy: {
    id: "short_punchy",
    label: "Short punchy",
    prompt: "Ultra-tight mobile-first copy. At most 40 words and 2 to 3 sentences. Zero filler.",
    maxWords: 40,
    maxSentences: 3,
  },
};

export const CTA_TEMPLATES: Record<CtaStyle, string> = {
  question_only: "Would a short walkthrough be useful?",
  sample_offer: "Want a sample?",
  soft_interest: "Worth a quick look?",
};

export type WorkspaceVoiceSettings = {
  workspaceId: string;
  activePreset: StylePreset;
  ctaStyle: CtaStyle;
  lowercaseSubject: boolean;
  noExclamationMarks: boolean;
  maxWords: number;
  maxSentences: number;
  customDirectives: string[];
  extraBannedPhrases: string[];
  updatedAt: string | null;
};

export const DEFAULT_VOICE_SETTINGS: Omit<WorkspaceVoiceSettings, "workspaceId" | "updatedAt"> = {
  activePreset: "direct_founder",
  ctaStyle: "question_only",
  lowercaseSubject: true,
  noExclamationMarks: true,
  maxWords: DRAFT_LIMITS.defaultMaxWords,
  maxSentences: DRAFT_LIMITS.defaultMaxSentences,
  customDirectives: [],
  extraBannedPhrases: [],
};

const shortRule = z.string().trim().min(1).max(200);

export const workspaceVoiceSettingsSchema = z.strictObject({
  activePreset: z.enum(STYLE_PRESETS).optional(),
  ctaStyle: z.enum(CTA_STYLES).optional(),
  lowercaseSubject: z.boolean().optional(),
  noExclamationMarks: z.boolean().optional(),
  maxWords: z.number().int().min(1).max(DRAFT_LIMITS.maxWords).optional(),
  maxSentences: z.number().int().min(1).max(DRAFT_LIMITS.maxSentences).optional(),
  customDirectives: z.array(shortRule).max(12).optional(),
  extraBannedPhrases: z.array(shortRule).max(20).optional(),
});

export type WorkspaceVoiceSettingsInput = z.input<typeof workspaceVoiceSettingsSchema>;

export function defaultVoiceSettings(workspaceId: string): WorkspaceVoiceSettings {
  return { workspaceId, ...DEFAULT_VOICE_SETTINGS, updatedAt: null };
}

export function presetLimits(preset: StylePreset): { maxWords: number; maxSentences: number } {
  const def = STYLE_PRESET_DEFS[preset];
  return { maxWords: def.maxWords, maxSentences: def.maxSentences };
}
