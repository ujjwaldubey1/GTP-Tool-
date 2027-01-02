import type { Metadata } from "next";
import { OnboardingForm } from "@/components/onboarding-form";
import { requirePageSession } from "@/lib/auth/guard";
import { getStore } from "@/lib/db";
import { runAsActiveWorkspace } from "@/lib/workspace/context";
import { activeWorkspace } from "@/lib/workspace/service";

export const metadata: Metadata = { title: "Onboarding · GTM Agent" };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  getStore();
  await requirePageSession();
  const { new: createNew } = await searchParams;
  return runAsActiveWorkspace(() => {
    const workspace = activeWorkspace();
    return (
      <main className="min-h-screen px-4 py-10">
        <OnboardingForm
          mode={createNew === "1" ? "create" : "complete"}
          defaults={{
            name: workspace.name,
            slug: workspace.slug,
            productName: workspace.onboardingCompleted ? workspace.productName : "",
            productUrl: workspace.productUrl?.startsWith("https://") && workspace.productUrl !== "https://example.com" ? workspace.productUrl : "",
            tagline: workspace.onboardingCompleted ? (workspace.tagline ?? "") : "",
          }}
        />
      </main>
    );
  });
}
