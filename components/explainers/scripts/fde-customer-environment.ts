import { at, enter, type ExplainerSpec } from "../engine";
import { arrow, box, chip, drawIn, introScene, panel, para, recapScene, type Scene } from "../kit";

/*
 * Shipping into a customer's environment: SaaS to air-gapped, where the model runs, the security review in parallel,
 * outbound-only connections, the TLS-inspecting proxy, offline bundles, and supporting a system you can't log in to.
 */

const intro = introScene(
  "The Customer's Environment",
  "shipping into their network",
  "Hosting · models · security review · proxies · no internet",
  "🏦 🔒 📦 🧰",
  [
    [0.4, "Deploying in the customer's environment, explained in about three and a half minutes."],
    [5, "Your software works in your own cloud. Now it has to run in theirs, under their rules."],
  ],
);

const PLACES: [string, string, "ok" | "info" | "warn" | "bad"][] = [
  ["SaaS", "you host it", "ok"],
  ["Their cloud", "their account, your software", "info"],
  ["On-premise", "their own servers", "warn"],
  ["Air-gapped", "no internet at all", "bad"],
];
const places: Scene = {
  id: "places",
  title: "Four places to run",
  dur: 30,
  actors: [
    ...PLACES.map(([a, b, tone], k) => box(`p${k}`, 60 + k * 295, 100, 275, 120, a, { size: 28, sub: b, tone, keys: enter(0.5 + k * 4.5) })),
    arrow("ar", 60, 290, 1220, 290, { tone: "ghost", keys: drawIn(19, 1) }),
    para("l", 60, 310, 500, "easier for you", 23, { tone: "ok", keys: enter(19.5) }),
    para("r", 920, 310, 300, "more control for them", 23, { tone: "warn", keys: enter(20.5) }),
    para("n", 60, 410, 1160, "Ask in **week one**: may the data leave? Is there internet? Who runs it at night?", 26, { keys: enter(24) }),
  ],
  say: [
    [0.3, "There are four places your software can run. The easiest is your own cloud. The data comes to you."],
    [5, "Second, the customer's cloud account. The data stays with them."],
    [9.5, "Third, on their own servers, with fixed hardware and slower changes."],
    [14, "And fourth, a network with no internet at all."],
    [19, "Moving to the right, they gain control, and every fix gets slower for you."],
    [24, "So ask in the first week. May the data leave? Can the system reach the internet? One 'no' can change the whole design."],
  ],
};

const models: Scene = {
  id: "models",
  title: "Where the model runs",
  dur: 30,
  actors: [
    box("a", 60, 90, 370, 130, "Public model API", { size: 26, sub: "best models, text leaves the network", tone: "warn", keys: enter(0.5) }),
    box("b", 455, 90, 370, 130, "Service in their cloud", { size: 26, sub: "often the easiest to approve", tone: "ok", keys: enter(6) }),
    box("c", 850, 90, 370, 130, "Their own GPUs", { size: 26, sub: "nothing leaves the building", tone: "info", keys: enter(11.5) }),
    chip("m", 60, 290, 700, "70B model at 16-bit: about 140 GB of weights", "warn", { size: 24, keys: enter(16.5) }),
    chip("s", 60, 375, 700, "at 4-bit: about 35 GB, plus each conversation", "info", { size: 24, keys: enter(20.5) }),
    para("n", 820, 295, 400, "Hide the model behind **one small interface**. Then changing it is a setting.", 25, { keys: enter(24.5) }),
  ],
  say: [
    [0.3, "The model has the same question. A public API gives you the best models, but text leaves the customer's network."],
    [6, "A model service inside their own cloud account is often the easiest one to get approved."],
    [11.5, "Or you run an open model on their own hardware, and nothing leaves the building."],
    [16.5, "Then you need enough memory. A seventy-billion-parameter model needs about a hundred and forty gigabytes, only for its weights."],
    [20.5, "Compressed to four bits, it's about thirty-five."],
    [24.5, "Hide the model behind one small interface, so that changing it is a setting, not a rewrite."],
  ],
};

const review: Scene = {
  id: "review",
  title: "Start the review on day one",
  dur: 30,
  actors: [
    para("h1", 60, 80, 700, "review after the build", 22, { tone: "bad", keys: enter(5) }),
    box("b1", 60, 115, 400, 62, "build: 20 days", { size: 23, tone: "info", keys: enter(5.4) }),
    box("r1", 465, 115, 400, 62, "review: 20 days", { size: 23, tone: "bad", keys: enter(7) }),
    chip("e1", 890, 120, 330, "software sits still", "bad", { size: 22, keys: enter(9) }),
    para("h2", 60, 225, 700, "side by side", 22, { tone: "ok", keys: enter(12.5) }),
    box("b2", 60, 260, 400, 62, "build: 20 days", { size: 23, tone: "info", keys: enter(13) }),
    box("r2", 60, 330, 400, 62, "review: 20 days", { size: 23, tone: "ok", keys: enter(13.6) }),
    chip("e2", 490, 300, 330, "20 days earlier", "ok", { size: 22, keys: [...enter(15.5), at(15.5, { glow: true })] }),
    para("n", 60, 455, 1160, "Bring a pack: **data flow diagram · what you store · who has access · which companies touch it**", 24, { keys: enter(20) }),
  ],
  say: [
    [0.3, "Most big customers have a security review, and it can take weeks."],
    [5, "If you start it when the build is finished, finished software sits there and waits."],
    [12.5, "Run both at the same time, and in this example you go live twenty working days earlier."],
    [20, "Bring the answers with you. A data flow diagram, what you store and for how long, who has access, and which other companies touch the data."],
  ],
};

const outbound: Scene = {
  id: "outbound",
  title: "Outbound only",
  dur: 28,
  actors: [
    panel("cn", 60, 90, 500, 260, "Customer's network", { keys: enter(0.3) }),
    box("ag", 130, 180, 340, 100, "Small agent", { size: 27, sub: "asks for work, sends results", tone: "ok", keys: enter(10.5) }),
    box("cl", 900, 180, 320, 100, "Your cloud", { size: 27, tone: "info", keys: enter(1.5) }),
    arrow("in", 900, 205, 565, 205, { tone: "bad", text: "open a door inwards", keys: [...drawIn(4), at(7, { strike: true })] }),
    arrow("out", 470, 255, 900, 255, { tone: "ok", text: "", keys: drawIn(12) }),
    para("ol", 600, 268, 280, "HTTPS out, port 443", 22, { tone: "ok", keys: enter(12.6) }),
    chip("g", 60, 400, 760, "one page: host names, port, direction, reason", "ok", { size: 24, keys: enter(18) }),
    chip("b", 60, 485, 760, "“we need internet access”", "bad", { size: 24, keys: enter(21.5) }),
  ],
  say: [
    [0.3, "Now the network. Your cloud wants to reach a system inside theirs."],
    [4, "Most companies refuse to open a door into their network, or it takes many approvals."],
    [10.5, "So turn it around. Put a small agent on their side. It connects out, asks for work, and sends back the results."],
    [18, "Give the network team one clear page: host names, port, direction, and the reason."],
    [21.5, "Just asking for internet access gets you nowhere."],
  ],
};

const proxy: Scene = {
  id: "proxy",
  title: "It only fails at the customer",
  dur: 30,
  actors: [
    box("a", 60, 110, 250, 100, "Your app", { size: 27, tone: "info", keys: enter(0.5) }),
    box("p", 480, 110, 320, 100, "Company proxy", { size: 27, sub: "opens and re-signs traffic", tone: "warn", keys: enter(4) }),
    box("m", 970, 110, 250, 100, "Model API", { size: 27, tone: "a", keys: enter(1) }),
    arrow("a1", 310, 160, 480, 160, { keys: drawIn(5) }),
    arrow("a2", 800, 160, 970, 160, { keys: drawIn(6) }),
    chip("e", 60, 265, 760, "unable to verify the first certificate", "bad", { size: 24, mono: true, keys: enter(11) }),
    chip("x", 60, 365, 760, "switch certificate checks off", "bad", { size: 24, keys: [...enter(16), at(19.5, { strike: true })] }),
    chip("y", 60, 455, 760, "add the company's root certificate", "ok", { size: 24, keys: enter(22) }),
    para("n", 870, 365, 350, "Works in five minutes, and lets anyone read the traffic.", 23, { tone: "bad", keys: enter(18) }),
  ],
  say: [
    [0.3, "Here's a problem you'll only see at the customer. Many companies send all web traffic through a proxy."],
    [5.5, "It opens each connection, looks for threats, and signs it again with the company's own certificate."],
    [11, "Your app doesn't know that certificate, so every call fails."],
    [16, "The tempting fix is to switch the checks off. Never do that. Anyone on the path could then read the traffic."],
    [22, "The right fix is to add the company's root certificate to your app. Make it a setting from the start."],
  ],
};

const airgap: Scene = {
  id: "airgap",
  title: "No internet, and no login",
  dur: 34,
  actors: [
    panel("b", 60, 90, 560, 290, "One signed bundle", { keys: enter(0.5) }),
    ...["app images", "model files", "database changes", "checksums", "signature", "fonts, licences"].map((t, k) => chip(`i${k}`, 85 + (k % 2) * 262, 150 + Math.floor(k / 2) * 72, 246, t, k === 5 ? "warn" : "info", { size: 21, keys: enter(3 + k * 0.9) })),
    chip("t", 60, 420, 560, "test it with the cable unplugged", "ok", { size: 24, keys: enter(11) }),
    panel("s", 680, 90, 540, 290, "One support command", { keys: enter(16) }),
    para("s1", 710, 155, 480, "versions, settings, health checks and logs, with **personal data removed**", 25, { keys: enter(20) }),
    para("s2", 710, 285, 480, "The customer reads it first, then sends it.", 24, { tone: "ghost", keys: enter(23) }),
    chip("m", 680, 420, 540, "errors that say what to do next", "ok", { size: 24, keys: enter(27) }),
  ],
  say: [
    [0.3, "With no internet, your app can't download anything. Everything must be in one signed bundle, even the fonts."],
    [11, "There's only one honest test. Install it on a machine with the network cable unplugged."],
    [16, "And at many customers, you can't log in when something breaks."],
    [20, "So build one command that collects versions, settings and logs, and removes personal data. The customer reads it, then sends it."],
    [27, "And write error messages that say what to do, not just 'request failed'."],
  ],
};

const recap = recapScene(
  [
    "Ask in week one: **may the data leave?**",
    "Security review **alongside** the build",
    "**Outbound only**, with a small agent",
    "Trust the **company certificate**, keep checks on",
    "Everything in **one bundle**; plan for no login",
  ],
  [
    "Ask in week one whether the data may leave.",
    "Run the security review alongside the build.",
    "Connect outbound only, with a small agent on their side.",
    "Trust the company's certificate, and never switch the checks off.",
    "Put everything in one bundle, and plan for the day you can't log in.",
  ],
  "Now open the customer environment playground in this lesson, and try to go live at a bank, or with no internet at all.",
);

const spec: ExplainerSpec = {
  slug: "fde-customer-environment",
  title: "Deploying in the Customer's Environment",
  subtitle: "shipping into someone else's network",
  scenes: [intro, places, models, review, outbound, proxy, airgap, recap],
};

export default spec;
