import { Topic } from "@/lib/types";

export const aiSystemDesign: Topic[] = [
  {
    slug: "ai-design-framework",
    title: "Framework for AI/ML System Design Interviews",
    level: "Core",
    minutes: 10,
    summary: "How AI design rounds differ: problem framing, data, model choice (build vs API), evaluation, serving, feedback loops and cost.",
    tags: ["framework", "mlops", "llm"],
    sections: [
      {
        h: "Steps",
        items: [
          "**Frame** the business objective → ML/LLM task (classification, ranking, generation, retrieval) → online metric (CTR, resolution rate) and offline metric (NDCG, faithfulness).",
          "**Data**: sources, labeling, freshness, privacy/PII, train/serve skew.",
          "**Model choice**: heuristic baseline → classical ML → fine-tuned small model → frontier LLM via API. Justify by quality, latency, cost, control.",
          "**Evaluation**: golden sets, LLM-as-judge with calibration, human review, A/B tests, guardrail metrics.",
          "**Serving**: latency budget, batching, caching, fallbacks, GPU capacity planning.",
          "**Feedback loop & monitoring**: drift, hallucination rate, user thumbs, cost per request.",
        ],
      },
    ],
    questions: ["When would you choose a fine-tuned 8B model over a frontier API?"],
    staff: ["Talks about cost per successful outcome, model-provider risk, and an eval-driven release process across teams."],
  },
  {
    slug: "rag-system",
    title: "Enterprise RAG (Retrieval-Augmented Generation)",
    level: "Advanced",
    minutes: 22,
    summary: "Ingestion, chunking, embeddings, hybrid retrieval, re-ranking, permission-aware search, grounding and evaluation.",
    tags: ["rag", "vector-db", "llm", "search"],
    diagram: `INGEST: Sources (Drive, Confluence, Slack, DBs) ─► connectors ─► parse/OCR ─► chunk ─► embed ─►
        Vector index (+ BM25 index) with ACL metadata
QUERY:  User ─► query rewrite / decomposition ─► hybrid retrieve (vector + BM25, ACL filter)
        ─► cross-encoder rerank (top 50 → 8) ─► prompt assembly ─► LLM ─► citations + answer
        ─► guardrails ─► stream (SSE) ─► feedback & traces ─► eval pipeline`,
    sections: [
      {
        h: "Ingestion",
        items: [
          "Incremental sync via webhooks/CDC; idempotent upserts keyed by (docId, chunkId, version).",
          "Chunking: structure-aware (headings, tables), ~300–800 tokens with overlap; store parent doc for context expansion.",
          "Enrich chunks with title, path, timestamps, **ACL principals**; contextual chunk headers improve recall.",
          "Re-embed on model change → keep index versioned; blue/green index swap.",
        ],
      },
      {
        h: "Retrieval quality",
        items: [
          "**Hybrid search** (BM25 + dense) with reciprocal rank fusion beats either alone for enterprise text.",
          "**Re-ranking** with a cross-encoder is often the largest single quality gain.",
          "Query rewriting, HyDE, multi-query, and agentic retrieval for multi-hop questions.",
          "**Permission-aware**: pre-filter by user's groups at query time (never post-filter after LLM).",
          "Freshness boosts, dedupe near-identical chunks.",
        ],
      },
      {
        h: "Generation & eval",
        items: [
          "Instruct to answer only from context, cite sources, say 'I don't know'.",
          "Metrics: retrieval recall@k / MRR, **faithfulness/groundedness**, answer relevance, citation accuracy, latency, cost.",
          "Golden Q&A set + LLM-judge + human spot checks; run evals in CI on every prompt/model change.",
        ],
      },
    ],
    tradeoffs: [
      ["pgvector", "< ~50M vectors, already on Postgres, need transactions/filters", "ANN performance & scaling limits vs. dedicated stores"],
      ["Dedicated vector DB (Milvus, Pinecone, Weaviate, Qdrant)", "100M+ vectors, high QPS, hybrid features", "Another system to sync and secure"],
      ["Long-context LLM (no RAG)", "Small corpora, rapid prototyping", "Cost/latency per query, no ACL granularity, recall degrades"],
    ],
    questions: ["How do you stop the assistant leaking documents a user can't access?", "Answers are hallucinating — how do you debug which stage is failing?"],
    staff: ["Defines an eval harness as the contract between teams; plans re-indexing cost and embedding model migrations."],
  },
  {
    slug: "llm-serving",
    title: "LLM Inference & Serving at Scale",
    level: "Staff+",
    minutes: 22,
    summary: "GPU memory math, KV cache, continuous batching, paged attention, quantization, speculative decoding and autoscaling.",
    tags: ["inference", "gpu", "vllm", "latency"],
    sections: [
      {
        h: "Memory & throughput math",
        items: [
          "Weights: params × bytes (FP16 = 2 B): **70B ≈ 140 GB** → needs tensor parallel across GPUs; INT4 ≈ 35 GB.",
          "KV cache per token ≈ 2 × layers × kv_heads × head_dim × bytes. Long contexts × many concurrent sequences dominate memory.",
          "Prefill is compute-bound (parallel over prompt); decode is **memory-bandwidth-bound** (one token at a time).",
          "Key metrics: **TTFT**, inter-token latency (TPOT), throughput (tokens/s/GPU), cost per 1M tokens.",
        ],
      },
      {
        h: "Techniques",
        items: [
          "**Continuous batching** (vLLM, TGI, TensorRT-LLM, SGLang) — add/remove sequences per step.",
          "**PagedAttention** — KV cache in blocks to avoid fragmentation; **prefix caching** for shared system prompts.",
          "**Quantization** (FP8, INT8, AWQ/GPTQ INT4) — cuts memory and boosts throughput with small quality loss.",
          "**Speculative decoding** — small draft model proposes, large model verifies.",
          "**Disaggregated prefill/decode** — separate GPU pools tuned for each phase.",
          "Parallelism: tensor (within node), pipeline (across nodes), expert parallel for MoE.",
        ],
      },
      {
        h: "Platform",
        items: [
          "Router aware of KV cache locality (route same session/prefix to same replica).",
          "Autoscale on queue depth / KV utilization, not CPU; keep warm pools — model load takes minutes.",
          "Priority classes: interactive vs batch; batch jobs fill idle GPU capacity.",
          "Multi-LoRA serving: one base model, many adapters hot-swapped per request.",
        ],
      },
    ],
    questions: ["Serve a 70B model at 1K RPS with p95 TTFT < 500 ms — estimate GPUs.", "Why is decode memory-bandwidth bound?"],
    staff: ["Builds a cost model ($/1M tokens by model and hardware) and drives build-vs-buy with provider APIs."],
  },
  {
    slug: "llm-gateway",
    title: "LLM Gateway / AI Platform",
    level: "Advanced",
    minutes: 16,
    summary: "A central platform for many teams: routing across providers, quotas, semantic caching, observability, safety and cost attribution.",
    tags: ["platform", "gateway", "cost", "caching"],
    diagram: `Apps ─► LLM Gateway ─► [authN, tenant quotas (TPM/RPM), PII redaction, prompt registry]
                 ├─► exact + semantic cache (embeddings, similarity threshold)
                 ├─► router (model tiering, fallback, provider failover, A/B)
                 ├─► providers: Anthropic / OpenAI / self-hosted vLLM
                 └─► telemetry: traces, tokens, $ per tenant, eval sampling`,
    sections: [
      {
        h: "Capabilities",
        items: [
          "Unified API, streaming passthrough (SSE), retries with provider failover.",
          "**Model routing**: cheap model first, escalate on low confidence; route by task type.",
          "**Semantic cache** — embedding similarity on normalized prompts; careful with personalized/time-sensitive answers.",
          "Prompt caching on providers for long shared prefixes (big cost win).",
          "Quotas & budgets per team; chargeback dashboards.",
          "Safety: input/output classifiers, jailbreak detection, PII redaction, audit logs.",
        ],
      },
    ],
    questions: ["How do you rate-limit when output token count is unknown?", "How would you migrate 200 apps to a new model safely?"],
  },
  {
    slug: "ai-agents-platform",
    title: "AI Agents & Tool-Use Platform",
    level: "Staff+",
    minutes: 20,
    summary: "Agent loops, tool calling, MCP, memory, durable execution, sandboxing, human-in-the-loop and evaluating agents.",
    tags: ["agents", "mcp", "tool-use", "workflow"],
    diagram: `User goal ─► Agent runtime (loop: plan → call tool → observe → reflect)
     │          ├─ Tools via MCP servers (search, DB, tickets, code exec sandbox)
     │          ├─ Memory: short-term (context), long-term (vector/profile store)
     │          └─ Durable state (Temporal/DB checkpoints) for long-running tasks
     └─► Policy engine: permissions, approvals for side effects, budgets (steps, tokens, $)`,
    sections: [
      {
        h: "Design",
        items: [
          "Prefer **workflows** (fixed DAG with LLM steps) when the path is known; use **agents** when steps are open-ended.",
          "Tool design: small, well-described, typed schemas; idempotent where possible; return concise results.",
          "**MCP (Model Context Protocol)** standardizes tool/resource access across agents and clients.",
          "Context management: summarization, retrieval of relevant history, sub-agents with isolated context.",
          "Durability: checkpoint each step so a crash resumes instead of restarting; timeouts and step budgets.",
          "Safety: least-privilege credentials per tool, sandboxed code execution, **human approval for irreversible actions**, prompt-injection defenses (treat tool output as data).",
        ],
      },
      {
        h: "Evaluating agents",
        items: [
          "Task success rate on realistic scenario suites; trajectory evaluation (right tools, fewer steps).",
          "Cost and latency per successful task; regression gates in CI.",
          "Tracing every step (OpenTelemetry GenAI conventions) for debugging.",
        ],
      },
    ],
    questions: ["Design a customer-support agent that can issue refunds safely.", "How do you defend against prompt injection from retrieved web pages?"],
    staff: ["Defines the agent platform's trust boundaries and the approval model; measures business outcome not just accuracy."],
  },
  {
    slug: "recommendation-system",
    title: "Recommendation System",
    level: "Advanced",
    minutes: 20,
    summary: "Multi-stage retrieval & ranking, two-tower models, feature stores, real-time signals and exploration.",
    tags: ["recsys", "ranking", "embeddings"],
    diagram: `Candidate generation (two-tower ANN, co-visitation, trending) ~ 1000s
  ─► Lightweight ranker ~ 100s ─► Heavy ranker (DLRM / transformer, multi-task: click, watch, like)
  ─► Re-rank (diversity, freshness, business rules) ─► serve
Features: Feature store (offline Parquet + online Redis) ; events ─► Kafka ─► streaming features`,
    sections: [
      {
        h: "Key points",
        items: [
          "Multi-stage funnel to fit latency (~100–200 ms) over billions of items.",
          "Two-tower model: user and item embeddings; item index in ANN (FAISS/ScaNN).",
          "Multi-task objectives combined into a value model; avoid optimizing raw clicks (clickbait).",
          "Cold start: content features, popularity priors, onboarding signals; exploration (bandits).",
          "Train/serve skew prevention via the same feature definitions (feature store) and logged features.",
          "LLM-era: generative retrieval, LLM-generated item embeddings, conversational recsys.",
        ],
      },
    ],
    questions: ["Design YouTube-style home recommendations.", "How do you handle position bias in training data?"],
  },
  {
    slug: "ml-platform",
    title: "ML Platform: Feature Store, Training & MLOps",
    level: "Advanced",
    minutes: 16,
    summary: "Feature pipelines, experiment tracking, distributed training, model registry, CI/CD for models and monitoring drift.",
    tags: ["mlops", "feature-store", "training"],
    sections: [
      {
        h: "Components",
        items: [
          "**Feature store** (Feast/Tecton): offline store for training, online store for low-latency serving, point-in-time correct joins.",
          "**Training**: orchestrated pipelines (Kubeflow/Airflow/Ray), distributed data parallel / FSDP / DeepSpeed for large models, checkpointing for preemptible GPUs.",
          "**Experiment tracking & registry** (MLflow/W&B): lineage from data → code → model.",
          "**Deployment**: shadow → canary → A/B; rollback on guardrail metrics.",
          "**Monitoring**: data drift, prediction drift, label delay handling, model performance by segment.",
        ],
      },
    ],
    questions: ["How do you ensure point-in-time correctness for training features?"],
  },
  {
    slug: "fine-tuning-pipeline",
    title: "LLM Fine-tuning & Customization Pipeline",
    level: "Advanced",
    minutes: 15,
    summary: "When to fine-tune vs prompt vs RAG, SFT/LoRA/DPO pipelines, data curation, evaluation and safe deployment.",
    tags: ["fine-tuning", "lora", "dpo", "llm"],
    sections: [
      {
        h: "Decision guide",
        items: [
          "**Prompting/few-shot** first; **RAG** for knowledge; **fine-tune** for format, style, domain behaviour, latency/cost reduction (distill to smaller model).",
          "PEFT (**LoRA/QLoRA**) trains adapters cheaply; full fine-tune for big shifts.",
          "Preference tuning: **DPO** (simpler) or RLHF with reward model; RL with verifiable rewards for reasoning tasks.",
        ],
      },
      {
        h: "Pipeline",
        items: [
          "Data: collect, dedupe, PII-scrub, label/synthesize with strong model, human QA.",
          "Train with held-out eval sets; watch for catastrophic forgetting on general benchmarks.",
          "Register adapters; serve via multi-LoRA; A/B against base model + prompt.",
        ],
      },
    ],
    questions: ["Your fine-tuned model got better at the task but worse at following instructions — why?"],
  },
  {
    slug: "llm-eval-guardrails",
    title: "LLM Evaluation, Guardrails & Safety",
    level: "Staff+",
    minutes: 15,
    summary: "Offline/online evals, LLM-as-judge, red teaming, hallucination detection, content safety and governance.",
    tags: ["evals", "safety", "guardrails"],
    sections: [
      {
        h: "Evaluation",
        items: [
          "Golden datasets per capability; versioned; include adversarial and long-tail cases.",
          "**LLM-as-judge** with rubrics; calibrate against human labels; pairwise comparison reduces bias.",
          "Online: thumbs, task completion, escalation rate, edit distance on suggestions.",
          "Regression gates in CI/CD for prompts, models and retrieval changes.",
        ],
      },
      {
        h: "Guardrails",
        items: [
          "Input: prompt-injection/jailbreak classifiers, PII detection, topic restrictions.",
          "Output: toxicity, PII leakage, grounding checks against sources, schema validation for structured output.",
          "Governance: audit logs, model cards, data retention policies, regional compliance (EU AI Act).",
        ],
      },
    ],
    questions: ["How do you evaluate a summarization feature with no reference summaries?"],
  },
  {
    slug: "fraud-detection",
    title: "Real-time Fraud Detection",
    level: "Advanced",
    minutes: 15,
    summary: "Streaming features, low-latency scoring, rules + ML hybrid, graph signals and feedback with delayed labels.",
    tags: ["streaming", "ml", "real-time"],
    sections: [
      {
        h: "Design",
        items: [
          "Event → streaming feature computation (Flink: velocity counts per card/device/IP in sliding windows) → online store.",
          "Scoring service: rules engine + gradient boosted model, **< 50 ms** budget inline with authorization.",
          "Decision: approve / challenge (3DS, OTP) / decline / manual review queue.",
          "Graph features (shared devices, rings) computed offline and online.",
          "Labels arrive late (chargebacks ~30–90 days); handle class imbalance and adversarial drift.",
        ],
      },
    ],
    questions: ["How do you balance fraud loss vs false-positive customer friction?"],
  },
  {
    slug: "content-moderation",
    title: "Harmful Content Moderation",
    level: "Advanced",
    minutes: 16,
    summary: "Detect and act on harmful posts (hate, violence, spam, CSAM) across text, images and video at scale: layered models, human review, appeals and policy changes.",
    tags: ["ml", "moderation", "multimodal", "trust-safety"],
    sections: [
      { h: "Design", items: [
        "**Layered funnel**: hash matching (known bad media, PhotoDNA-style) → cheap classifiers on every post → expensive multimodal models / LLMs on uncertain cases → **human review queue** prioritized by severity × reach.",
        "Actions are graded: label, downrank, age-gate, remove, account strike; **appeals** feed back as labels.",
        "Pre-publish checks for the highest-severity categories; post-publish for the rest, so the UX latency budget is protected.",
        "Policies change often: **LLM-as-classifier with policy prompts** for fast iteration, distilled into smaller models for cost.",
      ] },
      { h: "Evaluation", items: [
        "Precision/recall **per policy and language**; prevalence measured by sampling views, not by what you caught.",
        "Adversarial drift (misspellings, image text): continuous red-teaming and retraining.",
      ] },
    ],
    questions: ["How do you prioritize a review queue of 10M items/day with 5K reviewers?", "How do you measure what you're missing?"],
  },
  {
    slug: "bot-detection",
    title: "Bot & Fake Account Detection",
    level: "Advanced",
    minutes: 14,
    summary: "Spot automated and fake accounts using behavioral, device and graph signals, with real-time scoring at signup and login plus offline batch detection.",
    tags: ["ml", "fraud", "graph", "real-time"],
    sections: [
      { h: "Design", items: [
        "Signals: device/browser fingerprints, IP reputation, velocity (signups per IP/ASN), behavior timing, **graph features** (shared devices, connection rings).",
        "**Online scoring** at signup/login/action with tight latency → challenge (CAPTCHA, phone verification) rather than hard block when uncertain.",
        "**Offline** clustering/graph analysis finds coordinated rings and back-labels accounts.",
        "Labels are scarce and adversarial: use rules + semi-supervised learning, and track false positives on real users closely.",
      ] },
    ],
    questions: ["A spam ring creates 100K accounts from rotating residential IPs. What signals still catch them?"],
  },
  {
    slug: "feature-engineering-eval",
    title: "Feature Engineering & Offline/Online Evaluation",
    level: "Core",
    minutes: 12,
    summary: "The ML-interview core: turning raw data into features without leakage, choosing metrics, splitting data correctly, and validating with A/B tests.",
    tags: ["ml", "features", "evaluation", "ab-testing"],
    sections: [
      { h: "Features", items: [
        "Categorical (embeddings, hashing), numerical (normalization, buckets, log transforms), text/image (pre-trained embeddings), cross features, aggregates over windows (counts last 1h/24h/7d).",
        "**Point-in-time correctness**: only use data available at prediction time; leakage is the #1 silent bug.",
        "Same feature code for training and serving (feature store) to avoid train/serve skew.",
      ] },
      { h: "Evaluation", items: [
        "Split by **time** (not random) for anything temporal; stratify rare classes.",
        "Offline: ROC-AUC / PR-AUC, calibration, NDCG@k for ranking, segment-level metrics.",
        "Online: **A/B tests** on the business metric with guardrails (latency, complaints); watch novelty effects and network effects.",
      ] },
    ],
    questions: ["Your model's offline AUC improved but the A/B test is flat. Why might that be?"],
  },
  {
    slug: "ai-search-semantic",
    title: "AI-powered Search (Semantic + Generative)",
    level: "Advanced",
    minutes: 14,
    summary: "Query understanding, hybrid lexical/semantic retrieval, learning-to-rank and generative answer summaries.",
    tags: ["search", "embeddings", "ranking"],
    sections: [
      {
        h: "Design",
        items: [
          "Query understanding: spell correction, intent classification, entity extraction (small fast models).",
          "Retrieve: inverted index + ANN on embeddings; fuse; filter by business constraints.",
          "Rank: learning-to-rank (LambdaMART) or cross-encoders on top results.",
          "Generative summary on top-k (cached for head queries); cite sources.",
          "Evaluate: NDCG, zero-result rate, click-through, reformulation rate.",
        ],
      },
    ],
    questions: ["E-commerce search for 'cheap red running shoes under 2000' — how is it parsed and served?"],
  },
];

export const aiFundamentals: Topic[] = [
  {
    slug: "transformers",
    title: "Transformers & Attention, Intuitively",
    level: "Core",
    minutes: 12,
    summary: "Tokens → embeddings → self-attention → MLP blocks; decoder-only LLMs, positional encodings, MoE and context windows.",
    tags: ["transformer", "attention", "llm"],
    sections: [
      {
        h: "Core ideas",
        items: [
          "Self-attention: each token builds Q, K, V; attention weights = softmax(QKᵀ/√d); output = weighted V.",
          "Cost is **O(n²)** in sequence length → motivates FlashAttention, sliding windows, sparse attention.",
          "Decoder-only models predict the next token autoregressively; causal mask prevents looking ahead.",
          "Positional info: RoPE is the dominant scheme; enables context extension tricks.",
          "**Mixture-of-Experts**: router activates few experts per token → more params, similar compute.",
          "GQA/MQA share K/V heads to shrink the KV cache.",
        ],
      },
    ],
    questions: ["Why does the KV cache exist and what does it trade off?"],
  },
  {
    slug: "embeddings-vectors",
    title: "Embeddings & Vector Search",
    level: "Core",
    minutes: 12,
    summary: "What embeddings capture, similarity metrics, ANN indexes (HNSW, IVF, PQ) and practical tuning.",
    tags: ["embeddings", "ann", "hnsw"],
    sections: [
      {
        h: "Key points",
        items: [
          "Embeddings map text/images to vectors where semantic similarity ≈ geometric closeness (cosine / dot product).",
          "**HNSW** — graph-based, high recall, memory heavy; tune M, efConstruction, efSearch.",
          "**IVF** — cluster then search nearest lists; **PQ** compresses vectors (memory ↓, recall ↓).",
          "Matryoshka embeddings allow truncating dimensions for cost.",
          "Filtered search is hard: pre-filter vs post-filter vs filter-aware indexes.",
          "Measure **recall@k vs latency**; re-embed everything when you switch models.",
        ],
      },
    ],
    questions: ["HNSW vs IVF-PQ for 1B vectors on a memory budget?"],
  },
  {
    slug: "prompt-context-engineering",
    title: "Prompt & Context Engineering",
    level: "Core",
    minutes: 10,
    summary: "System prompts, few-shot, structured outputs, chain-of-thought / extended thinking, and managing the context window.",
    tags: ["prompting", "context", "llm"],
    sections: [
      {
        h: "Practices",
        items: [
          "Clear role, task, constraints and output format; give examples of edge cases.",
          "Structured outputs via JSON schema / tool definitions; validate and retry.",
          "Let models reason (thinking/CoT) for complex tasks; keep answers concise for simple ones.",
          "**Context engineering**: retrieve only what's relevant, put stable content first (prompt caching), summarize long histories.",
          "Version prompts like code; evaluate changes against a test set.",
        ],
      },
    ],
    questions: ["How do you make an LLM reliably return valid JSON?"],
  },
  {
    slug: "training-alignment",
    title: "Pretraining, SFT, RLHF/DPO & Reasoning Models",
    level: "Advanced",
    minutes: 12,
    summary: "The LLM training pipeline from next-token pretraining to instruction tuning, preference optimization and RL for reasoning.",
    tags: ["training", "rlhf", "dpo"],
    sections: [
      {
        h: "Stages",
        items: [
          "**Pretraining** on trillions of tokens — scaling laws relate params, data and compute.",
          "**SFT** on instruction/response pairs teaches format and helpfulness.",
          "**RLHF** (reward model + PPO) or **DPO** align with human preferences.",
          "**RL with verifiable rewards** (math, code tests) trains long reasoning chains; test-time compute scales quality.",
          "Distillation transfers ability from large teacher to small student.",
        ],
      },
    ],
    questions: ["What's the difference between RLHF and DPO?"],
  },
  {
    slug: "inference-optimization",
    title: "Inference Optimization Cheatsheet",
    level: "Advanced",
    minutes: 10,
    summary: "Quantization, KV cache, batching, speculative decoding, caching and model routing — what each buys you.",
    tags: ["inference", "quantization", "cost"],
    tradeoffs: [
      ["Quantization (FP8/INT4)", "Memory-bound serving, cost cuts", "Small quality loss; needs eval per task"],
      ["Prompt/prefix caching", "Long shared system prompts or documents", "Cache hit depends on identical prefixes"],
      ["Speculative decoding", "Latency-sensitive decode", "Extra draft model; gains vary by acceptance rate"],
      ["Smaller distilled model", "High-volume narrow tasks", "Training pipeline + quality risk"],
      ["Model routing/cascades", "Mixed-difficulty traffic", "Router errors; more complexity"],
    ],
    sections: [{ h: "Rule of thumb", items: ["Measure tokens in/out per request first — most cost wins come from shorter prompts, caching and routing, not GPUs."] }],
    questions: ["Cut LLM spend 50% without hurting quality — what's your plan?"],
  },
  {
    slug: "agent-patterns",
    title: "Agentic Patterns",
    level: "Advanced",
    minutes: 12,
    summary: "ReAct, plan-and-execute, reflection, routing, orchestrator-workers, evaluator-optimizer, multi-agent systems.",
    tags: ["agents", "patterns"],
    sections: [
      {
        h: "Patterns",
        items: [
          "**Prompt chaining** — fixed sequence of LLM calls with checks between steps.",
          "**Routing** — classify input, send to specialized prompt/model.",
          "**Parallelization** — sectioning or voting across multiple calls.",
          "**Orchestrator–workers** — a lead agent delegates sub-tasks to sub-agents with fresh contexts.",
          "**Evaluator–optimizer** — one model critiques, another revises.",
          "**Autonomous agent (ReAct loop)** — reason/act/observe until done; needs guardrails and budgets.",
          "Start simple; add autonomy only when it measurably improves outcomes.",
        ],
      },
    ],
    questions: ["When does multi-agent beat a single agent with more tools?"],
  },
  {
    slug: "mcp-tool-use",
    title: "Tool Use & Model Context Protocol (MCP)",
    level: "Core",
    minutes: 8,
    summary: "How function calling works, MCP's client/server model, and designing good tools for LLMs.",
    tags: ["mcp", "tool-use", "integration"],
    sections: [
      {
        h: "Key points",
        items: [
          "Model receives tool schemas, emits a structured tool call; app executes and returns the result as a message.",
          "**MCP** exposes tools, resources and prompts through a standard server; any MCP client (IDE, chat app, agent) can use them.",
          "Transports: stdio for local, streamable HTTP for remote; OAuth for auth.",
          "Good tools: few, purpose-built, clear names, helpful errors, paginated/truncated outputs.",
          "Security: tool outputs may contain injected instructions — enforce permissions outside the model.",
        ],
      },
    ],
    questions: ["Design an MCP server for your company's ticketing system — what tools would you expose?"],
  },
  {
    slug: "ml-fundamentals",
    title: "Classical ML Fundamentals for Engineers",
    level: "Core",
    minutes: 12,
    summary: "Bias/variance, metrics (precision/recall, AUC, NDCG), overfitting, class imbalance, and when classical ML beats LLMs.",
    tags: ["ml", "metrics"],
    sections: [
      {
        h: "Must-know",
        items: [
          "Precision vs recall trade-off; F1; ROC-AUC vs PR-AUC for imbalanced data.",
          "Ranking metrics: NDCG, MAP, MRR, recall@k.",
          "Regularization, cross-validation, early stopping; data leakage is the #1 silent bug.",
          "Gradient boosted trees (XGBoost/LightGBM) still win on tabular data — cheaper and more explainable than LLMs.",
          "Calibration matters when scores drive thresholds or business decisions.",
        ],
      },
    ],
    questions: ["Your fraud model has 99% accuracy — why is that meaningless?"],
  },
  {
    slug: "multimodal-genai",
    title: "Multimodal & Generative Media Systems",
    level: "Advanced",
    minutes: 10,
    summary: "Vision-language models, speech (ASR/TTS) pipelines, image/video generation and their serving challenges.",
    tags: ["multimodal", "speech", "diffusion"],
    sections: [
      {
        h: "Key points",
        items: [
          "VLMs encode images into tokens; document understanding often beats OCR pipelines for complex layouts.",
          "Voice agents: streaming ASR → LLM → streaming TTS; target < 800 ms turn latency; handle barge-in.",
          "Diffusion models: iterative denoising; serving cost ∝ steps × resolution; queue-based async APIs.",
          "Content provenance (C2PA, watermarking) and safety filters are product requirements.",
        ],
      },
    ],
    questions: ["Design a real-time voice customer-support agent."],
  },
  {
    slug: "ai-cost-latency",
    title: "Cost, Latency & Capacity Planning for AI Features",
    level: "Staff+",
    minutes: 10,
    summary: "Unit economics of LLM features: tokens per request, $/1K requests, GPU vs API break-even and latency budgets.",
    tags: ["cost", "capacity", "llm"],
    sections: [
      {
        h: "Method",
        items: [
          "Cost/request = input_tokens × in_price + output_tokens × out_price (+ retrieval + embeddings).",
          "Example: 3K in + 500 out tokens at $3 / $15 per 1M → **$0.009 + $0.0075 ≈ $0.017** per request. 10M req/month ≈ $165K.",
          "Levers: prompt caching (cached input often ~10× cheaper), smaller model routing, shorter outputs, batch APIs for offline work.",
          "Self-hosting break-even: GPU $/hour ÷ tokens/hour at realistic utilization (often 30–60%).",
          "Latency budget: retrieval 50–150 ms + TTFT 300–800 ms + streaming; stream to improve perceived latency.",
        ],
      },
    ],
    questions: ["Should we self-host an open model or use an API for 2B tokens/day?"],
    staff: ["Presents cost per successful outcome and a sensitivity analysis on model price drops."],
  },
];
