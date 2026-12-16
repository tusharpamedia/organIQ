import type { Metadata } from "next";
import { Providers } from "../components/Providers";
import { Inter } from "next/font/google";
import "./globals.css";
import "./report.css";
import "./design.css";

const inter = Inter({ subsets: ["latin"], display: "swap" });
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  title: "OrganIQ | Search intelligence",
  description:
    "Organic performance, market demand and evidence-led growth opportunities.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={inter.className} data-organiq="web">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
