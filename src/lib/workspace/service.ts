import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { BRAIN_FILES } from "../brain/files";
import { brainRoot, loadBrain, syncSuppressionFromBrain, workspaceBrainDir } from "../brain/loader";
import { getStore, type Repository, type Workspace } from "../db";
import { nowUtc, normalizeUrl } from "../domain/normalize";
import { DEFAULT_WORKSPACE_ID, getActiveWorkspaceId, isWorkspaceSlug, runWithWorkspace, setActiveWorkspaceId } from "./context";
import { generateBrainFiles, type BrainGeneratorInput, type ProofClaimInput } from "./brain-generator";
import { ensureWorkspacePlan } from "../billing/plans";

export type CreateWorkspaceInput = {
  slug: string;
  name: string;
  productName: string;
  productUrl: string;
  tagline: string;
  icpSegments: string[] | string;
  alternatives: string[] | string;
  proofs?: ProofClaimInput[];
  doNotPitch?: string[] | string;
  suppressionDomains?: string[] | string;
  buyingSignals?: string[] | string;
  personas?: string[] | string;
  defaultOwner?: string | null;
};

export type WorkspaceOptions = { repo?: Repository; actor?: string; brainRoot?: string; switchActive?: boolean; workspaceId?: string };

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceError";
  }
}

function splitList(value: string[] | string | undefined): string[] {
  if (!value) return [];
  const parts = Array.isArray(value) ? value : value.split(/[\n,]+/);
  return [...new Set(parts.map((v) => v.trim()).filter(Boolean))];
}

function repoOf(options: WorkspaceOptions): Repository {
  return options.repo ?? getStore().repo;
}

export function listWorkspaces(options: WorkspaceOptions = {}): Workspace[] {
  return repoOf(options).listWorkspaces();
}

export function getWorkspace(id: string, options: WorkspaceOptions = {}): Workspace | null {
  return repoOf(options).getWorkspace(id);
}

function writeBrainDir(dir: string, files: Record<string, string>): void {
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(path.dirname(dir), `.${path.basename(dir)}.${randomUUID()}.tmp`);
  fs.mkdirSync(temp, { recursive: true });
  try {
    for (const filename of BRAIN_FILES) fs.writeFileSync(path.join(temp, filename), files[filename], "utf8");
    for (const filename of BRAIN_FILES) fs.renameSync(path.join(temp, filename), path.join(dir, filename));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export function createWorkspaceWithBrain(input: CreateWorkspaceInput, options: WorkspaceOptions = {}): Workspace {
  const repo = repoOf(options);
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const slug = String(input.slug ?? "").trim();
  if (!isWorkspaceSlug(slug) || slug.length > 64) throw new WorkspaceError("slug must match /^[a-z0-9-]+$/");
  if (slug === DEFAULT_WORKSPACE_ID) throw new WorkspaceError("slug default is reserved");
  if (repo.getWorkspace(slug)) throw new WorkspaceError(`workspace ${slug} already exists`);

  const name = String(input.name ?? "").trim();
  const productName = String(input.productName ?? "").trim();
  const productUrl = normalizeUrl(input.productUrl);
  const tagline = String(input.tagline ?? "").trim();
  if (!name) throw new WorkspaceError("workspace name is required");
  if (!productName) throw new WorkspaceError("product name is required");
  if (!productUrl || !productUrl.startsWith("https://")) throw new WorkspaceError("product URL must be https");
  if (!tagline) throw new WorkspaceError("tagline is required");

  const generatorInput: BrainGeneratorInput = {
    productName,
    productUrl,
    tagline,
    icpSegments: splitList(input.icpSegments),
    alternatives: splitList(input.alternatives),
    proofs: (input.proofs ?? []).filter((p) => p.claim?.trim() || p.url?.trim()),
    doNotPitch: splitList(input.doNotPitch),
    suppressionDomains: splitList(input.suppressionDomains),
    buyingSignals: splitList(input.buyingSignals),
    personas: splitList(input.personas),
  };
  for (const proof of generatorInput.proofs) {
    if (!proof.claim.trim() || !normalizeUrl(proof.url)?.startsWith("https://")) {
      throw new WorkspaceError("each proof claim needs an exact https URL");
    }
  }

  const files = generateBrainFiles(generatorInput);
  const root = brainRoot(options.brainRoot);
  const dir = workspaceBrainDir(slug, root);
  if (fs.existsSync(dir)) throw new WorkspaceError(`brain directory already exists for ${slug}`);

  const now = nowUtc();
  const row: Workspace = {
    id: slug,
    slug,
    name,
    productName,
    productUrl,
    tagline,
    doNotPitch: generatorInput.doNotPitch,
    defaultOwner: input.defaultOwner?.trim() || null,
    onboardingCompleted: generatorInput.proofs.some((p) => p.claim.trim() && normalizeUrl(p.url)?.startsWith("https://")),
    createdAt: now,
    updatedAt: now,
  };

  let created: Workspace;
  try {
    created = repo.createWorkspace(row, { actor });
  } catch (error) {
    throw new WorkspaceError(error instanceof Error ? error.message : "could not create workspace");
  }

  try {
    writeBrainDir(dir, files);
    loadBrain({ dir });
    runWithWorkspace(slug, () => {
      for (const filename of BRAIN_FILES) {
        repo.saveBrainDocument({ workspaceId: slug, filename, content: files[filename], diffSummary: "created with workspace" }, { actor });
      }
      syncSuppressionFromBrain({ repo, actor, dir, workspaceId: slug });
    });
  } catch (error) {
    fs.rmSync(dir, { recursive: true, force: true });
    repo.deleteWorkspace(slug);
    throw new WorkspaceError(error instanceof Error ? error.message : "could not write brain files");
  }

  ensureWorkspacePlan(slug, "free", { repo, actor });
  if (options.switchActive !== false) setActiveWorkspaceId(slug);
  return created;
}

export function completeProductOnboarding(input: CreateWorkspaceInput, options: WorkspaceOptions = {}): Workspace {
  const repo = repoOf(options);
  const actor = options.actor ?? (process.env.GTM_OPERATOR?.trim() || "operator");
  const workspaceId = options.workspaceId ?? getActiveWorkspaceId();
  const existing = repo.getWorkspace(workspaceId);
  if (!existing) throw new WorkspaceError(`workspace ${workspaceId} was not found`);

  const productName = String(input.productName ?? "").trim();
  const productUrl = normalizeUrl(input.productUrl);
  const tagline = String(input.tagline ?? "").trim();
  if (!productName) throw new WorkspaceError("product name is required");
  if (!productUrl || !productUrl.startsWith("https://")) throw new WorkspaceError("product URL must be https");
  if (!tagline) throw new WorkspaceError("tagline is required");

  const generatorInput: BrainGeneratorInput = {
    productName,
    productUrl,
    tagline,
    icpSegments: splitList(input.icpSegments),
    alternatives: splitList(input.alternatives),
    proofs: (input.proofs ?? []).filter((p) => p.claim?.trim() || p.url?.trim()),
    doNotPitch: splitList(input.doNotPitch),
    suppressionDomains: splitList(input.suppressionDomains),
    buyingSignals: splitList(input.buyingSignals),
    personas: splitList(input.personas),
  };
  for (const proof of generatorInput.proofs) {
    if (!proof.claim.trim() || !normalizeUrl(proof.url)?.startsWith("https://")) {
      throw new WorkspaceError("each proof claim needs an exact https URL");
    }
  }
  if (!generatorInput.proofs.length) throw new WorkspaceError("add at least one verified proof claim with an https URL");

  const files = generateBrainFiles(generatorInput);
  const dir = workspaceBrainDir(workspaceId, options.brainRoot);
  writeBrainDir(dir, files);
  loadBrain({ dir });
  runWithWorkspace(workspaceId, () => {
    for (const filename of BRAIN_FILES) {
      repo.saveBrainDocument({ workspaceId, filename, content: files[filename], diffSummary: "completed product onboarding" }, { actor });
    }
    syncSuppressionFromBrain({ repo, actor, dir, workspaceId });
  });

  return repo.updateWorkspace(
    workspaceId,
    {
      name: String(input.name ?? "").trim() || existing.name,
      productName,
      productUrl,
      tagline,
      doNotPitch: generatorInput.doNotPitch,
      onboardingCompleted: true,
    },
    { actor },
  );
}

export function markOnboardingIfConfigured(options: WorkspaceOptions = {}): void {
  const repo = repoOf(options);
  const workspaceId = getActiveWorkspaceId();
  const workspace = repo.getWorkspace(workspaceId);
  if (!workspace || workspace.onboardingCompleted) return;
  try {
    const brain = loadBrain({ repo, workspaceId });
    const verified = brain.proof.proof.some((item) => item.status === "verified" && "url" in item && !/\btodo\b/i.test(item.claim));
    if (verified && workspace.productUrl?.startsWith("https://") && workspace.productName.trim()) {
      repo.updateWorkspace(workspaceId, { onboardingCompleted: true }, { actor: options.actor ?? "operator" });
    }
  } catch {
    // Invalid brain files keep the workspace unconfigured.
  }
}

export function switchWorkspace(id: string, options: WorkspaceOptions = {}): Workspace {
  if (!isWorkspaceSlug(id)) throw new WorkspaceError("invalid workspace slug");
  const workspace = repoOf(options).getWorkspace(id);
  if (!workspace) throw new WorkspaceError(`workspace ${id} was not found`);
  setActiveWorkspaceId(id);
  return workspace;
}

export function activeWorkspace(options: WorkspaceOptions = {}): Workspace {
  const repo = repoOf(options);
  return repo.getWorkspace(getActiveWorkspaceId()) ?? repo.getWorkspace(DEFAULT_WORKSPACE_ID)!;
}
