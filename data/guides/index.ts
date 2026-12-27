import { Guide } from "@/lib/types";
import { fundamentalsGuides } from "./fundamentals";
import { hldGuides } from "./hld";
import { deepDiveGuides } from "./deepdives";
import { patternGuides } from "./patterns";
import { lldGuides } from "./lld";
import { aiGuides } from "./ai";
import { caseStudyGuides } from "./casestudies";
import { storageGuides } from "./storage";
import { hldMoreGuides } from "./hld2";
import { fundamentalsMoreGuides } from "./fundamentals2";
import { fdeGuides } from "./fde";

/** Long-form guides keyed by "trackId/slug". */
export const guides: Record<string, Guide> = {
  ...fundamentalsGuides,
  ...hldGuides,
  ...deepDiveGuides,
  ...patternGuides,
  ...lldGuides,
  ...aiGuides,
  ...caseStudyGuides,
  ...storageGuides,
  ...hldMoreGuides,
  ...fundamentalsMoreGuides,
  ...fdeGuides,
};
