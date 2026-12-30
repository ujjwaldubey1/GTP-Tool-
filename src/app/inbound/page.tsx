import type { Metadata } from "next";
import { InboundForm } from "@/components/inbound-form";
import { getStore } from "@/lib/db";
import { applyActiveWorkspaceFromCookie } from "@/lib/workspace/context";
import { activeWorkspace } from "@/lib/workspace/service";

export async function generateMetadata(): Promise<Metadata> {
  getStore();
  await applyActiveWorkspaceFromCookie();
  const workspace = activeWorkspace();
  return { title: `${workspace.productName} — Request a brief` };
}

export default async function InboundPage() {
  getStore();
  await applyActiveWorkspaceFromCookie();
  const workspace = activeWorkspace();
  return <InboundForm productName={workspace.productName} tagline={workspace.tagline} />;
}
