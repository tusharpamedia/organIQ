import type { Metadata } from "next";
import { Providers } from "../components/Providers";
import "./globals.css";
import "./report.css";
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "OrganIQ | Search intelligence",
  description:
    "Organic performance, market demand and evidence-led growth opportunities.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
