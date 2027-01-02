import type { Metadata } from "next";
import { InboundForm } from "@/components/inbound-form";
import { getStore } from "@/lib/db";
import { applyActiveWorkspaceFromCookie, isWorkspaceSlug, runWithWorkspace } from "@/lib/workspace/context";
import { activeWorkspace } from "@/lib/workspace/service";

export async function generateMetadata({ searchParams }: { searchParams: Promise<{ workspace?: string }> }): Promise<Metadata> {
  getStore();
  const { workspace } = await searchParams;
  await applyActiveWorkspaceFromCookie();
  const slug = workspace?.trim() ?? "";
  const row = isWorkspaceSlug(slug) ? getStore().repo.getWorkspace(slug) : null;
  const current = row ? runWithWorkspace(row.id, () => activeWorkspace()) : activeWorkspace();
  return { title: `${current.productName} — Request a brief` };
}

export default async function InboundPage({ searchParams }: { searchParams: Promise<{ workspace?: string }> }) {
  getStore();
  const { workspace } = await searchParams;
  await applyActiveWorkspaceFromCookie();
  const slug = workspace?.trim() ?? "";
  const row = isWorkspaceSlug(slug) ? getStore().repo.getWorkspace(slug) : null;
  const current = row ? runWithWorkspace(row.id, () => activeWorkspace()) : activeWorkspace();
  return <InboundForm productName={current.productName} tagline={current.tagline} />;
}
