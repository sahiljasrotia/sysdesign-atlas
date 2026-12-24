import type { MetadataRoute } from "next";
import { SITE_URL } from "@/data/site";
import { tracks } from "@/data/tracks";
import { roadmaps } from "@/data/roadmaps";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["", "/roadmaps", "/practice", "/glossary", "/videos"];
  return [
    ...pages.map((p) => ({ url: `${SITE_URL}${p}`, changeFrequency: "weekly" as const, priority: p ? 0.7 : 1 })),
    ...tracks.map((t) => ({ url: `${SITE_URL}/${t.id}`, changeFrequency: "weekly" as const, priority: 0.8 })),
    ...tracks.flatMap((t) => t.topics.map((x) => ({ url: `${SITE_URL}/${t.id}/${x.slug}`, changeFrequency: "monthly" as const, priority: 0.6 }))),
    ...roadmaps.map((r) => ({ url: `${SITE_URL}/roadmaps/${r.slug}`, changeFrequency: "monthly" as const, priority: 0.6 })),
  ];
}
