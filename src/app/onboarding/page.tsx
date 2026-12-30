import type { Metadata } from "next";
import { OnboardingForm } from "@/components/onboarding-form";

export const metadata: Metadata = { title: "Onboarding · GTM Agent" };

export default function OnboardingPage() {
  return (
    <main className="min-h-screen px-4 py-10">
      <OnboardingForm />
    </main>
  );
}
