import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Disintegrate",
  description: "Safari Distraction Control — disintegration replica",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#2C2C2B",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* Rasmus Andersson's Inter + Inter Display (rsms.me) for the blog */}
        <link rel="stylesheet" href="https://rsms.me/inter/inter.css" />
        <link rel="stylesheet" href="https://rsms.me/inter/inter-display.css" />
      </head>
      <body>{children}</body>
    </html>
  );
}
