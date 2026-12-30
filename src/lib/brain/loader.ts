import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getStore, type Context, type Repository } from "../db";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId, isWorkspaceSlug } from "../workspace/context";
import { BRAIN_FILES, isBrainFile, type BrainFileName } from "./files";
import { parseBrainFile, type BrainData, type BrainFile } from "./schemas";

export type BrainOptions = { dir?: string; workspaceId?: string; repo?: Repository; actor?: string; runId?: number | null };
export type BrainRef = string | Pick<BrainOptions, "dir" | "workspaceId">;

export type Brain = {
  icp: BrainData<"icp.md">;
  signals: BrainData<"signals.md">;
  personas: BrainData<"personas.md">;
  proof: BrainData<"proof.md">;
  voice: BrainData<"voice.md">;
  suppression: BrainData<"suppression.md">;
  files: Record<BrainFileName, BrainFile<BrainFileName>>;
  version: string;
};

export class BrainError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join("; "));
    this.name = "BrainError";
  }
}

export function brainRoot(dir?: string): string {
  const custom = dir ?? process.env.GTM_BRAIN_DIR?.trim();
  return custom ? path.resolve(/*turbopackIgnore: true*/ custom) : path.join(process.cwd(), "gtm-brain");
}

/** Default workspace stays in `gtm-brain/`. Other slugs live in `gtm-brain/workspaces/<slug>/`. */
export function workspaceBrainDir(workspaceId: string, root?: string): string {
  if (!isWorkspaceSlug(workspaceId)) throw new BrainError(["invalid workspace slug"]);
  const base = brainRoot(root);
  if (workspaceId === DEFAULT_WORKSPACE_ID) return base;
  const parent = path.join(base, "workspaces");
  const target = path.join(parent, workspaceId);
  if (path.dirname(target) !== parent) throw new BrainError(["invalid workspace brain path"]);
  return target;
}

export function brainDir(dir?: string, workspaceId?: string): string {
  if (dir) return path.resolve(/*turbopackIgnore: true*/ dir);
  return workspaceBrainDir(workspaceId ?? getActiveWorkspaceId());
}

function resolveBrainRef(ref?: BrainRef): { dir?: string; workspaceId?: string } {
  if (typeof ref === "string") return { workspaceId: ref };
  return ref ?? {};
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content.replace(/\r\n/g, "\n")).digest("hex");
}

function filePath(dir: string, filename: BrainFileName): string {
  const target = path.join(dir, filename);
  if (path.dirname(target) !== dir) throw new BrainError(["invalid brain file path"]);
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new BrainError([`${filename} is a symbolic link`]);
  return target;
}

function readRaw(dir: string, filename: BrainFileName): string {
  return fs.readFileSync(filePath(dir, filename), "utf8").replace(/\r\n/g, "\n");
}

function readFile<F extends BrainFileName>(dir: string, filename: F): BrainFile<F> {
  let content: string;
  try {
    content = readRaw(dir, filename);
  } catch (error) {
    throw new BrainError([`${filename}: ${error instanceof BrainError ? error.message : "could not be read"}`]);
  }
  const result = parseBrainFile(filename, content);
  if (!result.ok) throw new BrainError(result.errors.map((e) => `${filename}: ${e}`));
  return result.file;
}

export function loadBrain(options: BrainRef = {}): Brain {
  const ref = resolveBrainRef(options);
  const dir = brainDir(ref.dir, ref.workspaceId);
  const files = {} as Brain["files"];
  const errors: string[] = [];
  for (const filename of BRAIN_FILES) {
    try {
      files[filename] = readFile(dir, filename);
    } catch (error) {
      if (!(error instanceof BrainError)) throw error;
      errors.push(...error.errors);
    }
  }
  if (errors.length) throw new BrainError(errors);
  const data = <F extends BrainFileName>(f: F) => files[f].data as BrainData<F>;
  return {
    icp: data("icp.md"),
    signals: data("signals.md"),
    personas: data("personas.md"),
    proof: data("proof.md"),
    voice: data("voice.md"),
    suppression: data("suppression.md"),
    files,
    version: hashContent(BRAIN_FILES.map((f) => files[f].content).join("\0")).slice(0, 12),
  };
}

export type BrainFileView = { filename: BrainFileName; content: string; hash: string; errors: string[] };

/** Reads every file for the editor, including invalid ones. */
export function inspectBrain(options: BrainRef = {}): BrainFileView[] {
  const ref = resolveBrainRef(options);
  const dir = brainDir(ref.dir, ref.workspaceId);
  return BRAIN_FILES.map((filename) => {
    try {
      const content = readRaw(dir, filename);
      const result = parseBrainFile(filename, content);
      return { filename, content, hash: hashContent(content), errors: result.ok ? [] : result.errors };
    } catch {
      return { filename, content: "", hash: "", errors: [`${filename} could not be read`] };
    }
  });
}

function context(options: BrainOptions): { repo: Repository; ctx: Context } {
  return {
    repo: options.repo ?? getStore().repo,
    ctx: { actor: options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator"), runId: options.runId ?? null },
  };
}

export type SaveResult = { ok: true; filename: BrainFileName; hash: string; changed: boolean } | { ok: false; errors: string[] };

export function saveBrainFile(filename: string, content: string, options: BrainOptions & { expectedHash?: string } = {}): SaveResult {
  const { repo, ctx } = context(options);
  const reject = (errors: string[]): SaveResult => {
    repo.recordRejection("brain", "brain_update_rejected", errors.join("; ").slice(0, 500), ctx, { filename: String(filename).slice(0, 100) });
    return { ok: false, errors };
  };

  if (!isBrainFile(filename)) return reject([`"${String(filename).slice(0, 100)}" is not a gtm-brain file`]);
  const result = parseBrainFile(filename, content);
  if (!result.ok) return reject(result.errors);

  const dir = brainDir(options.dir, options.workspaceId);
  let target: string;
  let previous: string;
  try {
    target = filePath(dir, filename);
    previous = readRaw(dir, filename);
  } catch (error) {
    return reject([error instanceof BrainError ? error.message : `${filename} could not be read`]);
  }
  const before = hashContent(previous);
  if (options.expectedHash !== undefined && options.expectedHash !== before) {
    return reject([`${filename} changed on disk. Reload it before saving.`]);
  }
  const next = result.file.content;
  const after = hashContent(next);
  if (after === before) return { ok: true, filename, hash: after, changed: false };

  const temp = path.join(dir, `.${filename}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, next, { encoding: "utf8", flag: "wx" });
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    repo.logFailure(ctx, "brain", "brain_updated", error);
    return { ok: false, errors: [`could not write ${filename}`] };
  }
  try {
    repo.recordDecision(
      { entityType: "brain", action: "brain_updated", outcome: "updated", reason: `updated gtm-brain/${filename}`, details: { filename, before: before.slice(0, 12), after: after.slice(0, 12) } },
      ctx,
    );
  } catch (error) {
    fs.writeFileSync(target, previous, "utf8");
    throw error;
  }
  return { ok: true, filename, hash: after, changed: true };
}

export const BRAIN_SUPPRESSION_AUTHOR = "gtm-brain/suppression.md";

/** Copies suppression.md entries into the database. Never removes or edits existing entries. */
export function syncSuppressionFromBrain(options: BrainOptions = {}): { added: string[]; existing: number } {
  const { repo, ctx } = context(options);
  let entries: BrainData<"suppression.md">["entries"];
  try {
    entries = readFile(brainDir(options.dir, options.workspaceId), "suppression.md").data.entries;
  } catch (error) {
    repo.logFailure(ctx, "brain", "suppression.sync", error);
    throw error;
  }
  return repo.syncSuppression(entries.map((e) => ({ ...e, addedBy: BRAIN_SUPPRESSION_AUTHOR })), ctx);
}
