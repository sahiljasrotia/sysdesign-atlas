import { SITE_URL } from "@/data/site";
import type { Topic } from "@/lib/types";

const NAME = "SysDesign Atlas";
const AUTHOR_ID = `${SITE_URL}/#author`;
const ORG_ID = `${SITE_URL}/#organization`;

export const AUTHOR = { name: "Sahil Jasrotia", url: "https://sahiljasrotia.vercel.app/" };

const person = { "@type": "Person", "@id": AUTHOR_ID, ...AUTHOR };
const website = { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: NAME, url: SITE_URL };
const organization = { "@type": "Organization", "@id": ORG_ID, name: NAME, url: SITE_URL };

/** Who and what the site is, for the home page. */
export function siteSchema(description: string) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { ...website, description, inLanguage: "en", publisher: { "@id": ORG_ID }, author: { "@id": AUTHOR_ID } },
      { ...organization, logo: `${SITE_URL}/icon.svg`, founder: { "@id": AUTHOR_ID } },
      { ...person, sameAs: ["https://www.linkedin.com/in/jasrotiasahil/"] },
    ],
  };
}

export function lessonSchema(track: { id: string; title: string; short: string }, topic: Topic) {
  const url = `${SITE_URL}/${track.id}/${topic.slug}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "LearningResource",
        name: topic.title,
        description: topic.summary,
        url,
        inLanguage: "en",
        learningResourceType: "Lesson",
        educationalLevel: topic.level,
        timeRequired: `PT${topic.minutes}M`,
        about: track.title,
        keywords: topic.tags,
        isAccessibleForFree: true,
        isPartOf: website,
        provider: organization,
        author: person,
      },
      breadcrumbs([track.short, `/${track.id}`], [topic.title, `/${track.id}/${topic.slug}`]),
    ],
  };
}

export function breadcrumbs(...trail: [name: string, path: string][]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [["Home", ""], ...trail].map(([name, path], i) => ({
      "@type": "ListItem",
      position: i + 1,
      name,
      item: `${SITE_URL}${path}`,
    })),
  };
}
