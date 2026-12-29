import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Knox Labs GTM",
  description: "Local GTM state and logs",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="dark h-full scroll-pt-16 antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
