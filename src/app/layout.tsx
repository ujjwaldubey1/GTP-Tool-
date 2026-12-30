import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GTM Agent",
  description: "Multi-workspace GTM state, rules and drafts",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="dark h-full scroll-pt-16 antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
