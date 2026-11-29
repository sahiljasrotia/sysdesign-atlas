export type Level = "Core" | "Advanced" | "Staff+";

export interface Section {
  h: string;
  items: string[];
}

export interface Topic {
  slug: string;
  title: string;
  level: Level;
  minutes: number;
  summary: string;
  tags: string[];
  sections: Section[];
  diagram?: string;
  code?: { lang: string; src: string };
  /** [option, choose when, cost] */
  tradeoffs?: [string, string, string][];
  questions: string[];
  /** What separates a senior answer from a staff/principal answer */
  staff?: string[];
}

/**
 * Interactive architecture diagram, written in a compact DSL.
 * nodes:  "id|Label|kind|col,row|note"
 * edges:  "a>b|label" (sync), "a~>b|label" (async), "a<>b|label" (two-way)
 * flows:  { name, path: "a>b>c" } animated request paths
 * focus:  per lesson section index, space-separated node ids to highlight
 * groups: "Label|col,row,w,h" background zones
 */
export interface VizSpec {
  nodes: string[];
  edges: string[];
  flows?: { name: string; path: string }[];
  focus?: (string | null)[];
  groups?: string[];
  /** Section indexes where the lesson's simulator illustrates the step better than the diagram */
  simFor?: number[];
}

export interface Track {
  id: string;
  title: string;
  short: string;
  icon: string;
  blurb: string;
  topics: Topic[];
}

export interface RoadmapItem {
  id: string;
  text: string;
  link?: string;
}

export interface RoadmapPhase {
  title: string;
  weeks: string;
  goal: string;
  items: RoadmapItem[];
}

export interface Roadmap {
  slug: string;
  title: string;
  icon: string;
  audience: string;
  summary: string;
  phases: RoadmapPhase[];
  outcomes: string[];
}
