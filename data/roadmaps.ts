import { Roadmap, RoadmapPhase } from "@/lib/types";

type RawPhase = { title: string; weeks: string; goal: string; items: (string | [string, string])[] };

function build(slug: string, phases: RawPhase[]): RoadmapPhase[] {
  return phases.map((p, pi) => ({
    title: p.title,
    weeks: p.weeks,
    goal: p.goal,
    items: p.items.map((it, ii) => {
      const [text, link] = typeof it === "string" ? [it, undefined] : it;
      return { id: `${slug}:${pi}:${ii}`, text, link };
    }),
  }));
}

const r = (
  slug: string,
  meta: Omit<Roadmap, "slug" | "phases">,
  phases: RawPhase[]
): Roadmap => ({ slug, ...meta, phases: build(slug, phases) });

export const roadmaps: Roadmap[] = [
  r(
    "12-week-interview-prep",
    {
      title: "12-Week Senior/Staff Interview Plan",
      icon: "🎯",
      audience: "9+ years experience targeting Senior, Staff or Principal roles",
      summary: "A focused plan balancing HLD, LLD, AI design and behavioral prep, ~8–10 hours/week.",
      outcomes: [
        "Drive any 45-minute HLD round with a clear structure",
        "Solve LLD/machine-coding problems with clean, thread-safe code",
        "Handle an AI/LLM system design round confidently",
        "Tell 8–10 crisp leadership stories with measurable impact",
      ],
    },
    [
      {
        title: "Foundations refresh",
        weeks: "Weeks 1–2",
        goal: "Rebuild the vocabulary and the interview framework.",
        items: [
          ["Learn the interview framework", "/fundamentals/interview-framework"],
          ["Practice estimation drills daily (10 min)", "/fundamentals/back-of-envelope"],
          ["Caching strategies", "/fundamentals/caching"],
          ["Databases & storage engines", "/fundamentals/databases-storage"],
          ["Sharding & replication", "/fundamentals/sharding-replication"],
          ["Queues & streams", "/fundamentals/messaging-streaming"],
          "Read: Designing Data-Intensive Applications ch. 5–9",
        ],
      },
      {
        title: "Core HLD case studies",
        weeks: "Weeks 3–5",
        goal: "Two case studies per week, timed, out loud.",
        items: [
          ["URL shortener", "/hld/url-shortener"],
          ["Rate limiter", "/fundamentals/rate-limiting"],
          ["News feed", "/hld/news-feed"],
          ["Chat system", "/hld/chat-system"],
          ["Notification system", "/hld/notification-system"],
          ["Typeahead", "/hld/typeahead"],
          "Do 2 mock interviews with peers; record and review",
        ],
      },
      {
        title: "LLD & machine coding",
        weeks: "Weeks 6–7",
        goal: "Write runnable code in 60–90 minutes.",
        items: [
          ["SOLID principles", "/lld/solid"],
          ["Design patterns", "/lld/design-patterns"],
          ["Concurrency toolkit", "/lld/concurrency"],
          ["Parking lot", "/lld/parking-lot"],
          ["LRU cache", "/lld/lru-cache"],
          ["Movie booking", "/lld/movie-booking"],
          ["Splitwise", "/lld/splitwise"],
        ],
      },
      {
        title: "Advanced & Staff-level HLD",
        weeks: "Weeks 8–9",
        goal: "Depth on correctness, multi-region and hard trade-offs.",
        items: [
          ["Consistency models", "/fundamentals/cap-consistency"],
          ["Distributed transactions", "/fundamentals/distributed-transactions"],
          ["Payment system", "/hld/payment-system"],
          ["Multi-region & DR", "/fundamentals/multi-region"],
          ["Collaborative editor", "/hld/collaborative-editor"],
          ["Consensus & clocks", "/fundamentals/consensus-coordination"],
          ["Deep dive: break Kafka in the playground", "/deep-dives/kafka"],
          ["Deep dive: Redis failure modes", "/deep-dives/redis"],
          ["Deep dive: Postgres transaction lab", "/deep-dives/postgres"],
          ["Pattern: dealing with contention", "/patterns/dealing-with-contention"],
          ["Pattern: scaling reads & writes", "/patterns/scaling-reads"],
          ["Pattern: real-time updates", "/patterns/realtime-updates"],
        ],
      },
      {
        title: "AI system design",
        weeks: "Weeks 10–11",
        goal: "Be ready for the AI round most companies now add.",
        items: [
          ["AI design framework", "/ai-system-design/ai-design-framework"],
          ["Enterprise RAG", "/ai-system-design/rag-system"],
          ["LLM serving", "/ai-system-design/llm-serving"],
          ["LLM gateway", "/ai-system-design/llm-gateway"],
          ["Agents platform", "/ai-system-design/ai-agents-platform"],
          ["Recommendation system", "/ai-system-design/recommendation-system"],
        ],
      },
      {
        title: "Behavioral & final mocks",
        weeks: "Week 12",
        goal: "Polish stories and run full loops.",
        items: [
          "Write 8–10 STAR stories: conflict, failure, influence without authority, ambiguous project, mentoring, big technical bet",
          "Quantify impact in every story (latency, cost, revenue, team velocity)",
          "Prepare 'design a system you built' deep dive with trade-offs you'd change",
          "Run 3 full mock loops (HLD + LLD + AI + behavioral)",
          "Prepare questions for the interviewer about team, scope and expectations at level",
        ],
      },
    ]
  ),
  r(
    "staff-engineer",
    {
      title: "Senior → Staff / Principal Engineer",
      icon: "🚀",
      audience: "Senior engineers who want to grow into Staff+ scope (on the job, not just interviews)",
      summary: "The skills that make an engineer the 'best engineer in the room': technical depth, strategy, influence and execution at org scale.",
      outcomes: [
        "Own technical direction for a multi-team area",
        "Write design docs and strategies that get adopted",
        "Multiply team output through mentoring and standards",
        "Be trusted with the hardest, most ambiguous problems",
      ],
    },
    [
      {
        title: "Technical depth",
        weeks: "Months 0–3",
        goal: "Be the go-to expert in at least one critical domain.",
        items: [
          "Read the source code of one core dependency you use daily (DB driver, framework, Kafka client)",
          "Own an on-call rotation and lead 2 postmortems",
          "Profile & optimize a production hot path; publish results",
          ["Master observability & SLOs", "/fundamentals/observability"],
          ["Deep dive on consistency & transactions", "/fundamentals/distributed-transactions"],
        ],
      },
      {
        title: "Architecture & writing",
        weeks: "Months 3–6",
        goal: "Lead designs across team boundaries.",
        items: [
          "Write 3 design docs with alternatives considered, rollout and rollback plans",
          "Run architecture reviews; create a lightweight RFC process",
          "Write a 1–2 year technical strategy / vision doc for your area",
          "Identify and pay down one org-wide piece of tech debt with a migration plan",
          ["Multi-region & DR thinking", "/fundamentals/multi-region"],
        ],
      },
      {
        title: "Influence & leadership",
        weeks: "Months 6–9",
        goal: "Lead without authority.",
        items: [
          "Mentor 2–3 engineers; sponsor one for a stretch project",
          "Build relationships with product, SRE, security and data leads",
          "Present a technical topic org-wide (tech talk or brown bag)",
          "Practice disagree-and-commit; document decisions (ADRs)",
          "Learn the business: read your company's P&L drivers and top-line metrics",
        ],
      },
      {
        title: "Org-scale impact",
        weeks: "Months 9–12",
        goal: "Deliver outcomes no single team could.",
        items: [
          "Lead a cross-team project end-to-end with measurable business impact",
          "Introduce a platform/paved road that other teams adopt",
          "Establish an engineering standard (testing, SLOs, API guidelines, AI usage)",
          "Build your 'brag doc' and promotion packet with evidence",
          ["Adopt AI tooling & agents across your team", "/ai-system-design/ai-agents-platform"],
        ],
      },
    ]
  ),
  r(
    "ai-engineer",
    {
      title: "Backend Engineer → AI Engineer",
      icon: "🤖",
      audience: "Experienced backend/full-stack engineers moving into LLM application & AI platform work",
      summary: "Go from calling an LLM API to designing production-grade RAG, agents and AI platforms with evals and cost control.",
      outcomes: [
        "Ship a production RAG or agent feature with evals",
        "Reason about LLM latency, cost and quality trade-offs",
        "Design AI platforms (gateway, eval harness, guardrails)",
        "Pass AI system design interviews",
      ],
    },
    [
      {
        title: "LLM foundations",
        weeks: "Weeks 1–3",
        goal: "Understand what's under the API.",
        items: [
          ["Transformers & attention", "/ai-fundamentals/transformers"],
          ["Embeddings & vector search", "/ai-fundamentals/embeddings-vectors"],
          ["Prompt & context engineering", "/ai-fundamentals/prompt-context-engineering"],
          ["Training & alignment", "/ai-fundamentals/training-alignment"],
          ["Classical ML fundamentals", "/ai-fundamentals/ml-fundamentals"],
          "Build: CLI chatbot with streaming + structured JSON output",
        ],
      },
      {
        title: "Build with LLMs",
        weeks: "Weeks 4–7",
        goal: "Ship real features with retrieval, tools and evals.",
        items: [
          ["Tool use & MCP", "/ai-fundamentals/mcp-tool-use"],
          ["Enterprise RAG design", "/ai-system-design/rag-system"],
          ["Agentic patterns", "/ai-fundamentals/agent-patterns"],
          "Build: RAG over your own docs with hybrid search + reranker + citations",
          "Build: an MCP server for an internal tool",
          ["Evals & guardrails", "/ai-system-design/llm-eval-guardrails"],
          "Build: an eval suite (golden set + LLM judge) running in CI",
        ],
      },
      {
        title: "Production & platform",
        weeks: "Weeks 8–11",
        goal: "Operate AI systems reliably and economically.",
        items: [
          ["LLM gateway", "/ai-system-design/llm-gateway"],
          ["Cost, latency & capacity", "/ai-fundamentals/ai-cost-latency"],
          ["Inference optimization", "/ai-fundamentals/inference-optimization"],
          ["LLM serving at scale", "/ai-system-design/llm-serving"],
          "Build: serve an open model with vLLM; benchmark TTFT/throughput vs quantization",
          ["Fine-tuning pipeline", "/ai-system-design/fine-tuning-pipeline"],
        ],
      },
      {
        title: "Advanced systems",
        weeks: "Weeks 12+",
        goal: "Lead AI architecture.",
        items: [
          ["Agents platform design", "/ai-system-design/ai-agents-platform"],
          ["Recommendation systems", "/ai-system-design/recommendation-system"],
          ["ML platform & MLOps", "/ai-system-design/ml-platform"],
          ["Multimodal systems", "/ai-fundamentals/multimodal-genai"],
          "Write an internal 'AI architecture guidelines' doc for your org",
        ],
      },
    ]
  ),
  r(
    "forward-deployed-engineer",
    {
      title: "Backend Engineer → Forward Deployed Engineer",
      icon: "🤝",
      audience: "Backend and full-stack engineers who want to ship AI systems directly with customers",
      summary: "Learn the customer side of engineering, the AI skills you need for it, and the interview: scoping, enterprise integration, deployment, pilots and a full case study, ~8 hours/week for 8 weeks.",
      outcomes: [
        "Turn a vague customer request into a small plan with a clear success number",
        "Connect to enterprise systems without missing changes or leaking private data",
        "Take an AI assistant from demo to daily use, and prove its value",
        "Handle decomposition, AI design, coding and customer rounds with confidence",
      ],
    },
    [
      {
        title: "Understand the job",
        weeks: "Week 1",
        goal: "Know what an FDE does and how to scope a problem.",
        items: [
          ["The FDE role and interview", "/ai-system-design/fde-role-interview"],
          ["Breaking down a vague customer problem", "/ai-system-design/fde-problem-decomposition"],
          "Play all three customers in the discovery playground; aim for 8 points or more",
          "Read three current FDE job postings and mark the duties they share",
          "Write down six project stories: user, questions, scope, build, result, lesson",
        ],
      },
      {
        title: "AI skills you'll use at every customer",
        weeks: "Weeks 2–3",
        goal: "Be able to build and explain a RAG assistant and a simple agent.",
        items: [
          ["Prompt & context engineering", "/ai-fundamentals/prompt-context-engineering"],
          ["Embeddings & vector search", "/ai-fundamentals/embeddings-vectors"],
          ["Enterprise RAG", "/ai-system-design/rag-system"],
          ["Tool use & MCP", "/ai-fundamentals/mcp-tool-use"],
          ["Agentic patterns", "/ai-fundamentals/agent-patterns"],
          ["AI cost, latency & capacity", "/ai-fundamentals/ai-cost-latency"],
          "Build: a RAG assistant over 100 real, messy documents, with sources in every answer",
        ],
      },
      {
        title: "Connect and deploy",
        weeks: "Weeks 4–5",
        goal: "Work inside someone else's systems and rules.",
        items: [
          ["Connecting to messy enterprise systems", "/ai-system-design/fde-enterprise-integration"],
          ["Retries, timeouts & backpressure", "/fundamentals/retries-backpressure"],
          ["Deploying in the customer's environment", "/ai-system-design/fde-customer-environment"],
          ["LLM gateway", "/ai-system-design/llm-gateway"],
          "Build: an incremental sync with overlap, a reconcile job and a freshness alert",
          "Practise: install your assistant on a machine with no internet",
        ],
      },
      {
        title: "Pilot, prove, hand over",
        weeks: "Week 6",
        goal: "Get from a good demo to daily use.",
        items: [
          ["LLM evaluation, guardrails & safety", "/ai-system-design/llm-eval-guardrails"],
          ["From pilot to production", "/ai-system-design/fde-pilot-to-production"],
          "Build: a test set of 100 real questions that runs on every change",
          "Write a one-page result report in the customer's units: minutes, money, mistakes",
        ],
      },
      {
        title: "Case studies and mock interviews",
        weeks: "Weeks 7–8",
        goal: "Put it together out loud.",
        items: [
          ["Case study: a support assistant for a bank", "/ai-system-design/fde-case-bank-assistant"],
          ["Framework for AI design interviews", "/ai-system-design/ai-design-framework"],
          "Do 4 decomposition cases of 60 minutes with a friend who changes one fact halfway",
          "Practise coding: parse a messy CSV, page through an API, fix a bug in unfamiliar code",
          "Explain your RAG project in one minute to someone who doesn't write code",
          "Ask your recruiter for the exact rounds, and prepare questions about travel and handover",
        ],
      },
    ]
  ),
  r(
    "distributed-systems-mastery",
    {
      title: "Distributed Systems Mastery",
      icon: "🌐",
      audience: "Engineers who want deep, first-principles distributed systems knowledge",
      summary: "From the papers and internals up — the knowledge that lets you design systems others build on.",
      outcomes: [
        "Explain the guarantees of any database you use",
        "Design for partial failure by default",
        "Read and apply classic distributed systems papers",
      ],
    },
    [
      {
        title: "Theory",
        weeks: "Month 1",
        goal: "Models of failure, time and consistency.",
        items: [
          ["CAP, PACELC & consistency", "/fundamentals/cap-consistency"],
          ["Consensus & clocks", "/fundamentals/consensus-coordination"],
          "Paper: Time, Clocks, and the Ordering of Events (Lamport)",
          "Paper: In Search of an Understandable Consensus Algorithm (Raft)",
          "Implement Raft leader election + log replication (e.g., MIT 6.5840 labs)",
        ],
      },
      {
        title: "Storage & data",
        weeks: "Month 2",
        goal: "How databases really work.",
        items: [
          ["Storage engines", "/fundamentals/databases-storage"],
          ["Sharding & replication", "/fundamentals/sharding-replication"],
          "Paper: Dynamo — Amazon's highly available key-value store",
          "Paper: Bigtable and Spanner",
          "Build: a tiny LSM-tree key-value store with WAL and compaction",
        ],
      },
      {
        title: "Systems in production",
        weeks: "Month 3",
        goal: "Reliability and operability at scale.",
        items: [
          ["Load balancing & resilience", "/fundamentals/load-balancing-networking"],
          ["Messaging & streams", "/fundamentals/messaging-streaming"],
          ["Observability", "/fundamentals/observability"],
          "Paper: Kafka: a Distributed Messaging System for Log Processing",
          "Read: Google SRE book chapters on SLOs, overload and cascading failures",
          "Run a chaos experiment in staging and write up the findings",
        ],
      },
    ]
  ),
];

export function getRoadmap(slug: string) {
  return roadmaps.find((x) => x.slug === slug);
}
