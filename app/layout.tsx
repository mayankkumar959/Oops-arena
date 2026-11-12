import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./flat-theme.css";
import "./home.css";
import "./reference-game.css";
import "./voice.css";

export const metadata: Metadata = {
  title: {
    default: "Oops! — the card-powered board game",
    template: "%s · Oops!",
  },
  description:
    "Draw a card, move a pawn, and send your friends back to the start. A mobile-first online board game for 2–6 players.",
  applicationName: "Oops!",
  appleWebApp: {
    capable: true,
    title: "Oops!",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: "Oops! — the card-powered board game",
    description:
      "No dice. Just cards. Create a room, share the invite link, and race your friends home.",
    type: "website",
  },
  icons: {
    icon: "/icon.svg",
    apple: "/icon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#171226",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
