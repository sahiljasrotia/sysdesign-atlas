import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Load balancing, explained from zero: why a balancer, round robin / least connections / power of
 * two choices / consistent hashing, health checks and draining, L4 vs L7, HTTP/2 and gRPC pinning,
 * global routing (GeoDNS, anycast), retries that amplify (3 layers × 3 tries = 27×), circuit
 * breakers and load shedding.
 */

const intro = introScene(
  "Load Balancing",
  "spread the work, skip the sick",
  "Algorithms · health checks · L4 vs L7 · retries · circuit breakers",
  "⚖️ 🩺 🌐 🔁",
  [
    [0.4, "Load balancing, explained from zero in about five minutes."],
    [5, "A load balancer spreads requests across servers, and quietly steps around the ones that are sick."],
  ],
);

const SV = [0, 1, 2];
const why: Scene = {
  id: "why",
  title: "Why a balancer",
  dur: 26,
  actors: [
    emo("u1", 50, 120, "🙋", 50, { keys: enter(0.3) }),
    emo("u2", 50, 230, "🙋", 50, { keys: enter(0.4) }),
    emo("u3", 50, 340, "🙋", 50, { keys: enter(0.5) }),
    ...[0, 1, 2].map((k): Actor => arrow(`c${k}`, 140, 150 + k * 110, 404, 260, { keys: drawIn(1 + k * 0.2) })),
    box("lb", 410, 200, 300, 120, "Load balancer", { size: 28, sub: "one address: api.shop.com", tone: "a", keys: enter(0.8) }),
    ...SV.flatMap((k): Actor[] => [
      arrow(`s${k}a`, 716, 260, 894, 130 + k * 130, { tone: k === 2 ? "bad" : "ok", keys: [...drawIn(6 + k * 0.3), ...(k === 2 ? [{ t: 16.4, from: 16, o: 0.1 }] : [])] }),
      box(`s${k}`, 900, 80 + k * 130, 300, 100, `Server ${k + 1}`, {
        size: 26,
        tone: "c",
        keys: [...enter(5.6 + k * 0.3), ...(k === 2 ? [at(14, { tone: "bad" as Tone, badge: "✗ down" })] : [])],
      }),
    ]),
    para("p", 70, 470, 1140, "Add servers behind it any time. Clients never notice.", 26, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "Clients talk to one address. Behind it sits a **load balancer**."],
    [5.5, "It forwards each request to one of many identical servers, so no single server has to carry everything."],
    [14, "When a server dies, the balancer notices and stops sending it traffic."],
    [20, "And you can add servers behind it at any time, without clients ever knowing."],
  ],
};

const algos: Scene = {
  id: "algos",
  title: "Picking a server",
  dur: 34,
  actors: [
    ...SV.map((k): Actor =>
      box(`s${k}`, 100 + k * 380, 90, 320, 110, `Server ${k + 1}`, {
        size: 26,
        sub: ["3 open", "12 open", "4 open"][k],
        tone: k === 1 ? "warn" : "c",
        keys: enter(0.4 + k * 0.2),
      }),
    ),
    chip("rr", 100, 250, 520, "Round robin: 1, 2, 3, 1, 2, 3…", "none", { size: 22, keys: enter(2) }),
    para("rrt", 660, 256, 540, "Fair turns, but ignores that server 2 is busy.", 24, { tone: "warn", keys: enter(5) }),
    chip("lc", 100, 330, 520, "Least connections → server 1", "ok", { size: 22, keys: enter(10) }),
    para("lct", 660, 336, 540, "Follows real load. Great when requests vary in length.", 24, { keys: enter(10.5) }),
    chip("ch", 100, 410, 520, "Consistent hash of user id", "info", { size: 22, keys: enter(18) }),
    para("cht", 660, 416, 540, "Same user → same server: warm caches and sticky sessions.", 24, { keys: enter(18.5) }),
  ],
  say: [
    [0.3, "How does it pick a server? The simplest way is **round robin**: one, two, three, one, two, three."],
    [5, "That is fair in turns, but it ignores that server two is stuck with long, slow requests."],
    [10, "**Least connections** sends each request to the server with the fewest open requests, so it follows the real load."],
    [18, "And **consistent hashing** on the user id sends the same user to the same server, which keeps caches warm and sessions sticky."],
  ],
};

const p2c: Scene = {
  id: "p2c",
  title: "Power of two choices",
  dur: 28,
  actors: [
    ...[0, 1, 2, 3, 4].map((k): Actor =>
      box(`s${k}`, 70 + k * 232, 90, 210, 100, `S${k + 1}`, {
        size: 26,
        sub: ["5", "2", "7", "4", "6"][k] + " busy",
        tone: "c",
        keys: [...enter(0.4 + k * 0.1), ...(k === 1 || k === 3 ? [at(6, { glow: true, tone: "info" as Tone }), at(14, { glow: false })] : []), ...(k === 1 ? [at(9, { tone: "ok" as Tone, badge: "pick" })] : [])],
      }),
    ),
    chip("pick", 70, 240, 560, "pick 2 at random → S2 and S4", "info", { size: 22, keys: enter(6) }),
    chip("less", 660, 240, 550, "send to the less busy: S2", "ok", { size: 22, keys: enter(9) }),
    para("herd", 70, 340, 1140, "Many balancers with slightly old numbers would all pick the same \"least busy\" server and swamp it.", 24, {
      tone: "warn",
      keys: enter(14),
    }),
    para("p", 70, 420, 1140, "Two random choices avoid that herd, and are almost as good as checking every server.", 26, {
      tone: "ok",
      keys: enter(21),
    }),
  ],
  say: [
    [0.3, "A favourite in large systems is the **power of two choices**."],
    [6, "Pick two servers at random, and send the request to whichever is less busy."],
    [14, "Why not just pick the least busy of all? Because many balancers, each with slightly old numbers, would all choose the same server at once and swamp it."],
    [21, "Two random choices avoid that herd, and in practice are almost as good as checking every server."],
  ],
};

const health: Scene = {
  id: "health",
  title: "Health checks",
  dur: 30,
  actors: [
    box("lb", 80, 200, 300, 110, "Balancer", { size: 28, tone: "a", keys: enter(0.3) }),
    ...SV.map((k): Actor =>
      box(`s${k}`, 880, 80 + k * 140, 300, 100, `Server ${k + 1}`, {
        size: 26,
        sub: "healthy",
        tone: "c",
        keys: [
          ...enter(0.5 + k * 0.2),
          ...(k === 1 ? [at(10, { sub: "5 errors in a row", tone: "bad" as Tone, badge: "ejected" })] : []),
          ...(k === 2 ? [at(18, { sub: "draining: finish, take none", tone: "warn" as Tone })] : []),
        ],
      }),
    ),
    arrow("hc", 386, 230, 874, 130, { tone: "ok", text: "GET /health every 5 s", keys: drawIn(2) }),
    para("a", 80, 380, 720, "**Active**: poll a health endpoint.", 24, { keys: enter(2.5) }),
    para("p", 80, 430, 720, "**Passive**: watch real traffic for errors and timeouts.", 24, { keys: enter(10) }),
    para("d", 80, 480, 720, "**Draining** on deploy: no new requests, let the old ones finish.", 24, { keys: enter(18) }),
  ],
  say: [
    [0.3, "How does the balancer know a server is sick? **Active** checks: it calls a health endpoint every few seconds."],
    [10, "And **passive** checks: it watches real traffic. Five errors in a row, and that server is ejected for a while."],
    [18, "During a deploy, a server is **drained**: it gets no new requests, and finishes the ones it already has before it restarts."],
  ],
};

const layers: Scene = {
  id: "l4-l7",
  title: "L4 vs L7",
  dur: 38,
  actors: [
    panel("l4", 50, 80, 570, 390, "L4 · TCP / UDP", { tone: "info", keys: enter(0.3) }),
    code("l4s", 80, 140, 510, 64, "10.0.3.7:52114 → :443", { size: 24, keys: enter(1) }),
    para("l4t", 80, 230, 510, "Sees only addresses and ports. Picks a server **once per connection**, then just forwards bytes.", 24, {
      keys: enter(2),
    }),
    para("l4g", 80, 360, 510, "Microseconds, any protocol, millions of connections.", 24, { tone: "ok", keys: enter(8) }),

    panel("l7", 660, 80, 570, 390, "L7 · HTTP", { tone: "a", keys: enter(13) }),
    code("l7s", 690, 140, 510, 64, "GET /api/orders  Host: shop.com", { size: 22, keys: enter(13.5) }),
    para("l7t", 690, 230, 510, "Ends TLS and reads every request: route **/api** and **/images** to different pools, retry, add auth.", 24, {
      keys: enter(14.5),
    }),
    para("l7g", 690, 360, 510, "About a millisecond more, and more CPU.", 24, { tone: "warn", keys: enter(22) }),
    txt("both", 50, 500, 1180, "Common setup: **L4 at the edge**, an **L7 fleet** behind it", 28, { tone: "ok", keys: enter(28) }),
  ],
  say: [
    [0.3, "Balancers come in two kinds. A **layer four** balancer works with network connections. It sees only addresses and ports."],
    [2, "It picks a server once per connection, then forwards the bytes without reading them."],
    [8, "That takes microseconds, works for any protocol, and handles millions of connections."],
    [13, "A **layer seven** balancer speaks HTTP. It ends the encrypted connection and reads every request."],
    [14.5, "So it can send slash API to one pool and slash images to another, retry failed calls, and check auth."],
    [22, "It costs about a millisecond more per request, and more CPU."],
    [28, "A common setup puts layer four at the edge, in front of a fleet of layer seven proxies."],
  ],
};

const grpc: Scene = {
  id: "grpc",
  title: "gRPC and long connections",
  dur: 26,
  actors: [
    box("cl", 80, 90, 260, 100, "Client", { size: 28, tone: "a", keys: enter(0.3) }),
    arrow("one", 346, 140, 874, 140, { tone: "bad", text: "1 connection · 1,000 calls", keys: [...drawIn(2), at(14, { tone: "ok", text: "each call balanced" })] }),
    arrow("two", 346, 150, 874, 250, { tone: "ok", keys: drawIn(14.5) }),
    arrow("three", 346, 160, 874, 350, { tone: "ok", keys: drawIn(14.8) }),
    box("s1", 880, 90, 300, 100, "Server 1", { size: 26, tone: "bad", sub: "all of it", keys: [...enter(2.5), at(14, { tone: "ok", sub: "a third" })] }),
    box("s2", 880, 210, 300, 80, "Server 2 · idle", { size: 24, tone: "ghost", keys: [...enter(3), at(14, { text: "Server 2 · busy", tone: "ok" as Tone })] }),
    box("s3", 880, 310, 300, 80, "Server 3 · idle", { size: 24, tone: "ghost", keys: [...enter(3.2), at(14, { text: "Server 3 · busy", tone: "ok" as Tone })] }),
    para("fix", 80, 440, 1120, "Balance **per request**: an L7 proxy such as Envoy, or client-side balancing in the gRPC library.", 26, {
      tone: "ok",
      keys: enter(14),
    }),
  ],
  say: [
    [0.3, "Here is a classic trap. HTTP/2 and gRPC send many calls over one long-lived connection."],
    [5, "A layer four balancer picks a server once per connection, so all thousand calls land on server one, while the others sit idle."],
    [14, "The fix is to balance **per request**: an L7 proxy such as Envoy, or balancing inside the gRPC client itself."],
  ],
};

const global: Scene = {
  id: "global",
  title: "Across regions",
  dur: 26,
  actors: [
    emo("u", 80, 110, "🧑‍💻", 56, { keys: enter(0.3) }),
    txt("ut", 40, 190, 220, "user in Paris", 22, { keys: enter(0.3) }),
    arrow("dns", 200, 140, 424, 140, { text: "lookup", keys: drawIn(2) }),
    box("geo", 430, 90, 340, 100, "GeoDNS / anycast", { size: 26, tone: "info", keys: enter(2.3) }),
    arrow("eu", 776, 140, 914, 140, { tone: "ok", text: "nearest", keys: drawIn(6) }),
    box("reu", 920, 90, 280, 100, "EU region", { size: 26, tone: "ok", keys: enter(6.3) }),
    box("rus", 920, 220, 280, 80, "US region", { size: 24, tone: "ghost", keys: enter(6.6) }),
    para("slow", 80, 360, 1120, "DNS answers are cached for minutes, so moving traffic away from a broken region is slow.", 24, {
      tone: "warn",
      keys: enter(13),
    }),
    para("any", 80, 430, 1120, "**Anycast** announces one IP from every region; the network itself routes to the closest one.", 24, {
      keys: enter(19),
    }),
  ],
  say: [
    [0.3, "Across regions, the first balancing step is often DNS. A user in Paris looks up the name…"],
    [6, "…and GeoDNS answers with the address of the nearest healthy region."],
    [13, "The catch: DNS answers are cached for minutes, so shifting traffic away from a broken region is slow."],
    [19, "**Anycast** goes further: every region announces the same IP address, and the internet routes each user to the closest one."],
  ],
};

const retries: Scene = {
  id: "retries",
  title: "Retries that multiply",
  dur: 34,
  actors: [
    box("gw", 80, 100, 300, 100, "Gateway", { size: 26, sub: "3 tries", tone: "a", keys: enter(0.4) }),
    arrow("a1", 386, 150, 484, 150, { keys: drawIn(0.8) }),
    box("svc", 490, 100, 300, 100, "Service", { size: 26, sub: "3 tries", tone: "b", keys: enter(1) }),
    arrow("a2", 796, 150, 894, 150, { keys: drawIn(1.4) }),
    box("db", 900, 100, 300, 100, "Database", { size: 26, sub: "slow", tone: "c", keys: [...enter(1.6), at(10, { tone: "bad" as Tone, sub: "27× load", badge: "😵" })] }),
    txt("x", 80, 240, 1120, "3 × 3 × 3 = **27** calls for one click", 34, { tone: "bad", keys: enter(6) }),
    para("t", 80, 330, 1120, "Every call needs a **timeout**.", 26, { keys: enter(16) }),
    para("b", 80, 390, 1120, "Retry only at one layer, with **exponential backoff and jitter**.", 26, { keys: enter(19) }),
    para("bud", 80, 450, 1120, "Keep a **retry budget**: retries may add at most 10% extra traffic.", 26, { tone: "ok", keys: enter(24) }),
  ],
  say: [
    [0.3, "Retries hide small failures, but they can also cause big ones. Say the gateway retries three times, and so does the service behind it."],
    [6, "One slow database turns a single click into twenty-seven calls, at exactly the moment it is struggling."],
    [10, "The extra load keeps it slow, so the retries never stop. The system stays down even after the original problem is gone."],
    [16, "So: give every call a timeout."],
    [19, "Retry at only one layer, with exponential backoff and jitter."],
    [24, "And keep a retry budget, so retries can add at most about ten percent extra traffic."],
  ],
};

const STATES: [string, string, Tone][] = [
  ["Closed", "calls flow · errors counted", "ok"],
  ["Open", "fail fast · no calls sent", "bad"],
  ["Half-open", "a few test calls", "warn"],
];
const breaker: Scene = {
  id: "breaker",
  title: "Circuit breakers",
  dur: 30,
  actors: [
    ...STATES.flatMap(([name, sub, tone], k): Actor[] => [
      box(`b${k}`, 60 + k * 410, 100, 340, 120, name, { size: 30, sub, tone, keys: enter(1 + k * 5) }),
      ...(k ? [arrow(`a${k}`, 60 + k * 410 - 66, 160, 60 + k * 410 - 4, 160, { keys: drawIn(0.8 + k * 5, 0.4) })] : []),
    ]),
    arrow("back", 1050, 262, 230, 262, { tone: "ok", text: "tests pass → closed", keys: drawIn(14) }),
    para("shed", 80, 330, 1120, "**Load shedding**: when full, drop the least important work first (prefetch before checkout).", 26, {
      keys: enter(20),
    }),
    para("p", 80, 410, 1120, "Failing fast is kinder than making every user wait for a timeout.", 26, { tone: "ok", keys: enter(25) }),
  ],
  say: [
    [0.3, "A **circuit breaker** protects callers from a dependency that is failing. Normally it is closed, and calls flow through."],
    [6, "When errors pass a threshold, it opens. Calls fail straight away, without waiting, which gives the dependency room to recover."],
    [11, "After a pause it lets a few test calls through. If they succeed, it closes again."],
    [20, "And when a service is full, it should **shed load**, dropping the least important work first: prefetches before checkouts."],
    [25, "Failing fast is kinder than making every user wait for a timeout."],
  ],
};

const recap = recapScene(
  [
    "Least connections or **power of two choices** beat plain round robin",
    "Active + passive **health checks**; drain before deploys",
    "**L4** per connection, **L7** per request; gRPC needs per-request",
    "Timeouts, one retry layer, **backoff + jitter**, a retry budget",
    "**Circuit breakers** fail fast; shed the least important work",
  ],
  [
    "Least connections or the power of two choices beat plain round robin.",
    "Use active and passive health checks, and drain servers before deploys.",
    "Layer four balances per connection, layer seven per request, and gRPC needs per request.",
    "Use timeouts, retry at one layer, with backoff and jitter, inside a retry budget.",
    "Circuit breakers fail fast, and load shedding drops the least important work first.",
  ],
  "Now run the load balancer race in this lesson and compare the algorithms yourself.",
);

const spec: ExplainerSpec = {
  slug: "load-balancing",
  title: "Load Balancing",
  subtitle: "Spread the work, skip the sick",
  scenes: [intro, why, algos, p2c, health, layers, grpc, global, retries, breaker, recap],
};

export default spec;
