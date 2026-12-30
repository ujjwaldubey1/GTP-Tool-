export const BRAIN_FILES = ["icp.md", "signals.md", "personas.md", "proof.md", "voice.md", "suppression.md"] as const;
export type BrainFileName = (typeof BRAIN_FILES)[number];

export function isBrainFile(name: unknown): name is BrainFileName {
  return typeof name === "string" && (BRAIN_FILES as readonly string[]).includes(name);
}
