import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Oops! — card board game",
    short_name: "Oops!",
    description:
      "Draw a card, move a pawn, get all three home. Play with 2–6 friends.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#171226",
    theme_color: "#171226",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
