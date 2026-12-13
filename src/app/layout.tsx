import type { Metadata } from "next";
import "@fontsource/jersey-10/latin-400.css";
import "@fontsource-variable/dm-sans/index.css";
import "./globals.css";
import "./village.css";

export const metadata: Metadata = {
  title: "PredictTV · Watch the future unfold",
  description: "Explore a forecasting village with fictional paper credits.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
