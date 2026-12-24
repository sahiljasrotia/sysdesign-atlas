/** Public address of the site, used for the sitemap, robots.txt and link previews. */
export const SITE_URL = "https://systemdesignmadeeasy.vercel.app";

/** The site-wide link preview card (app/opengraph-image.tsx). Pages that set their own
 *  openGraph/twitter fields must list it again, or Next drops the inherited image. */
export const OG_IMAGES = [{ url: "/opengraph-image", width: 1200, height: 630, alt: "SysDesign Atlas: interactive system design for senior engineers" }];

export const SITE_DESC =
  "Interactive lessons, technology playgrounds and roadmaps for 9+ year engineers: distributed systems, HLD, LLD, AI/LLM system design.";

/** Title, description, canonical address and link preview for a page. */
export function pageMeta(title: string, description: string, path: string) {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { images: OG_IMAGES, siteName: "SysDesign Atlas", title, description, url: path },
    twitter: { card: "summary_large_image" as const, images: OG_IMAGES.map((i) => i.url), title, description },
  };
}
