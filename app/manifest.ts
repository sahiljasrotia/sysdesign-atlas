import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "SysDesign Atlas",
    short_name: "SysDesign",
    description: "Interactive system design lessons, playgrounds and roadmaps for senior engineers.",
    start_url: "/",
    display: "standalone",
    background_color: "#f5f7fb",
    theme_color: "#5046e5",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
