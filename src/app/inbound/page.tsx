import type { Metadata } from "next";
import { InboundForm } from "@/components/inbound-form";

export const metadata: Metadata = { title: "Knox Labs — Request a Security Brief" };

export default function InboundPage() {
  return <InboundForm />;
}
