import Exa from "exa-js";
import { normalizeUrl } from "../domain/normalize";
import { resolveProviderEnv } from "../security/runtime-env";

export type PrefillResult =
  | { ok: true; tagline: string; description: string; sourceUrl: string }
  | { ok: false; error: string; skipped?: boolean };

/** Optional Exa page read. Manual onboarding still works when the key is unset. */
export async function prefillFromUrl(url: string, env: Record<string, string | undefined> = process.env): Promise<PrefillResult> {
  env = env === process.env && !process.env.VITEST ? resolveProviderEnv(env) : env;
  const sourceUrl = normalizeUrl(url);
  if (!sourceUrl) return { ok: false, error: "Enter a valid http(s) website URL." };
  const apiKey = env.EXA_API_KEY?.trim();
  if (!apiKey) return { ok: false, skipped: true, error: "EXA_API_KEY is not set. Fill the form manually." };

  try {
    const client = new Exa(apiKey, { timeout: 20_000 });
    const result = (await client.getContents([sourceUrl], { text: { maxCharacters: 1200 } })) as {
      results?: { url?: string; title?: string; text?: string }[];
    };
    const page = result.results?.[0];
    const text = (page?.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) return { ok: false, error: "No public page text was returned. Fill the form manually." };
    const sentence = text.split(/(?<=[.!?])\s/)[0] ?? text;
    return {
      ok: true,
      sourceUrl: page?.url || sourceUrl,
      tagline: (page?.title || sentence).slice(0, 160),
      description: text.slice(0, 400),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "prefill failed";
    return { ok: false, error: message.replaceAll(apiKey, "[redacted]") };
  }
}
