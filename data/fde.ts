import { Topic } from "@/lib/types";

/** Forward Deployed Engineer lessons: the customer side of shipping AI systems. Shown in the AI System Design track. */
export const fdeTopics: Topic[] = [
  {
    slug: "fde-role-interview",
    title: "The Forward Deployed Engineer (FDE): Role & Interview",
    level: "Core",
    minutes: 20,
    summary: "What a Forward Deployed Engineer does all day, how the job differs from a backend engineer, solutions architect or consultant, which interview rounds to expect, what each one is really testing, and how to turn backend experience into FDE stories.",
    tags: ["fde", "career", "interview", "customer"],
    diagram: `Customer problem ─► Discover ─► Scope v1 ─► Build in their environment ─► Pilot ─► Production ─► Hand over
                      ▲                                                          │
                      └────────── what you learned goes back to your product team ◄┘
You own the whole line, not one box.`,
    sections: [
      {
        h: "The job in one minute",
        items: [
          "A **Forward Deployed Engineer (FDE)** is a software engineer who works directly with one customer at a time and builds what that customer needs to get a real result from the product.",
          "You write production code, but in the customer's world: their data, their login system, their security rules, their deadlines.",
          "You are done when people at the customer **use it every day and a number they care about has moved**. A finished demo is not done.",
          "Palantir made the title well known. Today many AI companies hire FDEs, because getting a model to work in a demo is easy and getting it to work inside a large company is not.",
        ],
      },
      {
        h: "Why companies need FDEs",
        items: [
          "A product is built for many customers. A big customer has its own old systems, odd data and strict rules. Somebody has to close that gap.",
          "The customer knows the business but not the product. The product team knows the product but not the business. **The FDE is the one person who understands both.**",
          "Selling AI makes the gap wider: the same model can be excellent on clean test questions and poor on the customer's real documents.",
          "FDEs also bring back what they learn. If three customers need the same connector, it should become a product feature, not a third copy of custom code.",
        ],
      },
      {
        h: "What a week looks like",
        items: [
          "**Discovery:** sit with the people who do the work, watch them, and ask what is slow or painful.",
          "**Building:** connect to an API, clean data, write a retrieval pipeline, build a small screen, fix a failing login.",
          "**Unblocking:** chase a firewall rule, answer the security team's questions, get a test account.",
          "**Explaining:** show progress to engineers in the morning and to an executive in the afternoon, in different words.",
          "**Travel varies a lot.** When this lesson was written, one OpenAI FDE posting said up to 50% and one Palantir posting said up to 25%. Read the posting you're applying to.",
        ],
      },
      {
        h: "FDE vs similar roles",
        items: [
          "**Backend engineer:** builds one product for many customers. Judged on the product. An FDE builds for one customer and is judged on that customer's result.",
          "**Solutions architect:** designs and advises, often before the sale. The customer or a partner usually builds. An FDE builds it and stays until it works.",
          "**Consultant:** often delivers a recommendation or a project. An FDE delivers running software based on their own company's product.",
          "**Support engineer:** fixes problems in something that is already live. An FDE makes it live in the first place.",
          "Titles are not used consistently. Look at the duties: *who writes the production code, and who is responsible for the outcome?*",
        ],
      },
      {
        h: "The interview rounds",
        items: [
          "Companies rarely publish their exact process and it changes, so **ask your recruiter for the rounds**. These types come up most often in candidate reports and prep guides:",
          "**Decomposition or customer case:** a vague customer problem that you turn into a plan. This is the round that is most different from a normal software loop.",
          "**Practical coding:** parse messy data, call an API, fix a bug in code you didn't write. Usually closer to real work than to puzzles.",
          "**System or AI design:** often a RAG assistant or an agent, with the customer's limits added (private data, permissions, their cloud).",
          "**Behavioural:** difficult customers, unclear goals, saying no, a project that went wrong.",
          "Some companies add a **take-home project or a presentation**, where you explain your work to a pretend customer.",
        ],
      },
      {
        h: "What interviewers look for",
        items: [
          "**You ask before you build.** Good candidates spend the first minutes on users, data and success, not on drawing boxes.",
          "**You name one user and one decision.** 'An agent answering a card question' beats 'the support department'.",
          "**You cut scope well.** You can say what version one leaves out, and why that is safe.",
          "**You are honest about risk.** You say what might not work and how you'd find out in the first week.",
          "**You explain simply.** The same design, in one minute, to someone who doesn't write code.",
        ],
      },
      {
        h: "Turning backend experience into FDE stories",
        items: [
          "You probably already have the material: an integration with a difficult partner, a migration, an incident you explained to the business, a feature you scoped down to hit a date.",
          "Tell each story in this order: **the person with the problem, what you asked, what you left out, what you built, the number that changed, what you'd do differently.**",
          "Prepare six: an unclear request, a messy integration, a hard 'no', a failure, a tight deadline, and something reusable you left behind.",
          "Fill the gap honestly. If you've never built with LLMs, build one small RAG app with real documents and a test set, and talk about what broke.",
        ],
      },
      {
        h: "How to use this path",
        items: [
          "The next five lessons follow one deployment in order: **break down the problem → connect their systems → deploy in their environment → go from pilot to production → a full case study.**",
          "Each of those five has a playground, so you can make the classic mistakes here and not at a customer.",
          "The 'Forward Deployed Engineer' roadmap links these with the AI lessons you need, such as RAG, agents, evaluation and cost.",
        ],
      },
    ],
    tradeoffs: [
      ["FDE", "You like variety, customers and owning the outcome", "Travel, context switching, less time on one codebase"],
      ["Backend / product engineer", "You want depth in one system", "Further from the people who use it"],
      ["Solutions architect", "You like design and advising across many customers", "You often don't build the final system"],
      ["AI / ML engineer", "You want to go deep on models and evaluation", "Less say in the customer's problem"],
    ],
    questions: [
      "Explain what a Forward Deployed Engineer does to someone who isn't technical.",
      "How is an FDE different from a solutions architect?",
      "Why do AI companies in particular hire FDEs?",
      "When is an FDE's work on a project really finished?",
      "Tell me about a time you got a vague request. What did you ask first?",
      "Three customers ask for the same custom feature. What do you do?",
      "What would you do in your first week at a new customer?",
    ],
    staff: [
      "Measures success by the customer's result and daily use, not by features delivered.",
      "Turns repeated custom work into product features, and can show an example.",
      "Handles the executive, the security lead and the end user, and knows what each one needs to hear.",
      "Says no early and offers a smaller, safer alternative.",
    ],
  },
  {
    slug: "fde-problem-decomposition",
    title: "Breaking Down a Vague Customer Problem",
    level: "Core",
    minutes: 28,
    summary: "Go from 'we want AI for support' to a plan a small team can build in weeks: the questions to ask first, finding the one user and one decision that matter, checking the data, choosing between rules, a model and a person, cutting scope and agreeing on a number that means success.",
    tags: ["fde", "decomposition", "discovery", "scoping", "interview"],
    diagram: `"We want AI" ─► WHO has the problem? ─► WHAT do they do today? ─► WHAT does it cost?
        ─► WHAT data exists? ─► rules / model / person? ─► smallest useful v1 ─► one number + stop rule`,
    sections: [
      {
        h: "Why vague requests are normal",
        items: [
          "Customers describe a **solution** ('we want a chatbot') because that's what they've seen. Your job is to find the **problem** behind it.",
          "They're not hiding anything. The manager you're meeting may never have watched the work being done.",
          "Building the first thing they say is the most expensive mistake in this job. You can spend three months on a chatbot when the real problem was a search box that didn't work.",
          "In an interview, the vague sentence is the test. The interviewer is waiting to see whether you ask or start drawing.",
        ],
      },
      {
        h: "Six questions that open any problem",
        items: [
          "**1. Who** has this problem? Ask for a person, not a department. 'Priya, who answers 45 chats a day.'",
          "**2. What do they do today?** Ask them to show you the last real case, step by step.",
          "**3. What does it cost** in time, money or risk? If nobody can say, find a way to measure it.",
          "**4. What data exists,** where is it, who owns it, and can you see 20 real examples this week?",
          "**5. What happens if the answer is wrong?** A bad film suggestion and a bad loan decision need very different designs.",
          "**6. What would make you say this worked,** in eight weeks? Write the answer down in their words.",
          "Memory aid: **Who, Today, Cost, Data, Danger, Done.**",
        ],
      },
      {
        h: "Find one user and one decision",
        items: [
          "Every useful system helps **someone decide or do something**. Name both: 'A support agent decides which refund rule applies.'",
          "Map their steps and put minutes next to each one. The slowest or most error-prone step is usually where to start.",
          "Example: a 9-minute chat is 2 minutes reading, **4 minutes searching for the policy**, 2 minutes writing and 1 minute closing. Start with the search, not with a robot that writes everything.",
          "If you can't say who will do what differently on Monday morning, you haven't finished this step.",
        ],
      },
      {
        h: "Check the data before the design",
        items: [
          "Ask for **real examples, not a description**. 'It's all in SharePoint' can mean 300 clean pages or 40,000 files with four versions of each.",
          "Check five things: does it **exist**, can you get **access**, is it **correct**, is it **up to date**, are you **allowed** to use it?",
          "Look at 20 to 50 real cases by hand. An hour of reading will teach you more than a week of planning.",
          "If half the data turns out not to exist, say so at once and change the plan: use a smaller area where the data is good, or make collecting it version one.",
        ],
      },
      {
        h: "Rules, a model, or a person?",
        items: [
          "**Use rules** when the logic is clear and fixed: 'refunds over $500 need approval'. Rules are cheap, fast and easy to explain.",
          "**Use a model** when the input is messy language or images and a small number of mistakes can be handled: finding, summarising, sorting, drafting.",
          "**Keep a person** where a mistake is costly or can't be undone. The model prepares, the person decides.",
          "Most good first versions are a mix: a model finds the policy, a rule checks the limit, a person presses send.",
          "Saying 'this part doesn't need AI' in an interview is a strong signal, not a weak one.",
        ],
      },
      {
        h: "Cut it down to version one",
        items: [
          "Version one should be **small, real and useful**: real users, real data, one job, in 4 to 8 weeks.",
          "Cut in this order: fewer **topics** (refunds and cards only), fewer **users** (one team of 20), less **automation** (suggest, don't send).",
          "Don't cut the things that keep it safe: permissions, logging, a way to turn it off, and a way to report a bad answer.",
          "Write a **not in version one** list and agree on it. It prevents more arguments than any other page in the document.",
        ],
      },
      {
        h: "Agree on success, and on when to stop",
        items: [
          "Choose **one main number** the customer already cares about, such as average handling time.",
          "Add **one guard number** that must not get worse, such as the share of customers who contact you again.",
          "Measure the **starting point before you build**. Without it, nobody can prove that anything improved.",
          "Write a stop rule: 'If agents use fewer than 3 in 10 suggestions after four weeks, we stop and look again.' It shows confidence, and it protects both sides.",
        ],
      },
      {
        h: "Running the interview round",
        items: [
          "A simple split for 60 minutes: **12 asking, 8 summarising and choosing the user, 20 on the plan and data, 10 on risks and the measure, 10 for changes and questions.**",
          "Say your summary out loud: 'So the problem is that agents lose four minutes a chat finding policy. Did I get that right?'",
          "The interviewer may change something halfway: the data is missing, the budget is halved, legal says no. **Say what changes and what stays the same.** Don't defend the old plan.",
          "Finish with the first week: which people you'd meet, which 20 examples you'd read, and what you'd show them on Friday.",
        ],
      },
    ],
    tradeoffs: [
      ["Suggest to a person", "Mistakes matter, trust is new", "Saves less time than full automation"],
      ["Full automation", "Low risk, easy to undo, measured quality", "Mistakes reach customers directly"],
      ["Rules only", "Clear, stable logic", "Breaks on messy input; rules pile up"],
      ["Narrow topic, high quality", "First version, winning trust", "Looks small to executives"],
      ["Wide topic, average quality", "Rarely right for version one", "Early bad answers put people off for months"],
    ],
    questions: [
      "A bank says: 'We want AI for customer support.' What are your first five questions?",
      "How do you find the one step worth improving first?",
      "The customer says the data is 'all in SharePoint'. What do you do next?",
      "When would you tell a customer not to use AI?",
      "Halfway through, you learn that half the data doesn't exist. What changes?",
      "What is a guard number, and why do you need one next to the main number?",
      "Design a system to reduce flight delays at an airport. Start with questions.",
      "What belongs on the 'not in version one' list?",
    ],
    staff: [
      "Restates the problem in one sentence that the customer agrees with before proposing anything.",
      "Separates what is known, what is assumed and what must be tested in week one.",
      "Offers two scopes with a clear recommendation, not one plan to accept or refuse.",
      "Puts a stop rule in the plan and treats stopping early as a good result.",
    ],
  },
  {
    slug: "fde-enterprise-integration",
    title: "Connecting to Messy Enterprise Systems",
    level: "Advanced",
    minutes: 30,
    summary: "Get data out of a customer's real systems and keep it correct: finding the source of truth, old APIs and rate limits, single sign-on and expiring tokens, incremental sync that doesn't miss changes, deletes, copying permissions safely, bad data, and noticing when it silently stops.",
    tags: ["fde", "integration", "sync", "sso", "permissions", "data-quality"],
    diagram: `Customer systems (CRM · SharePoint · ticketing · old DB)
   │  read-only account, their rate limit
   ▼
Connector ─► checkpoint ─► validate / clean ─► your store + index (content + who may see it)
   │                          └─► rejected rows + reason
   └─ daily reconcile: compare ids, fix misses, remove deleted     Freshness alert: 'last good sync > 30 min'
User ─► SSO login ─► query ─► permission check ─► answer`,
    sections: [
      {
        h: "What makes enterprise systems messy",
        items: [
          "A large company has many systems, bought over 20 years. The same customer can exist in four of them with four spellings.",
          "Documentation is old, the person who built it has left, and the test system doesn't look like production.",
          "You're a **guest**. You can't change their schema, and if you overload their system, you break their business.",
          "Expect integration to take longer than the AI part. Plan for it and say so on day one.",
        ],
      },
      {
        h: "Start with the source of truth",
        items: [
          "For each piece of data ask: **which system wins when two disagree?** Get a named owner to answer, and write it down.",
          "Get a **read-only** account first. It's faster to approve, and you can't damage anything.",
          "Choose the simplest access that works, in this order: **official API → database read replica or change feed → scheduled file export → reading the screen** (last choice, breaks often).",
          "A nightly CSV file isn't embarrassing. For data that changes once a day, it's the right answer.",
        ],
      },
      {
        h: "Login and access: SSO and tokens",
        items: [
          "Company users log in through **single sign-on (SSO)**, usually with **SAML** or **OpenID Connect (OIDC)**. Your app never sees their password.",
          "**SCIM** is the common standard for creating and removing accounts automatically. It matters when someone leaves the company.",
          "Your connector uses a **service account**. Ask for the smallest set of rights, and keep its secret in a secret manager, not in a config file.",
          "**Access tokens expire,** often within about an hour. Refresh before they expire, and handle the refresh itself failing, because someone can revoke it or change a password policy.",
          "A sync that dies of an expired token usually dies **quietly**. That's why the last section is about alerts.",
        ],
      },
      {
        h: "Sync changes without missing any",
        items: [
          "First load everything once (**backfill**). Then fetch only what changed since the last run (**incremental sync**), using a saved **checkpoint**.",
          "Save the checkpoint only **after** the data is safely stored. If you crash, you repeat some work but lose nothing.",
          "Repeating must be safe, so write with **upserts** keyed by the source id.",
          "The classic bug: asking for `updated_at > last_run`. A record saved a few seconds late, or a clock that is slightly off, is skipped **forever**. Re-read a small **overlap window**, for example the last 5 minutes, each time.",
          "**Webhooks** are faster than polling, but messages get lost. Use them for speed and keep a slower check for correctness.",
        ],
      },
      {
        h: "Deletes and reconciliation",
        items: [
          "A deleted record doesn't appear in a list of changes. If you only ask 'what's new?', it stays in your copy as a **ghost**.",
          "Ghosts are worse than missing data. Your assistant will confidently quote a policy that was withdrawn last year.",
          "Run a **reconcile** job every night: list all ids at the source, compare with yours, remove the extra ones and fetch the missing ones.",
          "It also repairs anything the incremental sync missed. Log how many it fixed: if that number grows, your sync has a bug.",
          "Add a brake: if reconcile wants to remove more than, say, 5% of everything, **stop and ask a person**. The source may simply have returned a half-empty list.",
        ],
      },
      {
        h: "Permissions: the mistake that ends projects",
        items: [
          "If a person can't open a document in the source system, they must **never** see it in your answers, not even as a summary.",
          "Store who may see each document next to its content, and filter **before** the text reaches the model. Telling the model to 'not reveal secrets' is not access control.",
          "Permission changes often don't update the document's modified time, so a normal sync misses them. Sync permissions separately and often, or **check with the source at query time** for sensitive data.",
          "Test with two real accounts: one with access and one without. Do this in front of the customer's security team. It builds trust quickly.",
        ],
      },
      {
        h: "Bad data and rate limits",
        items: [
          "Validate each record. Put the bad ones aside **with a reason** and carry on, so one broken row doesn't stop 2 million good ones.",
          "Show the customer the list. '312 products have no price' is useful to them, and fixing it is often their job, not yours.",
          "Their API has a **rate limit shared with their own apps**. Use a part of it, slow down on `429`, and run big loads at night.",
          "Do the sum early: 2 million records, 200 per page and 5 calls a second is 10,000 calls, about **33 minutes**. If you need one extra call per record, it's 2 million calls, or more than **4 days**. That can change the whole design.",
        ],
      },
      {
        h: "Know when it stops working",
        items: [
          "Alert on **freshness**: 'the last successful sync was more than 30 minutes ago'. It catches every cause, including ones you didn't think of.",
          "Also watch: records per run (a sudden zero is suspicious), rejected rows, reconcile fixes and login errors.",
          "Show 'Data as of 10:42' in the product. Users forgive old data when they can see that it's old.",
          "Write a one-page runbook: how to check it, how to restart it, how to replace the secret, and who to call on their side.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// Incremental sync that can crash at any point without losing changes.
const OVERLAP_MS = 5 * 60_000;                     // re-read the last 5 minutes every run

async function syncOnce(src: Source, store: Store) {
  const started = new Date();
  const since = new Date((await store.checkpoint()).getTime() - OVERLAP_MS);

  for await (const page of src.changedSince(since)) {       // handles paging, 429 and token refresh
    const good: Doc[] = [], bad: Rejected[] = [];
    for (const row of page) {
      const r = validate(row);
      if (r.ok) good.push({ ...r.doc, allowed: await src.permissions(row.id) });
      else bad.push({ id: row.id, reason: r.reason });      // set aside, don't stop
    }
    await store.upsert(good);                               // keyed by source id, so repeats are safe
    await store.reject(bad);
  }
  await store.saveCheckpoint(started);                      // only after everything is stored
  metrics.gauge("sync.last_success", Date.now());           // alert when this gets old
}

// Nightly: finds deletes and anything the sync above missed.
async function reconcile(src: Source, store: Store) {
  const theirs = new Set(await src.allIds());
  const ours = new Set(await store.allIds());
  const ghosts = [...ours].filter((id) => !theirs.has(id));
  const missing = [...theirs].filter((id) => !ours.has(id));
  if (ghosts.length > ours.size * 0.05) throw new Error("Too many deletes. Ask a person before continuing.");
  await store.remove(ghosts);
  await store.fetchAndUpsert(missing);
  metrics.count("reconcile.fixed", ghosts.length + missing.length);
}`,
    },
    tradeoffs: [
      ["Polling with a checkpoint", "Most systems, minutes of delay are fine", "Misses deletes; uses API quota"],
      ["Webhooks", "You need changes in seconds", "Lost messages; needs an endpoint they can reach"],
      ["Change data capture (CDC)", "You can read the database log; high volume", "Needs DBA approval; tied to their schema"],
      ["Nightly file export", "Old systems, data changes daily", "Up to a day old"],
      ["Copy permissions", "Fast filtering at large scale", "Out of date between syncs"],
      ["Check permission at query time", "Sensitive data, small result sets", "Slower; depends on the source being up"],
    ],
    questions: [
      "Why can `updated_at > last_run` miss records for ever, and how do you fix it?",
      "Your assistant quotes a policy that was deleted last month. What went wrong?",
      "How do you make sure users never see documents they can't open in the source system?",
      "The connector stopped at 3 a.m. and nobody noticed for two days. What do you add?",
      "2 million records, 200 per page, 5 requests a second. How long is the first load?",
      "The customer's own CRM slows down when your sync runs. What do you do?",
      "When would you choose a nightly file over an API?",
      "Two systems have different addresses for the same person. Which one do you use?",
    ],
    staff: [
      "Asks who owns each system and who decides when data conflicts, before writing a connector.",
      "Treats permissions as part of the data model, and proves it with a two-account test.",
      "Designs every sync to be repeatable, with a reconcile job and a freshness alert from the first version.",
      "Works out load time and API quota on paper before promising a date.",
    ],
  },
  {
    slug: "fde-customer-environment",
    title: "Deploying in the Customer's Environment",
    level: "Advanced",
    minutes: 28,
    summary: "Ship into someone else's network: SaaS, the customer's own cloud, on-premise and air-gapped setups compared, where the data and the model may run, passing the security review, outbound-only connections, company proxies, offline updates, and supporting a system you can't log in to.",
    tags: ["fde", "deployment", "security", "on-prem", "air-gapped", "data-residency"],
    diagram: `Easier to run ◄──────────────────────────────────────────────► More customer control
 SaaS          Customer's cloud (VPC)        On-premise          Air-gapped (no internet)
 your cloud    their account, your software  their servers       signed files carried in
Model:  public API │ model service in their cloud │ open-weight model on their GPUs`,
    sections: [
      {
        h: "Four places your software can run",
        items: [
          "**SaaS:** you host it. Fastest to start and easiest to update. The customer's data comes to you.",
          "**Customer's cloud:** your software runs in their AWS, Azure or Google Cloud account. Data stays in their account and they control the network.",
          "**On-premise:** their own servers. You get fixed hardware, slower changes and their operations team.",
          "**Air-gapped:** no internet connection at all. Common in defence and some critical infrastructure. Everything arrives as a file that somebody has checked.",
          "Going from left to right, the customer gains control, and **every install, update and bug fix becomes slower for you**.",
        ],
      },
      {
        h: "Ask these before you design",
        items: [
          "**May the data leave** your network, your country, your cloud account? Which data exactly?",
          "**Can the system reach the internet?** Directly, through a proxy, or not at all?",
          "**Which cloud and region** do you use, and which services are already approved?",
          "**Who installs and who runs it** at 2 a.m.? Do they know Kubernetes, or would one virtual machine be kinder?",
          "**What does your security review need,** and how long does it normally take?",
          "One 'no' here can change the whole design, so ask in week one, not in week six.",
        ],
      },
      {
        h: "Where the model runs",
        items: [
          "**Public model API:** best models and no servers to run. Text leaves the customer's network, so it needs approval and a contract that covers how data is kept and used.",
          "**Model service in their cloud,** such as Amazon Bedrock, Google Vertex AI or Azure's AI services: calls go through their own cloud account and existing contract. Often the easiest one to get approved.",
          "**Open-weight model on their GPUs:** nothing leaves the building. You now own GPU capacity, updates and a model that may be weaker.",
          "GPU memory check: a 70-billion-parameter model at 16-bit needs about **140 GB for its weights alone**. At 4-bit it's about 35 GB, plus memory for each conversation.",
          "Put model calls behind **one small interface** of your own. Then changing the model is a setting, not a rewrite.",
        ],
      },
      {
        h: "Passing the security review",
        items: [
          "The security team isn't your enemy. They're asking what happens to them if you get it wrong.",
          "Prepare a pack: a **data flow diagram** (what goes where, and is it encrypted), the list of data you store and for how long, who has access, how you log, and which other companies touch the data.",
          "Expect requests for a **SOC 2 or ISO 27001 report**, a penetration test summary and a data processing agreement.",
          "For AI, be ready for: Is our data used to train models? Can one user see another user's data? What stops prompt injection from a document?",
          "**Start on day one and run it alongside the build.** Reviews often take weeks, and it's the most common reason that a finished project sits still.",
        ],
      },
      {
        h: "Networks: ask for outbound only",
        items: [
          "Most companies refuse to open a door **into** their network. Many allow a connection **out** to a known address.",
          "So install a small **agent** on their side. It connects out over HTTPS, asks for work and sends back results. No firewall opening is needed.",
          "Inside a cloud, use **private connections** (for example AWS PrivateLink) so that traffic doesn't cross the public internet.",
          "Give them the exact list: host names, port 443, direction and the reason. A clear one-page request gets approved. 'We need internet access' doesn't.",
        ],
      },
      {
        h: "The company proxy problem",
        items: [
          "Many companies send all web traffic through a **proxy that opens and re-encrypts it** to look for threats. This is called TLS inspection.",
          "Your app then sees a certificate signed by the **company's own authority**, doesn't trust it, and fails with an error such as `unable to verify the first certificate`.",
          "The right fix is to **add the company's root certificate** to your app's trust list. Support this as a setting from the start.",
          "The wrong fix is to turn certificate checks off. It works in five minutes, and it lets anyone on the path read the traffic.",
          "Streaming answers may also arrive all at once, because the proxy waits for the whole response. Test streaming on their network early.",
        ],
      },
      {
        h: "Installing with no internet",
        items: [
          "Your app can't download packages, container images or models. **Everything must be inside one bundle**, including the things you forgot about, such as fonts and licence checks.",
          "Ship: container images, model files, database migrations, checksums, a **signature** so they can prove it's yours, and a list of components (SBOM) for their security scan.",
          "Test the bundle on a machine with its **network cable unplugged**. It's the only honest test.",
          "Updates are rare, maybe every quarter, so each one must work from **any older version** and must be easy to undo.",
        ],
      },
      {
        h: "Supporting what you can't see",
        items: [
          "You often can't log in, and the customer can't send you their data. Plan for this before the first incident.",
          "Build a **support bundle**: one command that collects versions, settings, health checks and logs, with personal data removed. The customer looks at it first and then sends it.",
          "Write error messages that say **what to do**: 'Can't reach the model service on port 443. Check the proxy setting.'",
          "Keep one codebase with settings, not a copy per customer. With ten customers on ten versions, every fix is ten jobs.",
          "Leave a runbook that their team has **actually practised with** while you were still there.",
        ],
      },
    ],
    code: {
      lang: "yaml",
      src: `# One settings file per customer. Same software everywhere.
deployment: customer-cloud        # saas | customer-cloud | on-prem | air-gapped
region: eu-central-1              # data and model calls stay here

model:
  provider: customer-cloud        # public-api | customer-cloud | self-hosted
  endpoint: https://models.internal.example
  fallback: none                  # never fall back to a service outside the approved region

network:
  direction: outbound-only        # the agent calls out; nothing calls in
  proxy: http://proxy.corp.example:8080
  extraCaCert: /etc/app/corp-root-ca.pem     # trust the company proxy; never disable TLS checks

updates:
  source: bundle                  # registry | bundle
  verifySignature: true

support:
  remoteAccess: false
  bundle: { redact: [email, name, accountNumber], includeLogsHours: 24 }`,
    },
    tradeoffs: [
      ["SaaS", "Data may leave; speed matters most", "Longer security review; hard no for some customers"],
      ["Customer's cloud", "Data must stay in their account", "You depend on their cloud team and quotas"],
      ["On-premise", "Rules or existing hardware demand it", "Fixed capacity, slow updates, harder debugging"],
      ["Air-gapped", "No internet is allowed", "Everything is a bundle; updates are rare"],
      ["Public model API", "Best quality, approval is possible", "Text leaves the network"],
      ["Self-hosted open-weight model", "Nothing may leave", "You run GPUs; the model may be weaker"],
    ],
    questions: [
      "Compare SaaS, customer cloud, on-premise and air-gapped for a hospital.",
      "What would you put in a security review pack for an AI assistant?",
      "The customer won't open any inbound port. How does your system connect?",
      "Calls fail with a certificate error only inside the customer's network. Why, and what's the right fix?",
      "How do you ship an update to a site with no internet?",
      "There's a bug at a customer you can't log in to. How do you debug it?",
      "Data must stay in Germany. What does that change in your design?",
      "How do you avoid having a separate codebase for each customer?",
    ],
    staff: [
      "Asks where data and the model may run in week one, and designs from the strictest answer.",
      "Runs the security review in parallel with the build and brings the data flow diagram unasked.",
      "Keeps one codebase with settings, and pushes back on per-customer forks.",
      "Designs for the day something breaks and nobody can log in: support bundles, clear errors, practised runbooks.",
    ],
  },
  {
    slug: "fde-pilot-to-production",
    title: "From Pilot to Production",
    level: "Advanced",
    minutes: 30,
    summary: "Why AI pilots impress in the demo and then stall, and how to avoid it: test sets built from real cases, quality gates, rolling out in stages, putting the tool where people already work, earning trust, handling content and model changes, watching live quality, and handing over so it keeps running after you leave.",
    tags: ["fde", "pilot", "evaluation", "rollout", "adoption", "handover"],
    diagram: `Baseline ─► Pilot (20 users) ─► 10% ─► 50% ─► 100% ─► Handover
              │        each arrow is a gate: quality ≥ target AND guard number OK
              └─ real cases ─► test set ─► fix ─► run again on every change (prompt, model, content)`,
    sections: [
      {
        h: "Why good pilots stall",
        items: [
          "**The demo used easy questions.** Real users ask unclear ones, with typos, about the one policy nobody wrote down.",
          "**No starting number.** After eight weeks, nobody can say whether it helped.",
          "**It lives in a separate tab.** People are busy, so they go back to what they know.",
          "**Nobody owns it afterwards.** The FDE leaves, a policy changes, the answers go wrong and trust is gone.",
          "None of these is about the model. All of them can be planned for before the pilot starts.",
        ],
      },
      {
        h: "Build a test set from real cases",
        items: [
          "Collect **100 to 200 real questions** from past tickets, including the ugly ones. Have the customer's experts write or approve the right answers.",
          "Mix them on purpose: common questions, rare but risky ones, ones with **no answer** (it should say 'I don't know'), and ones where the user **isn't allowed** to see the answer.",
          "Decide what counts as right: correct facts, the right source, nothing invented.",
          "Small test sets are noisy. If 90% of 50 questions pass, the true score is roughly between 82% and 98%. With 200 questions, it's roughly 86% to 94%.",
          "Add every bad answer that users report to the test set. That way the same mistake can't quietly come back.",
        ],
      },
      {
        h: "Gates: decide before you see the result",
        items: [
          "Agree on the bar **in advance**: 'We move to 10% when 85% of real cases pass and there are zero permission leaks.'",
          "Some failures are **never acceptable**, whatever the average is: showing another customer's data, or giving illegal advice.",
          "Run the tests automatically on **every change**: a new prompt, a new model, a new document parser.",
          "A gate also protects you. When an executive wants to launch early, the conversation is about the agreed number, not about your opinion.",
        ],
      },
      {
        h: "Roll out in stages",
        items: [
          "**Shadow:** it runs on real cases, but nobody sees the answers. You compare them with what people really did.",
          "**Pilot:** about 20 users. Include one or two sceptics, not only fans. Talk to them every day.",
          "**10% → 50% → 100%:** stay at each step for some days, watch the numbers, and be ready to step back.",
          "Compare with a **similar group that doesn't have the tool**, in the same weeks. Otherwise a quiet month looks like a success.",
          "Have an **off switch** that the customer can use without calling you.",
        ],
      },
      {
        h: "Get people to use it",
        items: [
          "Put it **inside the tool they already use**. An extra tab or an extra login loses most people.",
          "Show the **source** next to each answer, so that checking takes seconds. People trust what they can check.",
          "Trust is slow to win and quick to lose. A few bad answers in week one can cost you months, which is why you start narrow and good.",
          "Find a **champion**: a respected person in the team who helps others. They're worth more than any training video.",
          "Talk openly about jobs. If people think it will replace them, they'll find reasons not to use it.",
        ],
      },
      {
        h: "Watch quality after launch",
        items: [
          "The world changes while your prompt stays the same: **policies get updated, products launch, users ask new things.**",
          "Look at live signals every day: suggestions used, edited or ignored, thumbs down, 'no answer' rate, time to answer, cost per case.",
          "Read **20 random real cases a week** yourself. Dashboards won't show you a polite answer that is wrong.",
          "**Model updates change behaviour.** Fix the exact model version, test the new one on your set, then switch.",
          "When quality drops, step back a stage first and investigate second.",
        ],
      },
      {
        h: "Prove the value",
        items: [
          "Do it in the customer's units: minutes, money, fewer mistakes. 'Retrieval improved by 12%' means nothing to them.",
          "Example: 18,000 chats a day × 1.5 minutes saved is 27,000 minutes, or **450 hours a day**.",
          "Take off the costs: model usage, running it, and time spent checking suggestions.",
          "Be careful with claims. Saved minutes become money only if the team handles more work or the queue gets shorter. Say which one it is.",
        ],
      },
      {
        h: "Hand it over so it survives",
        items: [
          "Start on day one: **build with one or two of their engineers**, not for them.",
          "Name an owner for each part: the **service**, the **content** and the **test set**. Content is the one everybody forgets.",
          "Hand over a runbook, a dashboard, the tests in their pipeline and a list of known limits.",
          "Do a **practice week**: they run it, and you only watch. What they ask you is what's missing from the runbook.",
          "Then write down what should become part of your product, so that the next customer starts further ahead.",
        ],
      },
    ],
    code: {
      lang: "ts",
      src: `// A release gate agreed with the customer before the pilot. Runs on every prompt, model or content change.
const GATE = { passRate: 0.85, maxLeaks: 0, maxP95Ms: 4000 };

async function canRelease(candidate: Assistant, cases: Case[]) {
  const results = await Promise.all(cases.map(async (c) => {
    const a = await candidate.answer(c.question, { user: c.user });
    return {
      id: c.id,
      leak: a.sources.some((s) => !c.user.canRead(s)),              // never acceptable
      pass: c.expect === "no-answer" ? a.declined : await judge(a, c),  // facts + right source
      ms: a.ms,
    };
  }));

  const passRate = results.filter((r) => r.pass).length / results.length;
  const leaks = results.filter((r) => r.leak).length;
  const p95 = percentile(results.map((r) => r.ms), 95);

  return {
    ok: passRate >= GATE.passRate && leaks <= GATE.maxLeaks && p95 <= GATE.maxP95Ms,
    passRate, leaks, p95,
    failed: results.filter((r) => !r.pass || r.leak).map((r) => r.id),   // read these by hand
  };
}`,
    },
    tradeoffs: [
      ["Shadow mode first", "Mistakes are costly; no baseline yet", "Takes extra weeks; no user feedback"],
      ["Small pilot, then stages", "Almost always", "Slower than the executive wants"],
      ["Launch to everyone at once", "Very low risk, easy to undo", "One bad week loses everybody's trust"],
      ["LLM as judge", "Many cases, frequent changes", "Must be checked against human ratings"],
      ["Expert review", "High-risk answers, setting the standard", "Slow and expensive; experts are busy"],
    ],
    questions: [
      "The demo was great, but usage is 8% after a month. What do you check first?",
      "How would you build a test set for a support assistant? What kinds of cases go in?",
      "An executive wants to launch to everyone next week. The pass rate is 74%. What do you say?",
      "How do you prove that the tool helped, and not just that the month was quiet?",
      "The model provider releases a better model. How do you switch safely?",
      "Answers were good in March and bad in June, with no code changes. Why?",
      "What do you hand over before you leave, and to whom?",
      "90% of 50 test cases pass. How sure are you?",
    ],
    staff: [
      "Gets the baseline and the gate agreed in writing before the pilot starts.",
      "Treats adoption as an engineering problem: where it lives, how fast it is, how easy it is to check.",
      "Names a content owner, because stale content is the most common way a good assistant goes bad.",
      "Plans to leave: their engineers have run it alone before the last day.",
    ],
  },
  {
    slug: "fde-case-bank-assistant",
    title: "FDE Case Study: A Support Assistant for a Bank",
    level: "Staff+",
    minutes: 35,
    summary: "One full deployment from first meeting to handover, at a made-up bank: discovery, a baseline, a small version one, the architecture with permissions and rules, cost and capacity numbers, a pilot that goes wrong and is fixed, staged rollout, and how to present all of it in an interview.",
    tags: ["fde", "case-study", "rag", "banking", "interview"],
    diagram: `Agent desktop (existing tool)
   │ customer's message + agent's login
   ▼
Assistant API ─► permission filter ─► hybrid search over approved policies ─► rerank ─► LLM (bank's cloud, EU)
   │                                                                                     │
   ├─► rules: limits, forbidden topics ◄─────────────── draft + sources ◄────────────────┘
   ▼
Agent reads, edits, sends ─► feedback ─► test set
Policy system ─► nightly + on-change sync ─► index        Everything is logged for audit`,
    sections: [
      {
        h: "The request",
        items: [
          "**Harbor Bank is invented for this lesson,** and so are its numbers. They're chosen to be realistic enough to practise with.",
          "The head of support says: **'We want an AI chatbot, like the one our competitor has. Can it be live in three months?'**",
          "What we know so far: 400 agents, about 18,000 chats a day, an average of 9 minutes each, and customers in the EU.",
          "Pause here and write down your first five questions. Then compare them with the next step.",
        ],
      },
      {
        h: "Week 1: discovery",
        items: [
          "You sit next to three agents for a morning. A typical 9-minute chat: 2 minutes reading, **4 minutes searching for the right policy**, 2 writing, 1 closing.",
          "Policies live in a document system with 6,000 files. About 1,900 are current. **The rest are old versions that still show up in search.**",
          "New agents ask colleagues instead of searching. Nobody had told the head of support.",
          "Compliance is clear: **no automatic answers to customers in the first version**, every answer must be traceable, and data stays in the EU.",
          "So the real problem is: *agents lose four minutes a chat finding the right policy, and sometimes find an old one.* The head of support agrees with that sentence.",
        ],
      },
      {
        h: "Version one and the number",
        items: [
          "**Version one:** inside the existing agent desktop, show the relevant policy and a draft reply with sources. The agent reads it, edits it and sends it.",
          "**Topics:** cards and refunds only, which are 40% of chats. **Users:** one team of 20.",
          "**Main number:** handling time from 9 to 7.5 minutes. **Guard number:** customers who contact the bank again within 7 days must not go up.",
          "**Not in version one:** talking directly to customers, loans, phone calls, changing anything in an account.",
          "**Stop rule:** if fewer than 3 in 10 suggestions are used after four weeks, stop and look again.",
          "How to say it to the head of support: 'The chatbot is still possible. This is its first half, and it pays for itself by itself.'",
        ],
      },
      {
        h: "The design",
        items: [
          "**Content first:** agree with the policy owner on one 'current' label. Only current policies go into the index. This helps answers more than any model choice.",
          "**Sync:** update when a policy changes, plus a nightly reconcile so that withdrawn policies disappear.",
          "**Answering:** permission filter → keyword and vector search → rerank → the model writes a draft using only those passages, with links. If nothing fits, it says so.",
          "**Rules, not AI, for limits:** 'refunds above €500 need a supervisor' is code. The model never decides it.",
          "**Model:** a model service in the bank's own cloud account in an EU region, already approved for other uses. No new vendor means a shorter review.",
          "**Audit:** store the question, the passages, the draft, what the agent sent and all versions, for as long as compliance requires.",
        ],
      },
      {
        h: "The numbers",
        items: [
          "**Load:** 18,000 chats over 10 hours is 0.5 a second on average. Say the peak is double that, 1 a second. With 3 suggestions per chat, that's **3 model calls a second**.",
          "**Tokens:** about 4,000 in and 300 out per call, so roughly **13,000 tokens a second at peak, or 775,000 a minute**. Ask for that quota in week two, not at launch.",
          "**Cost** with example prices of $3 per million input tokens and $15 per million output tokens: 1.65 cents a call, about 5 cents a chat, **about $900 a day** for all 18,000 chats.",
          "**Value:** 1.5 minutes × 18,000 is 450 hours a day. At $25 an hour, that's about **$11,000 a day**, if the time is really used for other work.",
          "**Speed:** the agent is reading for about 2 minutes, so an answer within 4 seconds is fine. There's no need to pay for the fastest setup.",
        ],
      },
      {
        h: "The pilot goes wrong",
        items: [
          "Week 6: the demo set scores 95%. In the pilot, agents use only 22% of suggestions.",
          "You read 50 ignored suggestions with two agents. Three causes come out: **messages with two questions** get half an answer (18 of 50), **agents' own short forms** such as 'CB' for chargeback aren't understood (15), and the panel loads **after** they've already found the policy (9).",
          "Fixes: split a message into its separate questions, add the bank's glossary to the search, and start searching when the chat opens rather than on a click.",
          "The 50 cases go into the test set. The honest score on real cases was **71%**. After two weeks of fixes it's **88%**, and use rises to 61%.",
          "Lesson: the first test set was written by the project team. The second one came from real chats.",
        ],
      },
      {
        h: "Rollout and handover",
        items: [
          "Gate agreed in advance: at least 85% on 200 real cases, zero permission leaks, repeat contacts no worse.",
          "**20 agents → 40 → 200 → 400,** with about a week at each step and a similar team without the tool as a comparison.",
          "At 200 agents, a new card fee goes live and the policy isn't marked as current. Wrong drafts appear within an hour, and agents report them with one click. The step back takes five minutes, and the fix is a **content owner on each policy team**.",
          "Result after three months: handling time 9.0 → 7.6 minutes, repeat contacts unchanged. Slightly short of the target, and you say so.",
          "Two bank engineers have run it alone for two weeks before you leave. The glossary feature goes back to your product team, because the next customer will need it too.",
        ],
      },
      {
        h: "Presenting it in an interview",
        items: [
          "**One minute first:** 'Agents lost four minutes a chat finding policies. We put the right policy and a draft inside their tool, for two topics and 20 people, and only grew when quality on real chats passed 85%.'",
          "Then offer the choice: 'I can go deeper on scoping, the architecture or the rollout. Which is most useful?'",
          "Be ready for changes: **'Legal now allows answers straight to customers.'** Start with questions that have one clear answer and are easy to undo, keep the hand-over to a person, and measure again.",
          "**'The bank moves to a data centre with no internet.'** The interface stays, the model becomes an open-weight one on their GPUs, updates become bundles, and the test set tells you how much quality you lose.",
          "Always say what you would do differently. Here: read 50 real chats **before** building the first test set.",
        ],
      },
    ],
    tradeoffs: [
      ["Draft for the agent", "First version in a regulated business", "Saves minutes, not whole chats"],
      ["Answer the customer directly", "Clear, low-risk questions with proven quality", "Mistakes are public; needs compliance approval"],
      ["Clean content first", "Old and current versions are mixed", "Looks like slow progress in week two"],
      ["Two topics", "Trust has to be earned", "60% of chats see no change yet"],
      ["Model in the bank's cloud", "Data must stay in the region", "Fewer models to choose from"],
    ],
    questions: [
      "The head of support asks for a chatbot. How do you get to a different first version without losing them?",
      "Why is cleaning the policy documents more important than choosing the model?",
      "Work out the peak model calls per second for 18,000 chats in 10 hours with 3 suggestions each.",
      "The demo scores 95%, but agents use 22% of suggestions. What do you do next?",
      "Which parts of this system should be rules and not AI?",
      "How would the design change if no data could leave the building?",
      "Legal now allows direct answers to customers. What's your plan?",
      "Give the one-minute version of this project to an executive.",
    ],
    staff: [
      "Reframes the request without making the customer feel wrong, and keeps the door open to what they asked for.",
      "Finds that content ownership is the real risk, and gets a name against it.",
      "Reports a result that fell short of the target plainly, with the reason.",
      "Can change one constraint and say quickly what stays, what changes and what it costs.",
    ],
  },
];
