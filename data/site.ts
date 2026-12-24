/** Public address of the site, used for the sitemap, robots.txt and link previews. */
export const SITE_URL = "https://systemdesignmadeeasy.vercel.app";

/** The site-wide link preview card (app/opengraph-image.tsx). Pages that set their own
 *  openGraph/twitter fields must list it again, or Next drops the inherited image. */
export const OG_IMAGES = [{ url: "/opengraph-image", width: 1200, height: 630, alt: "SysDesign Atlas: interactive system design for senior engineers" }];
