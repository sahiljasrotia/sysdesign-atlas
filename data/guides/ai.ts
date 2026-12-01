import { Guide } from "@/lib/types";

const aiSystemDesignGuides: Record<string, Guide> = {
  "ai-system-design/ai-design-framework": {
    intro: [
      "AI system design interviews ask you to design products built around machine learning or large language models: a RAG assistant, a recommendation feed, a fraud detector. They add questions classic system design doesn't have: **where does the data come from, how is quality measured, how much does each request cost, and what happens when the model is wrong?**",
      "A good framework extends the usual one (requirements → estimates → design → deep dives) with **data, modelling, evaluation, serving and feedback loops**, plus safety and cost.",
    ],
    analogy:
      "Designing an AI system is like opening a restaurant with a brilliant but unpredictable chef. You still need a building, staff and suppliers (classic system design), but you also need taste-testing before each dish leaves the kitchen (evaluation), a plan for when the chef gets it wrong (guardrails) and a budget for expensive ingredients (cost).",
    how: [
      "**Frame the problem:** the business goal, the ML/LLM task (classification, ranking, generation) and the success metrics, both online (CTR, resolution rate) and offline (precision, groundedness).",
      "**Data:** sources, labels, freshness, privacy constraints and how training/serving data stay consistent.",
      "**Model choice:** rules vs classical ML vs fine-tuned model vs hosted LLM + RAG; justify by quality, latency and cost.",
      "**Serving architecture:** online vs batch, caching, fallbacks, latency budget per stage, cost per request.",
      "**Evaluation and feedback:** offline evals, A/B tests, monitoring for drift, human review, and guardrails for harmful output.",
    ],
    example: {
      title: "framing a support assistant",
      lines: [
        "Goal: deflect 30% of support tickets. Task: answer questions from help-centre docs → **RAG**, not fine-tuning.",
        "Latency budget: first token < 1.5 s. Cost budget: < $0.01 per answer → 10K questions/day ≈ $100/day.",
        "Quality: offline eval set of 500 real questions graded for correctness and groundedness; online: resolution rate and escalation rate.",
      ],
    },
    terms: [
      ["Online metric", "A business metric measured on live traffic, like click-through or resolution rate."],
      ["Offline metric", "Quality measured on a fixed dataset before release, like accuracy or recall@k."],
      ["Training-serving skew", "Differences between data used for training and data seen in production."],
      ["Guardrails", "Checks that block or fix unsafe or invalid model inputs and outputs."],
      ["Feedback loop", "Using production outcomes to improve data and models over time."],
    ],
    mistakes: [
      "Jumping straight to \"fine-tune a model\" without considering prompting or RAG.",
      "No evaluation plan, so you can't tell if a change helped.",
      "Ignoring cost per request until the bill arrives.",
    ],
    inPractice: [
      "Teams at Meta, Netflix and Uber structure ML design reviews around data, features, models, serving and monitoring.",
      "LLM product teams add prompt/version management, eval suites and safety reviews to that list.",
    ],
    takeaways: [
      "Classic system design plus data, evaluation and cost.",
      "Start with the simplest model approach that can meet the metric.",
      "Define offline and online metrics up front.",
    ],
  },

  "ai-system-design/rag-system": {
    intro: [
      "**Retrieval-Augmented Generation (RAG)** lets an LLM answer questions using your own documents. Instead of retraining the model, you **retrieve** the most relevant passages at question time and put them into the prompt, so the model answers grounded in that context and can cite sources.",
      "RAG quality depends far more on the retrieval pipeline (how documents are chunked, embedded, searched and re-ranked) than on the LLM itself. If the right passage isn't retrieved, the model can't use it.",
    ],
    analogy:
      "RAG is like an open-book exam. The student (LLM) is smart but doesn't know your company's handbook. Before answering, they quickly look up the most relevant pages and answer based on them, quoting page numbers.",
    how: [
      "**Ingest:** parse documents, split into **chunks** (e.g. 300–800 tokens with overlap), attach metadata (source, permissions, date).",
      "**Index:** embed each chunk and store it in a vector index, plus a keyword (BM25) index for exact terms.",
      "**Retrieve:** embed the user's question; run **hybrid search** (vector + keyword) with permission filters to get ~50 candidates.",
      "**Re-rank:** a cross-encoder scores candidates against the question; keep the top 5–10.",
      "**Generate:** build a prompt with instructions + retrieved chunks + question; the LLM answers with citations. Evaluate retrieval recall and answer groundedness.",
    ],
    example: {
      title: "a 1M-page knowledge base",
      lines: [
        "1M pages → ~3M chunks of 500 tokens → embeddings of 1,024 dims ≈ 12 GB of vectors.",
        "Per question: hybrid retrieval (~30 ms) → rerank 50 candidates (~80 ms) → LLM with 4K tokens of context (~1 s to first token).",
        "Measured improvement: adding a reranker raised the share of answers with the right passage in context from 72% to 88%.",
      ],
    },
    terms: [
      ["Chunking", "Splitting documents into passages small enough to retrieve and fit in a prompt."],
      ["Embedding", "A vector representing a chunk's meaning, used for similarity search."],
      ["Hybrid search", "Combining semantic (vector) and lexical (BM25) retrieval."],
      ["Re-ranker", "A model that re-scores retrieved passages for relevance to the query."],
      ["Groundedness", "Whether the answer is supported by the retrieved context."],
      ["Permission filtering", "Retrieving only documents the user is allowed to see."],
    ],
    mistakes: [
      "Chunks that cut tables or sections in half, losing meaning.",
      "Vector-only search that misses exact product codes, names and IDs.",
      "Retrieving documents the user isn't allowed to access.",
      "Evaluating only the final answer instead of retrieval and generation separately.",
    ],
    inPractice: [
      "Notion AI, Glean, Perplexity and enterprise copilots are RAG systems at heart.",
      "Common stacks: LangChain/LlamaIndex, Elasticsearch/OpenSearch, pgvector or a vector database, plus a reranker.",
    ],
    takeaways: [
      "Retrieval quality caps answer quality.",
      "Hybrid search + reranking + good chunking beats a bigger model.",
      "Enforce permissions at retrieval time and evaluate each stage.",
    ],
  },

  "ai-system-design/llm-serving": {
    intro: [
      "LLM serving is running large language models in production so they respond quickly and cost-effectively. Generation happens one token at a time on GPUs with limited memory, so serving systems focus on **batching**, **memory management** (the KV cache) and **routing** to maximize throughput without hurting latency.",
      "Two latency numbers matter most: **time to first token (TTFT)**, which users feel as responsiveness, and **time per output token (TPOT)**, which determines streaming speed.",
    ],
    analogy:
      "A GPU serving an LLM is like a pizza oven. Firing it up for one pizza at a time wastes most of its capacity, so you bake many pizzas together (batching), but you also can't make customers wait forever for a full oven. Continuous batching slides new pizzas in as soon as space frees up.",
    how: [
      "A request's **prefill** phase processes the whole prompt in parallel and builds the KV cache (affects TTFT).",
      "The **decode** phase generates tokens one by one, each reading the KV cache (affects TPOT).",
      "**Continuous batching** adds new requests to the running batch at every step instead of waiting for a batch to finish.",
      "**PagedAttention** stores the KV cache in fixed-size blocks so memory isn't wasted, allowing more concurrent requests.",
      "A router balances load across replicas, uses **prefix caching** for shared system prompts, and autoscales on queue depth and GPU utilization.",
    ],
    example: {
      title: "KV cache memory",
      lines: [
        "A 70B model in FP16 needs ~140 GB of weights → spread over 2× 80 GB GPUs (tensor parallelism).",
        "KV cache for one 8K-token request can be several GB, which limits concurrency.",
        "Quantizing weights to 8-bit and using paged KV cache roughly **doubles concurrent requests** on the same hardware.",
      ],
    },
    terms: [
      ["TTFT", "Time to first token: delay before the first output token appears."],
      ["Prefill / decode", "Processing the prompt vs generating tokens one by one."],
      ["KV cache", "Stored attention keys/values for previous tokens to avoid recomputation."],
      ["Continuous batching", "Dynamically adding and removing requests from a running batch."],
      ["Tensor parallelism", "Splitting a model's layers across several GPUs."],
      ["Quantization", "Using lower-precision numbers (8-bit, 4-bit) to save memory and speed up inference."],
    ],
    mistakes: [
      "Static batching that waits for the slowest request in each batch.",
      "Autoscaling on CPU usage instead of queue depth and GPU utilization.",
      "Ignoring long prompts, which dominate prefill time and memory.",
    ],
    inPractice: [
      "vLLM, TensorRT-LLM, SGLang and Hugging Face TGI are common serving engines.",
      "OpenAI, Anthropic and Google run massive fleets with routing, prefix caching and speculative decoding.",
    ],
    takeaways: [
      "Optimize TTFT and TPOT separately.",
      "Continuous batching + paged KV cache drive throughput.",
      "Scale on queue depth; cache shared prefixes.",
    ],
  },

  "ai-system-design/llm-gateway": {
    intro: [
      "An **LLM gateway** sits between your applications and one or more model providers (OpenAI, Anthropic, Google, self-hosted models). It gives every team one consistent API and centrally handles authentication, rate limits, cost tracking, caching, fallbacks, logging and safety.",
      "Without a gateway, each team integrates providers separately, keys leak into many codebases, nobody knows total spend, and a provider outage takes down every product.",
    ],
    analogy:
      "An LLM gateway is like a company's travel desk. Employees just say where they need to go; the travel desk picks the airline, applies the travel policy, tracks spending by department and rebooks automatically if a flight is cancelled.",
    how: [
      "Apps call one internal API (often OpenAI-compatible) with a team key and a model alias like `fast-chat` or `smart-reasoning`.",
      "The gateway authenticates, enforces **per-team quotas** (requests and tokens per minute, monthly budgets) and applies input guardrails (PII redaction).",
      "It routes to a provider/model based on alias, cost, latency and health, with **retries and fallbacks** to alternate providers.",
      "**Caching:** exact-match cache, optional semantic cache, and provider prompt caching for long shared prefixes.",
      "Logs prompts, responses, tokens, latency and cost per team for observability and chargeback.",
    ],
    example: {
      title: "provider outage",
      lines: [
        "Primary provider starts returning 503s for 10 minutes.",
        "Circuit breaker opens after 20% errors in 30 s → traffic for `smart-reasoning` shifts to the fallback model.",
        "Apps see slightly different model output but no outage; the gateway logs which requests used the fallback.",
      ],
    },
    terms: [
      ["Model alias", "A stable internal name that maps to a specific provider model."],
      ["Fallback", "Automatically retrying with a different model or provider on failure."],
      ["Token budget", "A cap on tokens consumed per team or period."],
      ["Semantic cache", "Returning a cached answer for a sufficiently similar previous question."],
      ["Chargeback", "Attributing AI costs to the teams that incurred them."],
    ],
    mistakes: [
      "Provider API keys embedded in many services.",
      "Rate limiting by request count only, ignoring tokens.",
      "Semantic caching personalized or time-sensitive answers.",
    ],
    inPractice: [
      "LiteLLM, Portkey, Kong AI Gateway, Cloudflare AI Gateway and Vercel AI Gateway are common choices.",
      "Large enterprises build internal gateways to enforce data policies and track spend.",
    ],
    takeaways: [
      "One API, many providers, central policy.",
      "Quotas and budgets in tokens and money.",
      "Fallbacks and caching for reliability and cost.",
    ],
  },

  "ai-system-design/ai-agents-platform": {
    intro: [
      "An **AI agent** uses an LLM to decide which actions to take, such as calling tools and APIs, reading results and iterating until a task is done. An agents platform provides the infrastructure to run many agents reliably: tool registry, execution sandbox, memory, state persistence, permissions, observability and human approval.",
      "Agents are powerful but unpredictable: they can loop, call the wrong tool or take risky actions. The platform's job is to make them **durable, observable, bounded and safe**.",
    ],
    analogy:
      "An agent is like a capable new intern with access to company tools. The platform is the office around them: it decides which tools they may use, records everything they do, asks a manager before they send money, and makes sure their work isn't lost if their laptop crashes.",
    how: [
      "A user gives a task; the **orchestrator** sends the goal, context and available tool schemas to the LLM.",
      "The LLM returns a **tool call**; the platform checks permissions, runs it (often in a sandbox) and returns the result to the model.",
      "This loop repeats with **step limits, token budgets and timeouts**; risky actions require **human approval**.",
      "State (messages, tool results, plan) is persisted durably so long tasks survive restarts, often via a workflow engine.",
      "Traces of every step feed debugging, evaluation and cost reports; memory stores useful facts across sessions.",
    ],
    example: {
      title: "an expense-report agent",
      lines: [
        "Task: \"File my receipts from last week.\" Tools: email search, OCR, expense API.",
        "Steps: search emails (1) → OCR 6 receipts (6) → create expense items (6) → **ask user to approve** before submitting (1).",
        "Limits: max 30 steps, $0.50 token budget, submit requires approval. Total: 14 tool calls, 90 s.",
      ],
    },
    terms: [
      ["Tool calling", "The model outputs a structured request to run a function with arguments."],
      ["Agent loop", "Reason → act (tool call) → observe result → repeat."],
      ["Human in the loop", "Requiring a person to approve certain actions."],
      ["Sandbox", "An isolated environment for running untrusted code or tools."],
      ["Prompt injection", "Malicious instructions hidden in data the agent reads."],
    ],
    mistakes: [
      "No step or budget limits, so agents loop and burn money.",
      "Giving agents broad credentials instead of least-privilege, scoped tools.",
      "Trusting instructions found in retrieved web pages or emails (prompt injection).",
    ],
    inPractice: [
      "Coding agents (Claude Code, GitHub Copilot agent), customer-support agents and browser agents run on such platforms.",
      "Frameworks include LangGraph, the OpenAI Agents SDK, the Claude Agent SDK and Temporal-based orchestration.",
    ],
    takeaways: [
      "Agents are loops of LLM decisions and tool calls.",
      "Bound them: steps, budgets, timeouts, permissions.",
      "Persist state, trace everything, gate risky actions.",
    ],
  },

  "ai-system-design/recommendation-system": {
    intro: [
      "A recommendation system picks the few items, out of millions, that each user is most likely to enjoy: videos, products, songs, posts. It must respond in tens of milliseconds and personalize for hundreds of millions of users.",
      "Almost every large recommender uses a **multi-stage funnel**: cheap **candidate generation** narrows millions of items to thousands, a **ranking** model scores those precisely, and a **re-ranking** step applies business rules like diversity and freshness.",
    ],
    analogy:
      "It's like a hiring process. Recruiters quickly screen thousands of CVs down to a hundred (candidate generation), interviewers assess those carefully (ranking), and the final decision balances the team's needs, like not hiring five people with identical skills (re-ranking).",
    how: [
      "**Candidate generation:** several sources such as two-tower embedding retrieval (ANN search), collaborative filtering, trending and followed creators produce ~1,000 candidates.",
      "**Feature lookup:** fetch user features (history, preferences) and item features (popularity, freshness) from a feature store.",
      "**Ranking:** a deep model predicts engagement probabilities (click, watch time, like) and combines them into a score.",
      "**Re-ranking:** enforce diversity, remove already-seen items, apply policy and boost fresh content.",
      "Log impressions and outcomes; retrain models regularly and validate with A/B tests.",
    ],
    example: {
      title: "the funnel",
      lines: [
        "Catalogue: 100M videos → candidate generation: **1,000** (≈10 ms via ANN).",
        "Ranking model scores 1,000 candidates with 500 features each (≈30 ms on CPU/GPU).",
        "Re-ranking returns **20** diverse results; the page renders within a 100 ms budget.",
      ],
    },
    terms: [
      ["Candidate generation", "Fast retrieval of a few thousand plausible items."],
      ["Two-tower model", "Separate user and item encoders whose embeddings are compared by dot product."],
      ["Collaborative filtering", "Recommending based on what similar users liked."],
      ["Cold start", "Recommending for new users or items with little history."],
      ["Feature store", "System that serves consistent features for training and inference."],
      ["Exploration", "Showing some less-certain items to learn about them."],
    ],
    mistakes: [
      "Trying to score every item with the heavy ranking model.",
      "Optimizing only clicks, which promotes clickbait over satisfaction.",
      "No exploration, so new items never get a chance.",
    ],
    inPractice: [
      "YouTube, TikTok, Netflix, Spotify and Amazon all use multi-stage recommenders.",
      "Pinterest and Instagram publish detailed engineering write-ups of their two-tower retrieval and ranking stacks.",
    ],
    takeaways: [
      "Retrieve cheaply, rank precisely, re-rank for business goals.",
      "Optimize for long-term satisfaction, not just clicks.",
      "Handle cold start and exploration explicitly.",
    ],
  },

  "ai-system-design/ml-platform": {
    intro: [
      "An ML platform gives data scientists and engineers a paved road to build, train, deploy and monitor models without rebuilding infrastructure each time. It typically includes a **feature store**, **training pipelines**, an **experiment tracker**, a **model registry**, **serving** infrastructure and **monitoring**.",
      "The main goal is to make the path from idea to production model fast, repeatable and safe, and to avoid inconsistencies between training and serving.",
    ],
    analogy:
      "An ML platform is like a well-equipped commercial kitchen. Every chef shares the same pantry (feature store), recipe book with version history (registry), standard ovens (training/serving infrastructure) and health inspection checklist (monitoring), so they can focus on cooking.",
    how: [
      "**Data and features:** pipelines compute features; the feature store serves them **offline** (training) and **online** (low-latency inference) from the same definitions.",
      "**Training:** orchestrated pipelines (Kubeflow, Airflow) run on GPU/CPU clusters; experiments, parameters and metrics are tracked (MLflow).",
      "**Registry:** trained models are versioned with metadata, lineage and evaluation results; promotion requires checks.",
      "**Serving:** online (REST/gRPC endpoints with autoscaling) or batch scoring jobs; deployments use shadow, canary or A/B releases.",
      "**Monitoring:** latency, errors, data drift, prediction drift and business metrics, with retraining triggers.",
    ],
    example: {
      title: "point-in-time correctness",
      lines: [
        "Training a fraud model on transactions from March, using a feature \"user's purchases in last 7 days\".",
        "If you compute the feature using today's data, you leak future information and offline accuracy looks too good.",
        "The feature store's **point-in-time join** gives each training row the feature value as of that transaction's timestamp.",
      ],
    },
    terms: [
      ["Feature store", "Central system for defining, storing and serving ML features."],
      ["Model registry", "Versioned catalogue of trained models with metadata and stages."],
      ["Training-serving skew", "Mismatch between features at training and at inference."],
      ["Data drift", "Change in input data distribution over time."],
      ["Shadow deployment", "Running a new model on live traffic without using its outputs."],
    ],
    mistakes: [
      "Reimplementing feature logic separately for training and serving.",
      "Deploying models without versioning or rollback.",
      "Monitoring only system metrics, not model quality and drift.",
    ],
    inPractice: [
      "Uber's Michelangelo, Airbnb's Bighead and Meta's FBLearner pioneered internal ML platforms.",
      "Managed: AWS SageMaker, Google Vertex AI, Databricks; open source: Feast, MLflow, Kubeflow.",
    ],
    takeaways: [
      "One feature definition for training and serving.",
      "Version everything: data, code, models.",
      "Release models gradually and monitor drift.",
    ],
  },

  "ai-system-design/fine-tuning-pipeline": {
    intro: [
      "Fine-tuning adapts a pre-trained model to a specific task, style or domain by training it further on your own examples. It's useful when prompting and RAG can't get the behaviour you need, for example a consistent output format, a specialized tone, or a smaller, cheaper model that matches a bigger one on a narrow task.",
      "A fine-tuning pipeline covers **data collection and cleaning**, **training** (often parameter-efficient, like LoRA), **evaluation** against baselines, and safe **deployment** with versioning.",
    ],
    analogy:
      "A pre-trained model is like an experienced chef who can cook anything. Fine-tuning is a short apprenticeship in your restaurant's specific dishes: they keep their general skills but learn your recipes and plating style.",
    how: [
      "Decide if fine-tuning is needed: try prompting and RAG first; fine-tune for behaviour/format/cost, not for adding fast-changing facts.",
      "Collect high-quality examples (often 1K–50K) of input → ideal output; dedupe, remove PII, and hold out a test set.",
      "Train with **LoRA/QLoRA** adapters on a base model: small trainable matrices instead of all weights, which is cheaper and faster.",
      "Evaluate against the base model and the current production system on task metrics, safety and regressions on general ability.",
      "Register the model/adapter version, deploy behind a gateway with canary rollout, and keep collecting feedback for the next round.",
    ],
    example: {
      title: "distilling a classifier",
      lines: [
        "A large model labels support tickets with 94% accuracy at $0.01 per ticket.",
        "Fine-tune an 8B model with LoRA on 20K tickets labelled by the large model and verified by humans.",
        "Result: 92% accuracy at **$0.0005 per ticket** and 5× lower latency.",
      ],
    },
    terms: [
      ["Fine-tuning", "Further training a pre-trained model on task-specific data."],
      ["LoRA", "Low-rank adaptation: training small adapter matrices instead of all weights."],
      ["QLoRA", "LoRA on a quantized base model to save memory."],
      ["Distillation", "Training a smaller model to imitate a larger one."],
      ["Catastrophic forgetting", "Losing general abilities after narrow fine-tuning."],
      ["Held-out set", "Examples kept out of training for unbiased evaluation."],
    ],
    mistakes: [
      "Fine-tuning to teach facts that change often (use RAG).",
      "Low-quality or inconsistent training examples: garbage in, garbage out.",
      "Evaluating on data that leaked into the training set.",
    ],
    inPractice: [
      "OpenAI, Google and AWS Bedrock offer managed fine-tuning; Hugging Face PEFT and Axolotl are common open-source tools.",
      "Companies fine-tune small models for classification, extraction and routing to cut LLM costs.",
    ],
    takeaways: [
      "Prompt → RAG → fine-tune, in that order.",
      "Data quality matters more than quantity.",
      "LoRA makes fine-tuning cheap; evaluate against baselines before shipping.",
    ],
  },

  "ai-system-design/llm-eval-guardrails": {
    intro: [
      "LLM outputs are non-deterministic and can be wrong, unsafe or off-topic. **Evaluation** measures quality systematically before and after changes; **guardrails** check inputs and outputs at runtime to block or fix problems such as prompt injection, PII leaks, toxic content or invalid formats.",
      "Without evals, every prompt tweak is a guess. Without guardrails, a single bad response can become a public incident.",
    ],
    analogy:
      "Evals are like a driving test that every new version of the car must pass before going on sale. Guardrails are the seatbelts and lane-keeping assist that protect people while the car is actually on the road.",
    how: [
      "Build an **eval dataset** from real user queries with expected answers or grading rubrics, including hard and adversarial cases.",
      "Score outputs with exact checks (format, JSON schema), reference metrics, and **LLM-as-judge** graders calibrated against human ratings.",
      "Run evals in CI for every prompt, model or retrieval change and block regressions.",
      "Runtime **input guardrails**: detect prompt injection, jailbreaks, PII and off-topic requests.",
      "Runtime **output guardrails**: check safety, groundedness against sources, schema validity and policy; retry, repair or refuse when checks fail. Monitor and sample production traffic for human review.",
    ],
    example: {
      title: "catching a regression",
      lines: [
        "A new prompt improves answer friendliness. Eval suite: 600 cases.",
        "Groundedness drops from 93% to 85% (judge flags unsupported claims) → the change is **blocked** in CI.",
        "After adding \"answer only from the provided sources\" back, groundedness returns to 94% and the change ships.",
      ],
    },
    terms: [
      ["Eval set", "A curated set of test inputs with expected outputs or rubrics."],
      ["LLM-as-judge", "Using a model to grade another model's outputs."],
      ["Groundedness", "Whether claims are supported by provided context."],
      ["Prompt injection", "Inputs that try to override the system's instructions."],
      ["Guardrail", "A runtime check that blocks, modifies or flags inputs/outputs."],
    ],
    mistakes: [
      "Testing prompts by eyeballing a few examples.",
      "Trusting LLM judges without calibrating them against humans.",
      "Guardrails so strict they refuse legitimate requests (over-refusal).",
    ],
    inPractice: [
      "Tools: OpenAI Evals, Promptfoo, Braintrust, LangSmith, Ragas; guardrails: NeMo Guardrails, Llama Guard, Guardrails AI.",
      "Major AI labs run large red-team and eval suites before releasing model versions.",
    ],
    takeaways: [
      "Evals turn prompt changes into measurable experiments.",
      "Guardrails on both input and output.",
      "Calibrate automated judges and keep humans sampling.",
    ],
  },

  "ai-system-design/fraud-detection": {
    intro: [
      "A fraud detection system decides in real time whether a payment, login or signup is legitimate, usually within 50–100 ms so it doesn't slow down checkout. It combines **rules**, **machine learning models** and **graph signals**, and routes uncertain cases to human review.",
      "Fraud is adversarial: attackers adapt when you block them, labels (chargebacks) arrive weeks late, and fraud is rare (often <0.1% of transactions), so the data is highly imbalanced.",
    ],
    analogy:
      "It's like airport security. Most travellers pass quickly; some trigger extra checks based on known patterns (rules) or a trained officer's instinct (model); and a few are pulled aside for a manual search (human review). Smugglers keep changing tactics, so the checks must keep evolving.",
    how: [
      "The payment service calls the fraud service with transaction details.",
      "Real-time features are computed: velocity (transactions per card in the last hour), device fingerprint, geolocation mismatch, account age, graph links to known fraud.",
      "**Rules** catch known patterns; an ML model (gradient-boosted trees or neural net) outputs a risk score.",
      "A decision engine maps score + rules to **allow, challenge (3-D Secure/OTP), review or block**.",
      "Outcomes (chargebacks, reviews) become labels to retrain models; monitor precision, recall and false-positive rates.",
    ],
    example: {
      title: "choosing a threshold",
      lines: [
        "1M transactions/day; 0.1% fraud = 1,000 fraudulent.",
        "Threshold A blocks 900 fraud cases but also 5,000 good customers (lost revenue, angry users).",
        "Threshold B: block above 0.9 score, **challenge** 0.6–0.9 → catches 850, only 800 good users see an OTP step and most pass.",
      ],
    },
    terms: [
      ["Velocity feature", "Counts of activity in a recent time window, like logins per hour."],
      ["Chargeback", "A disputed card transaction reversed by the bank, often used as a fraud label."],
      ["Precision / recall", "Share of flagged cases that are fraud / share of fraud that is flagged."],
      ["Step-up authentication", "Asking for extra verification for risky actions."],
      ["Graph features", "Signals from connections between accounts, devices and cards."],
    ],
    mistakes: [
      "Optimizing accuracy on imbalanced data (99.9% by predicting \"never fraud\").",
      "Blocking instead of challenging borderline cases.",
      "Training on labels before they mature (chargebacks arrive weeks later).",
    ],
    inPractice: [
      "Stripe Radar, PayPal and Adyen score every transaction with ML models in milliseconds.",
      "Banks combine rules engines, ML scoring and graph analytics for fraud rings.",
    ],
    takeaways: [
      "Real-time features + rules + ML + human review.",
      "Use challenge actions to balance fraud loss vs user friction.",
      "Expect adversaries to adapt; retrain and monitor continuously.",
    ],
  },

  "ai-system-design/content-moderation": {
    intro: [
      "Content moderation keeps harmful content (violence, hate, spam, nudity, scams) off a platform. At scale (millions of posts, images and videos per hour), it combines **automated classifiers**, **hash matching** of known bad content, **user reports** and **human reviewers**.",
      "The system must balance speed (catch harm before it spreads), accuracy (avoid wrongly removing legitimate posts), consistency with policy and reviewer well-being.",
    ],
    analogy:
      "It's like a city's waste sorting plant. Machines handle most items automatically, known hazardous materials are recognized instantly by their labels (hash matching), and ambiguous items go to trained workers on a conveyor belt for a decision.",
    how: [
      "On upload, content is checked against **hash databases** of known illegal or banned content (perceptual hashes like PhotoDNA, PDQ).",
      "ML classifiers (text, image, video, audio, and multimodal LLMs) score content per policy category.",
      "High-confidence violations are removed automatically; uncertain items go to **prioritized review queues** by severity and reach.",
      "User reports and virality signals (how fast something spreads) raise priority.",
      "Decisions, appeals and reviewer labels feed back into training; policies are versioned and audited.",
    ],
    example: {
      title: "routing by confidence",
      lines: [
        "10M new posts/day. Classifier flags 2%: 200K posts.",
        "Score > 0.97 (60K) → auto-removed. 0.6–0.97 (140K) → human review, sorted by severity × expected views.",
        "With 2,000 reviewers doing 100 items/day, the queue clears daily while the highest-risk items are reviewed within minutes.",
      ],
    },
    terms: [
      ["Perceptual hash", "A fingerprint that matches visually similar images even after edits."],
      ["Classifier threshold", "Score above which content is auto-actioned."],
      ["Review queue", "Prioritized list of items awaiting human decisions."],
      ["Appeal", "A user's request to reconsider a moderation decision."],
      ["Policy taxonomy", "Structured categories of prohibited content."],
    ],
    mistakes: [
      "Fully automated removal for ambiguous categories, causing many false positives.",
      "FIFO review queues where viral harmful posts wait behind trivial ones.",
      "No appeal process or audit trail.",
    ],
    inPractice: [
      "Meta, YouTube and TikTok run hybrid ML + human moderation with tens of thousands of reviewers.",
      "OpenAI's moderation API, Google's Perspective API and Microsoft PhotoDNA are commonly used building blocks.",
    ],
    takeaways: [
      "Hash matching for known content, classifiers for new content.",
      "Route by confidence and severity × reach.",
      "Humans for ambiguity; appeals and audits for fairness.",
    ],
  },

  "ai-system-design/bot-detection": {
    intro: [
      "Bot detection separates automated traffic (scrapers, credential-stuffing bots, ticket scalpers, fake signups) from real humans. Bots can be a large share of internet traffic, and malicious ones steal data, abuse promotions and take over accounts.",
      "Detection works in layers: **network signals** (IP reputation, rate), **client signals** (browser fingerprint, JavaScript challenges), **behavioural signals** (mouse movement, typing rhythm, navigation patterns) and **ML models** that combine them into a risk score.",
    ],
    analogy:
      "It's like a nightclub bouncer. They check whether you're on a banned list (IP reputation), look at your ID (browser fingerprint), watch how you behave in the queue (behaviour) and, if unsure, ask a quick question only a real guest would answer (challenge).",
    how: [
      "At the edge (CDN/WAF), apply IP reputation, ASN/data-centre checks and rate limits.",
      "Collect client signals via a lightweight script: browser features, TLS fingerprint, headless-browser indicators.",
      "Record behavioural features per session: timing between actions, mouse/touch patterns, page sequences.",
      "An ML model scores each request or session; policies map scores to allow, challenge, rate-limit or block.",
      "Continuously retrain using labelled attacks and honeypots, since bot operators adapt quickly.",
    ],
    example: {
      title: "credential stuffing",
      lines: [
        "Attack: 2M login attempts/hour using leaked passwords, spread across 50K residential proxy IPs (40 per IP).",
        "Per-IP rate limits barely trigger. But all requests share one TLS fingerprint and identical, perfectly timed form submissions.",
        "The model flags the cluster; logins from it get challenged and the attack's success rate falls to near zero.",
      ],
    },
    terms: [
      ["Credential stuffing", "Trying leaked username/password pairs on many sites."],
      ["Browser fingerprint", "Combination of browser attributes that identifies a client."],
      ["Headless browser", "A browser without a UI, often used for automation."],
      ["Residential proxy", "Proxies using home IP addresses to look like real users."],
      ["Challenge", "An extra check (CAPTCHA, proof of work, OTP) for suspicious traffic."],
    ],
    mistakes: [
      "Relying only on IP blocking, which residential proxies defeat.",
      "CAPTCHAs for everyone, which hurts real users more than bots.",
      "Static rules that attackers learn and bypass quickly.",
    ],
    inPractice: [
      "Cloudflare Bot Management, Akamai, AWS WAF Bot Control and HUMAN provide bot detection services.",
      "Ticketing, retail and banking sites invest heavily in bot defences.",
    ],
    takeaways: [
      "Layer network, client and behavioural signals.",
      "ML scoring with graduated responses.",
      "Bots adapt, so detection must keep learning.",
    ],
  },

  "ai-system-design/feature-engineering-eval": {
    intro: [
      "**Features** are the input signals a model uses to make predictions, such as \"number of orders in the last 30 days\" or \"average watch time\". Feature engineering is designing, computing and serving these signals; it often matters more for model quality than the choice of algorithm.",
      "**Model evaluation** measures how well a model works: offline on historical data with the right metrics, and online through A/B tests on real users. Picking the wrong metric or leaking future data makes a model look great in testing and fail in production.",
    ],
    analogy:
      "Features are like the ingredients you give a chef; better ingredients usually matter more than a fancier recipe. Evaluation is the taste test, and it only counts if the tasters didn't peek at the answer sheet beforehand.",
    how: [
      "Brainstorm features from domain knowledge: counts, ratios, recency, aggregates over windows, embeddings and cross features.",
      "Compute them with **point-in-time correctness** for training, and serve the same definitions online (feature store).",
      "Split data by **time** (train on past, test on future) to mimic production and avoid leakage.",
      "Choose metrics that match the problem: AUC/precision/recall for classification, NDCG/recall@k for ranking, calibration for probabilities.",
      "Validate with an **A/B test** on business metrics; monitor feature drift and importance after launch.",
    ],
    example: {
      title: "data leakage",
      lines: [
        "Churn model includes the feature \"number of support tickets in the last 30 days\", computed at the end of the month.",
        "Offline AUC: 0.97. In production: 0.71. The feature included tickets filed **after** the prediction date (often cancellation requests).",
        "Fix: compute features only from data available at prediction time; AUC becomes a realistic 0.78 offline and holds in production.",
      ],
    },
    terms: [
      ["Feature", "A measurable input used by a model."],
      ["Data leakage", "Training data containing information unavailable at prediction time."],
      ["AUC", "Area under the ROC curve: how well a model ranks positives above negatives."],
      ["NDCG", "Ranking metric rewarding relevant items near the top."],
      ["Calibration", "Whether predicted probabilities match observed frequencies."],
      ["A/B test", "Randomized experiment comparing a new model against the current one."],
    ],
    mistakes: [
      "Random train/test splits for time-dependent problems.",
      "Optimizing an offline metric that doesn't correlate with business outcomes.",
      "Different feature code in training and serving.",
    ],
    inPractice: [
      "Feature stores (Feast, Tecton) and experimentation platforms are standard at Netflix, Uber and Airbnb.",
      "Kaggle winners famously gain more from feature engineering than from model tweaks.",
    ],
    takeaways: [
      "Good features beat clever algorithms.",
      "Split by time and avoid leakage.",
      "Offline metrics guide; A/B tests decide.",
    ],
  },

  "ai-system-design/ai-search-semantic": {
    intro: [
      "Semantic search finds results by **meaning** rather than exact keywords: searching \"cheap laptop for students\" also finds \"budget notebook for college\". AI-powered search combines semantic retrieval with classic keyword search, learned ranking and, increasingly, LLM-generated answers on top of results.",
      "The core challenge is combining **recall** (finding all relevant items) with **precision** (ranking the best ones first) at low latency, across text, images and structured filters.",
    ],
    analogy:
      "Keyword search is like a librarian who only finds books with the exact words you said. Semantic search is a librarian who understands what you mean and suggests related books even if you used different words.",
    how: [
      "**Query understanding:** spell correction, intent classification, entity extraction and query rewriting (sometimes with an LLM).",
      "**Retrieval:** BM25 keyword search and vector ANN search run in parallel; results are merged (e.g. reciprocal rank fusion).",
      "**Filtering:** apply structured filters (price, location, availability, permissions).",
      "**Ranking:** a learning-to-rank model or cross-encoder reorders the top results using relevance, popularity and personalization.",
      "**Answer generation (optional):** an LLM summarizes the top results with citations; logs of clicks feed back into ranking.",
    ],
    example: {
      title: "hybrid beats either alone",
      lines: [
        "Query: \"iPhone 15 case waterproof\".",
        "Keyword-only misses \"water-resistant cover for Apple 15\". Vector-only ranks generic waterproof bags highly and misses the exact model.",
        "Hybrid fusion returns exact-model waterproof cases first; offline NDCG@10 improves from 0.61 (vector) / 0.64 (keyword) to **0.72**.",
      ],
    },
    terms: [
      ["Semantic search", "Retrieving by meaning using embeddings."],
      ["Lexical search", "Retrieving by matching words (BM25)."],
      ["Reciprocal rank fusion", "Merging ranked lists by summing 1/(k + rank) scores."],
      ["Learning to rank", "Training models to order results using relevance labels or clicks."],
      ["Query rewriting", "Transforming queries (expanding, correcting) to improve retrieval."],
    ],
    mistakes: [
      "Replacing keyword search entirely with vectors.",
      "Ignoring filters and permissions until after ranking.",
      "Training rankers on raw clicks without correcting for position bias.",
    ],
    inPractice: [
      "Google, Amazon and Airbnb combine lexical, semantic and learned ranking.",
      "Perplexity and Google AI Overviews add LLM-generated answers over retrieved results.",
    ],
    takeaways: [
      "Hybrid retrieval: keywords + vectors.",
      "Rank with learned models and business signals.",
      "Generated answers must cite retrieved sources.",
    ],
  },
};

const aiFundamentalsGuides: Record<string, Guide> = {
  "ai-fundamentals/transformers": {
    intro: [
      "The **Transformer** is the neural network architecture behind modern LLMs like GPT, Claude and Gemini. Its key idea is **self-attention**: for every word (token), the model looks at all other tokens in the input and decides how much each one matters for understanding it.",
      "Before Transformers, language models read text one word at a time (RNNs), which was slow and forgot long-range context. Attention processes all tokens in parallel, which makes training on huge datasets with GPUs practical.",
    ],
    analogy:
      "Reading the sentence \"The animal didn't cross the street because **it** was too tired\", you instantly know \"it\" refers to the animal, not the street. Self-attention is the model's way of doing the same: each word looks around the sentence and focuses on the words that explain it.",
    how: [
      "Text is split into **tokens**, and each token becomes an **embedding** vector, plus position information.",
      "In each layer, every token creates a **query**, **key** and **value** vector. Attention scores = how well a token's query matches other tokens' keys.",
      "Each token's new representation is a weighted mix of the value vectors, using those scores (**multi-head** attention does this several ways in parallel).",
      "A feed-forward network then processes each token; dozens of these layers are stacked.",
      "For generation, a **decoder-only** model predicts the next token, appends it and repeats; masking stops tokens from seeing the future.",
    ],
    example: {
      title: "scale of a modern model",
      lines: [
        "A 7B-parameter model might have 32 layers, 32 attention heads and a 4,096-dimensional hidden size.",
        "Attention cost grows with the **square** of sequence length: 8K tokens means 64M token pairs per layer per head.",
        "That's why long-context models use optimizations like FlashAttention and grouped-query attention.",
      ],
    },
    terms: [
      ["Token", "A piece of text (word or sub-word) the model processes."],
      ["Self-attention", "Each token weighs all other tokens to build its representation."],
      ["Query / key / value", "Vectors used to compute attention weights and mix information."],
      ["Multi-head attention", "Several attention computations in parallel, capturing different relationships."],
      ["Decoder-only", "Architecture that generates text left to right, used by GPT-style models."],
      ["Context window", "Maximum number of tokens the model can attend to at once."],
    ],
    mistakes: [
      "Thinking LLMs \"look up\" facts; they predict tokens from learned patterns.",
      "Assuming longer context is free: compute and cost grow quickly.",
      "Confusing parameters (model size) with tokens (data/context length).",
    ],
    inPractice: [
      "The 2017 paper \"Attention Is All You Need\" introduced the Transformer; GPT, BERT, Claude, Gemini and Llama build on it.",
      "Vision Transformers and speech models apply the same idea to images and audio.",
    ],
    takeaways: [
      "Self-attention lets every token use context from every other token.",
      "Parallel processing made training huge models feasible.",
      "Attention cost grows quadratically with context length.",
    ],
  },

  "ai-fundamentals/embeddings-vectors": {
    intro: [
      "An **embedding** is a list of numbers (a vector) that represents the meaning of something: a word, sentence, image or product. Embedding models are trained so that similar things end up with similar vectors, close together in a high-dimensional space.",
      "Embeddings power semantic search, recommendations, clustering, deduplication and RAG. Comparing two items becomes simple math, usually **cosine similarity**.",
    ],
    analogy:
      "Imagine placing every movie on a map where comedies cluster in one region and horror in another, and romantic comedies sit between comedy and romance. An embedding is a movie's coordinates on that map, just with hundreds of dimensions instead of two.",
    how: [
      "An embedding model (e.g. a Transformer encoder) reads the input and outputs a fixed-length vector, say 768 or 1,536 numbers.",
      "Vectors are usually **normalized** so their length is 1.",
      "Similarity is computed with cosine similarity or dot product; higher means more similar.",
      "For search, embed all documents once, store them in a vector index, then embed each query and find nearest neighbours.",
      "Evaluate embedding models on your own data (retrieval recall), since general benchmarks may not reflect your domain.",
    ],
    example: {
      title: "cosine similarity",
      lines: [
        "sim(\"How do I reset my password?\", \"Forgot password steps\") ≈ **0.86**",
        "sim(\"How do I reset my password?\", \"Change billing address\") ≈ **0.41**",
        "No shared keywords in the first pair, yet the embedding captures that they mean the same thing.",
      ],
    },
    terms: [
      ["Embedding", "A dense vector representation of meaning."],
      ["Dimension", "The number of values in a vector, e.g. 1,024."],
      ["Cosine similarity", "Similarity based on the angle between two vectors (−1 to 1)."],
      ["Nearest neighbour search", "Finding the vectors closest to a query vector."],
      ["Multimodal embedding", "Embeddings that place text and images in the same space (e.g. CLIP)."],
    ],
    mistakes: [
      "Comparing vectors produced by different embedding models.",
      "Embedding huge documents as one vector, which blurs their meaning; chunk them first.",
      "Assuming high similarity means factual correctness or relevance for every task.",
    ],
    inPractice: [
      "OpenAI, Cohere, Voyage and open-source models (BGE, E5, Nomic) are common embedding providers.",
      "Spotify, Pinterest and Amazon use embeddings for recommendations and similar-item search.",
    ],
    takeaways: [
      "Embeddings turn meaning into geometry.",
      "Similar meaning → nearby vectors → cosine similarity.",
      "Use one model consistently and evaluate on your own data.",
    ],
  },

  "ai-fundamentals/prompt-context-engineering": {
    intro: [
      "**Prompt engineering** is writing instructions that get reliable results from an LLM. **Context engineering** is the broader discipline of deciding *what information* goes into the model's context window: instructions, examples, retrieved documents, conversation history, tool results and their order and format.",
      "Because LLMs only know what's in their training and their context, carefully assembled context is often the biggest lever for quality, more than switching to a bigger model.",
    ],
    analogy:
      "Briefing an LLM is like briefing a skilled contractor on their first day. A vague \"fix the website\" gets mediocre work. A clear goal, relevant documents, examples of what good looks like and constraints (\"don't touch the payment page\") get great work.",
    how: [
      "Write a clear **system prompt**: role, goal, audience, constraints, and output format.",
      "Add **few-shot examples** of ideal inputs and outputs for tricky formats or styles.",
      "Include only **relevant context**: retrieved passages, user data, tool results. Put key instructions where the model attends well (start or end).",
      "Ask for **structured output** (JSON schema) when software consumes the result; allow step-by-step reasoning for complex tasks.",
      "Manage long conversations by summarizing or trimming history; version prompts and test them with evals.",
    ],
    example: {
      title: "improving an extraction prompt",
      lines: [
        "v1: \"Extract the invoice details.\" → inconsistent field names, sometimes prose.",
        "v2: system prompt + JSON schema + 2 examples + \"use null if a field is missing\".",
        "On a 200-invoice eval set, valid-JSON rate rises from 81% to **99.5%** and field accuracy from 74% to 93%.",
      ],
    },
    terms: [
      ["System prompt", "Instructions that set the model's role, rules and format."],
      ["Few-shot prompting", "Including examples of desired input-output pairs."],
      ["Context window", "Total tokens the model can consider at once."],
      ["Structured output", "Constraining responses to a schema like JSON."],
      ["Chain of thought", "Letting the model reason step by step before answering."],
    ],
    mistakes: [
      "Stuffing the context with everything \"just in case\", which adds cost and distracts the model.",
      "Ambiguous or contradictory instructions.",
      "Changing prompts without regression tests.",
    ],
    inPractice: [
      "Anthropic, OpenAI and Google publish prompt engineering guides with similar principles.",
      "Coding agents and RAG products invest heavily in context assembly and compression.",
    ],
    takeaways: [
      "Clear instructions, examples and format.",
      "Curate context: relevant beats more.",
      "Version prompts and test them like code.",
    ],
  },

  "ai-fundamentals/training-alignment": {
    intro: [
      "LLMs are built in stages. **Pre-training** teaches a model to predict the next token over trillions of tokens of text, giving it broad knowledge and language skills. **Post-training** (instruction tuning and alignment) turns that raw model into a helpful, honest and safe assistant that follows instructions.",
      "Alignment techniques include **supervised fine-tuning (SFT)** on example conversations and **preference optimization** such as **RLHF** or **DPO**, where the model learns from comparisons of better and worse responses.",
    ],
    analogy:
      "Pre-training is like a student reading an entire library: they know a lot but don't know how to behave in a job. Post-training is workplace training: learning to answer clearly, follow instructions, admit uncertainty and refuse harmful requests.",
    how: [
      "**Pre-training:** a Transformer learns next-token prediction on massive, filtered datasets using thousands of GPUs for weeks.",
      "**SFT:** train on high-quality prompt-response examples written or checked by people.",
      "**Preference data:** humans (or AI with guidelines) compare pairs of responses and choose the better one.",
      "**RLHF:** train a reward model on preferences, then optimize the LLM to produce higher-reward responses. **DPO** optimizes on preferences directly without a separate reward model.",
      "**Safety training and evaluation:** red-teaming, refusal training for harmful requests and constitution/guideline-based feedback.",
    ],
    example: {
      title: "base model vs assistant",
      lines: [
        "Prompt: \"What's the capital of France?\"",
        "Base model might continue with another quiz question: \"What's the capital of Germany? What's the capital of…\"",
        "After SFT + preference tuning, the assistant answers: \"The capital of France is Paris.\"",
      ],
    },
    terms: [
      ["Pre-training", "Learning general language patterns via next-token prediction on huge datasets."],
      ["SFT", "Supervised fine-tuning on example conversations."],
      ["RLHF", "Reinforcement learning from human feedback."],
      ["DPO", "Direct preference optimization, a simpler alternative to RLHF."],
      ["Reward model", "A model that scores responses according to learned preferences."],
      ["Red-teaming", "Deliberately trying to make a model behave badly to find weaknesses."],
    ],
    mistakes: [
      "Assuming alignment makes models always correct; they still hallucinate.",
      "Thinking fine-tuning adds reliable new facts; it mainly shapes behaviour.",
      "Ignoring reward hacking: models can learn to please the grader rather than be right.",
    ],
    inPractice: [
      "InstructGPT popularized RLHF; Anthropic introduced Constitutional AI; many open models use DPO.",
      "All major labs combine SFT, preference tuning and safety evaluation before releases.",
    ],
    takeaways: [
      "Pre-training gives knowledge; post-training gives behaviour.",
      "Preference optimization teaches what \"better\" means.",
      "Alignment reduces, but doesn't eliminate, errors and risks.",
    ],
  },

  "ai-fundamentals/inference-optimization": {
    intro: [
      "Inference optimization makes running models faster and cheaper without significantly hurting quality. For LLMs, inference cost is dominated by GPU memory and memory bandwidth: every generated token requires reading all the model weights.",
      "The main techniques are **quantization** (smaller numbers), **KV caching**, **batching**, **speculative decoding**, **distillation** (smaller models) and **caching** of prompts or results.",
    ],
    analogy:
      "It's like optimizing a delivery business. Use smaller vans for small parcels (smaller models), pack more parcels per trip (batching), have a fast scout guess the route that the expert driver then confirms (speculative decoding), and don't re-pack items you've already packed (caching).",
    how: [
      "**Quantization:** store weights in 8-bit or 4-bit instead of 16-bit, cutting memory 2–4× with small quality loss.",
      "**KV cache + prefix caching:** reuse attention data for previous tokens and shared prompt prefixes.",
      "**Batching:** continuous batching to keep GPUs busy across many requests.",
      "**Speculative decoding:** a small draft model proposes several tokens; the big model verifies them in one pass, giving 2–3× speedups.",
      "**Model routing / distillation:** send easy requests to small, cheap models; distill large models into smaller task-specific ones.",
    ],
    example: {
      title: "quantizing a 70B model",
      lines: [
        "FP16: 70B × 2 bytes = **140 GB** → needs at least 2 × 80 GB GPUs.",
        "INT4: 70B × 0.5 bytes = **35 GB** → fits on one 80 GB GPU with room for KV cache.",
        "Typical quality drop: a point or two on benchmarks, often acceptable for the 4× memory saving.",
      ],
    },
    terms: [
      ["Quantization", "Representing weights/activations with fewer bits."],
      ["Speculative decoding", "Draft-then-verify generation to produce several tokens per big-model pass."],
      ["Distillation", "Training a small model to mimic a large one."],
      ["Prefix caching", "Reusing computed KV cache for repeated prompt beginnings."],
      ["Memory bandwidth bound", "Speed limited by how fast weights are read from memory, not compute."],
    ],
    mistakes: [
      "Quantizing aggressively without re-running task evals.",
      "Optimizing throughput while ignoring time-to-first-token for interactive users.",
      "Using the largest model for every request.",
    ],
    inPractice: [
      "llama.cpp, vLLM, TensorRT-LLM and ONNX Runtime implement these optimizations.",
      "Providers offer prompt caching discounts and small \"mini/flash/haiku\" models for cheap routing.",
    ],
    takeaways: [
      "LLM inference is memory-bound: smaller weights mean faster tokens.",
      "Batch, cache and speculate.",
      "Route easy requests to small models; always re-evaluate quality.",
    ],
  },

  "ai-fundamentals/agent-patterns": {
    intro: [
      "Agent patterns are reusable ways of structuring LLM applications that take multiple steps. They range from fixed **workflows** (chains, routing, parallelization) where code controls the steps, to autonomous **agents** where the model decides what to do next in a loop.",
      "The practical advice from teams building them: start with the simplest pattern that works, since a fixed workflow is easier to test and cheaper than a fully autonomous agent.",
    ],
    analogy:
      "A workflow is like an assembly line with fixed stations; an agent is like a craftsperson who decides their own next step. Assembly lines are predictable and cheap; craftspeople handle unusual jobs but need supervision.",
    how: [
      "**Prompt chaining:** break a task into fixed steps, each LLM call feeding the next (outline → draft → edit).",
      "**Routing:** classify the input and send it to a specialized prompt or model.",
      "**Parallelization:** run independent subtasks or several attempts in parallel and combine or vote.",
      "**Orchestrator-workers:** an LLM plans subtasks dynamically and delegates them to worker calls.",
      "**Evaluator-optimizer** and **ReAct agents:** generate, critique and refine; or loop through reasoning → tool call → observation until done.",
    ],
    example: {
      title: "choosing a pattern for support tickets",
      lines: [
        "Routing: classify into billing / technical / account (cheap small model).",
        "Billing → fixed chain: look up invoice → draft reply. Technical → ReAct agent with docs search and log tools.",
        "Result: 70% of tickets use cheap fixed flows; only complex ones pay for the agent loop.",
      ],
    },
    terms: [
      ["Workflow", "Predefined sequence of LLM and tool steps controlled by code."],
      ["Agent", "LLM that dynamically decides actions in a loop."],
      ["ReAct", "Pattern interleaving reasoning and actions (tool calls)."],
      ["Routing", "Choosing a path or model based on input classification."],
      ["Reflection", "Having the model critique and improve its own output."],
    ],
    mistakes: [
      "Building a fully autonomous agent when a three-step chain would do.",
      "No stopping criteria, so loops run until a timeout.",
      "Multi-agent systems where agents just pass messages without clear roles.",
    ],
    inPractice: [
      "Anthropic's \"Building effective agents\" guide describes these patterns; LangGraph and the Claude Agent SDK implement them.",
      "Coding assistants combine routing, tool loops and reflection.",
    ],
    takeaways: [
      "Start with workflows; add autonomy only when needed.",
      "Route cheap cases to simple paths.",
      "Always define stopping criteria and budgets.",
    ],
  },

  "ai-fundamentals/mcp-tool-use": {
    intro: [
      "**Tool use** (function calling) lets an LLM ask your code to run a function, such as searching a database, calling an API or reading a file, and then use the result in its answer. The model doesn't execute anything itself; it outputs a structured request, and your application runs it.",
      "The **Model Context Protocol (MCP)** is an open standard for connecting AI applications to tools and data sources. Instead of writing a custom integration for each app and each tool, a tool provider builds one **MCP server**, and any MCP-compatible client can use it.",
    ],
    analogy:
      "MCP is like USB-C for AI tools. Before USB, every device needed its own special cable. With one standard plug, any laptop works with any compatible device. With MCP, any AI app can plug into any MCP server.",
    how: [
      "You describe tools to the model with a name, description and **JSON schema** for arguments.",
      "The model decides to call a tool and returns `{name, arguments}`; your app validates the arguments and runs the function.",
      "The result goes back to the model as a tool result, and the model continues or answers.",
      "With MCP, an **MCP server** exposes tools, resources (data) and prompts; an **MCP client** in the host app discovers and calls them over stdio or HTTP.",
      "Security: authenticate servers, scope permissions, confirm risky actions with the user, and treat tool outputs as untrusted data (prompt injection risk).",
    ],
    example: {
      title: "a weather question",
      lines: [
        "User: \"Do I need an umbrella in Pune tomorrow?\"",
        "Model → tool call `get_forecast({city: \"Pune\", date: \"2026-12-02\"})` → app returns `{rain_probability: 0.7}`.",
        "Model: \"Yes, there's a 70% chance of rain tomorrow in Pune, so take an umbrella.\"",
      ],
    },
    terms: [
      ["Function calling", "The model outputs a structured request to invoke a defined function."],
      ["Tool schema", "JSON schema describing a tool's arguments."],
      ["MCP server", "A service exposing tools, resources and prompts via the Model Context Protocol."],
      ["MCP client / host", "The AI application that connects to MCP servers."],
      ["Tool result", "The output of a tool call, fed back into the model's context."],
    ],
    mistakes: [
      "Vague tool descriptions, so the model picks the wrong tool or arguments.",
      "Executing tool calls without validating arguments or permissions.",
      "Trusting instructions embedded in tool outputs (e.g. a web page telling the agent to email secrets).",
    ],
    inPractice: [
      "Anthropic introduced MCP in 2024; it's now supported by Claude, ChatGPT, VS Code, Cursor and many others.",
      "Companies publish MCP servers for GitHub, Slack, databases, Stripe and internal APIs.",
    ],
    takeaways: [
      "The model requests; your code executes.",
      "MCP standardizes tool and data integrations.",
      "Validate, scope permissions and treat tool output as untrusted.",
    ],
  },

  "ai-fundamentals/ml-fundamentals": {
    intro: [
      "Machine learning is teaching computers to make predictions from data instead of hand-written rules. In **supervised learning**, a model learns from labelled examples (emails marked spam/not spam); in **unsupervised learning**, it finds structure in unlabelled data (clusters of similar customers); **reinforcement learning** learns from rewards.",
      "Core ideas apply to every model, from linear regression to LLMs: training minimizes a **loss function**, models must **generalize** to unseen data, and you must watch for **overfitting**.",
    ],
    analogy:
      "Training a model is like a student practising with past exam papers. If they understand the concepts, they do well on new exams (generalization). If they memorize the answers to the practice papers, they fail the real exam (overfitting).",
    how: [
      "Collect data and split it into **training**, **validation** and **test** sets.",
      "Choose a model (linear model, decision trees, gradient boosting, neural network) and a **loss function** to minimize.",
      "Train by adjusting parameters to reduce loss on training data, often using **gradient descent**.",
      "Tune hyperparameters on the validation set; use **regularization**, more data or simpler models to fight overfitting.",
      "Evaluate once on the test set with suitable metrics, then deploy and monitor for drift.",
    ],
    example: {
      title: "spotting overfitting",
      lines: [
        "A deep decision tree: training accuracy **99%**, validation accuracy **71%** → overfitting (memorizing noise).",
        "Limit depth and use an ensemble (gradient boosting): training 89%, validation **86%**.",
        "Lower training score, but much better on new data, which is what matters.",
      ],
    },
    terms: [
      ["Supervised learning", "Learning from inputs paired with correct outputs (labels)."],
      ["Loss function", "Measures how wrong predictions are; training minimizes it."],
      ["Gradient descent", "Iteratively adjusting parameters in the direction that reduces loss."],
      ["Overfitting", "Performing well on training data but poorly on new data."],
      ["Regularization", "Techniques that discourage overly complex models."],
      ["Bias-variance trade-off", "Balancing underfitting (too simple) and overfitting (too complex)."],
    ],
    mistakes: [
      "Evaluating on training data.",
      "Tuning repeatedly on the test set until it's no longer an honest estimate.",
      "Using deep learning on small tabular datasets where gradient boosting does better.",
    ],
    inPractice: [
      "Gradient-boosted trees (XGBoost, LightGBM) dominate tabular problems like fraud and pricing.",
      "Neural networks dominate images, audio and language; scikit-learn and PyTorch are standard tools.",
    ],
    takeaways: [
      "Models learn by minimizing loss on training data.",
      "Generalization to unseen data is the real goal.",
      "Keep train, validation and test data separate.",
    ],
  },

  "ai-fundamentals/multimodal-genai": {
    intro: [
      "**Multimodal** models understand or generate more than one type of data: text, images, audio and video. Modern assistants can read a chart in a screenshot, describe a photo, transcribe speech, or generate images and video from text prompts.",
      "Generative image and video models mostly use **diffusion**, which learns to turn random noise into a picture step by step, while vision-language models connect an image encoder to an LLM so it can reason about what it sees.",
    ],
    analogy:
      "A diffusion model is like a sculptor who starts with a rough block of marble (random noise) and removes a little at a time, guided by a description, until a statue appears. A vision-language model is like a person who can look at a picture and talk about it.",
    how: [
      "**Vision-language models:** an image encoder (e.g. a Vision Transformer) turns image patches into embeddings that are fed into the LLM alongside text tokens.",
      "**Contrastive training (CLIP):** text and images are embedded into the same space so matching pairs are close, enabling image search by text.",
      "**Diffusion generation:** the model learns to predict and remove noise; at generation time it starts from noise and denoises over many steps guided by the text prompt.",
      "**Audio:** speech-to-text (e.g. Whisper) and text-to-speech models, or native audio models for real-time voice conversations.",
      "Production systems add safety filters, watermarking/provenance (C2PA) and content policies.",
    ],
    example: {
      title: "cost of an image in context",
      lines: [
        "A 1,024 × 1,024 image split into 32 × 32 = 1,024 patches might cost ~1,000+ tokens of context.",
        "A 20-page PDF of scanned images can therefore use tens of thousands of tokens.",
        "Downscaling images or extracting text first (OCR) can cut cost several times.",
      ],
    },
    terms: [
      ["Multimodal", "Handling several data types such as text, image and audio."],
      ["Vision Transformer (ViT)", "A Transformer that processes images as sequences of patches."],
      ["CLIP", "Model that embeds images and text in a shared space."],
      ["Diffusion model", "Generates data by iteratively denoising random noise."],
      ["Provenance / watermarking", "Signals that show content was AI-generated."],
    ],
    mistakes: [
      "Ignoring image token costs and latency.",
      "Trusting fine details (small text, counts) in images without verification.",
      "Generating images of real people or brands without policy checks.",
    ],
    inPractice: [
      "GPT, Claude and Gemini models accept images and documents; Gemini and GPT also handle audio/video.",
      "Midjourney, Stable Diffusion, Imagen and video models like Sora and Veo use diffusion-style generation.",
    ],
    takeaways: [
      "Images become tokens via patch embeddings.",
      "Diffusion generates by denoising step by step.",
      "Budget for multimodal token costs and add safety checks.",
    ],
  },

  "ai-fundamentals/ai-cost-latency": {
    intro: [
      "AI features can be expensive and slow compared to ordinary APIs. A single LLM call can cost cents and take seconds, and agents may make dozens of calls per task. Managing **cost** and **latency** is therefore a core design concern, not an afterthought.",
      "LLM cost is mostly driven by **tokens** (input + output, priced per million) and model size. Latency is driven by time-to-first-token, output length and the number of sequential calls.",
    ],
    analogy:
      "It's like running a taxi service: cost depends on distance (tokens) and vehicle type (model size). You don't send a luxury SUV for every short trip, you reuse routes you've already mapped (caching) and you don't make passengers wait for three taxis in a row when one would do.",
    how: [
      "**Measure:** log tokens, latency and cost per request, feature and customer.",
      "**Route:** use small, fast models for simple tasks; reserve large models for hard ones.",
      "**Trim tokens:** shorter prompts, fewer retrieved chunks, summarized history, concise output formats.",
      "**Cache:** provider prompt caching for long shared prefixes, response caching for repeated questions.",
      "**Reduce latency:** stream responses, run independent calls in parallel, use batch APIs for offline work (often ~50% cheaper).",
    ],
    example: {
      title: "monthly bill math",
      lines: [
        "1M requests/month × (3,000 input + 500 output tokens).",
        "Large model at $3 / $15 per million tokens: 3B × $3/M + 0.5B × $15/M = $9,000 + $7,500 = **$16,500/month**.",
        "Route 70% to a small model at $0.25 / $1.25, and cache the 2,000-token shared system prompt: bill drops to about **$5,000/month**.",
      ],
    },
    terms: [
      ["Input / output tokens", "Tokens sent to the model and generated by it, priced separately."],
      ["Prompt caching", "Provider feature that discounts repeated prompt prefixes."],
      ["Model routing", "Choosing a model per request based on difficulty or cost."],
      ["Batch API", "Asynchronous processing at lower cost for non-urgent jobs."],
      ["Unit economics", "Cost per request or user compared with revenue per user."],
    ],
    mistakes: [
      "Not tracking cost per feature until the invoice arrives.",
      "Huge contexts on every call \"just in case\".",
      "Sequential LLM calls that could run in parallel.",
    ],
    inPractice: [
      "Teams commonly cut LLM costs by 50–80% with routing, caching and prompt trimming.",
      "Providers offer cheaper small models, prompt caching discounts and batch APIs for exactly this reason.",
    ],
    takeaways: [
      "Tokens × price × calls = cost; measure all three.",
      "Route, trim and cache.",
      "Stream and parallelize for perceived latency.",
    ],
  },
};

export const aiGuides: Record<string, Guide> = { ...aiSystemDesignGuides, ...aiFundamentalsGuides };
