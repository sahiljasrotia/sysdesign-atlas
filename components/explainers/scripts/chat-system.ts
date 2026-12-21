import { at, enter, exit, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, panel, para, recapScene, txt, type Scene } from "../kit";

/*
 * Chat, explained from zero: gateways that only hold sockets, the session registry, one message's
 * path (store, ack ✓, route, deliver ✓✓), per-conversation sequence numbers, retries + clientMsgId
 * dedupe, offline sync from lastSeq, group fan-out batched per gateway, gateway crashes and reconnect
 * storms, and presence as soft state.
 */

const intro = introScene(
  "Chat",
  "never lost, never twice, in order",
  "Gateways · sequence numbers · acks · sync · groups · presence",
  "💬 ✓ ✓✓ 📱",
  [
    [0.4, "Designing a chat system like WhatsApp or Slack, explained from zero in about five minutes."],
    [5, "Once you see the tick, the message must never be lost, never show up twice, and appear in the same order for everyone."],
  ],
);

const shape: Scene = {
  id: "shape",
  title: "Gateways and the registry",
  dur: 34,
  actors: [
    ...[0, 1, 2].map((k): Actor => emo(`d${k}`, 50, 90 + k * 90, ["📱", "💻", "📱"][k], 48, { keys: enter(0.3 + k * 0.2) })),
    ...[0, 1, 2].map((k): Actor => arrow(`w${k}`, 140, 124 + k * 90, 284, k < 2 ? 160 : 290, { text: k === 0 ? "WebSocket" : undefined, keys: drawIn(1 + k * 0.2, 0.4) })),
    box("g1", 290, 110, 250, 90, "Gateway 1", { size: 26, tone: "info", keys: enter(1.2) }),
    box("g2", 290, 250, 250, 90, "Gateway 2", { size: 26, tone: "info", keys: enter(1.4) }),
    para("gp", 290, 370, 360, "~300K open sockets each. Only TLS, auth, heartbeats.", 22, { tone: "ghost", keys: enter(5) }),
    arrow("c1", 546, 155, 724, 215, { keys: drawIn(10, 0.4) }),
    arrow("c2", 546, 295, 724, 235, { keys: drawIn(10.2, 0.4) }),
    box("cs", 730, 170, 260, 110, "Chat service", { size: 26, sub: "all the logic", tone: "a", keys: enter(10) }),
    code("reg", 730, 330, 470, 110, "session registry (Redis)\nbob-phone → gateway 2  ttl 60s", { size: 20, keys: enter(17) }),
    arrow("c3", 860, 286, 860, 324, { keys: drawIn(17.3, 0.3) }),
    box("db", 1030, 170, 200, 110, "Messages", { size: 24, sub: "by conversation", tone: "b", keys: enter(13) }),
    arrow("c4", 996, 225, 1024, 225, { keys: drawIn(13.2, 0.3) }),
  ],
  say: [
    [0.3, "Every phone and laptop keeps one WebSocket open to a **gateway**."],
    [5, "A gateway holds hundreds of thousands of idle sockets and does nothing else: encryption, login, heartbeats."],
    [10, "The real logic lives in a separate **chat service**, so gateways can restart without losing anything."],
    [13, "Messages are stored by conversation."],
    [17, "And a **session registry** in Redis remembers which gateway each device is connected to right now. It expires on its own if heartbeats stop."],
  ],
};

const STEPS: [string, Tone][] = [
  ["1 · send {clientMsgId}", "none"],
  ["2 · store with seq 42", "a"],
  ["3 · ack → ✓", "ok"],
  ["4 · registry: bob → gw 2", "info"],
  ["5 · push to Bob", "b"],
  ["6 · Bob acks → ✓✓", "ok"],
];
const path: Scene = {
  id: "path",
  title: "One message's path",
  dur: 44,
  actors: [
    emo("al", 50, 230, "👩", 60, { keys: enter(0.3) }),
    emo("bo", 1140, 230, "👨", 60, { keys: enter(0.3) }),
    ...STEPS.map(([s, tone], k): Actor =>
      chip(`s${k}`, 190 + (k % 3) * 310, 130 + Math.floor(k / 3) * 180, 290, s, tone, { size: 21, keys: enter([0.8, 6, 11, 17, 21, 25][k]) }),
    ),
    ...[0, 1, 3, 4].map((k): Actor =>
      arrow(`p${k}`, 486 + (k % 3) * 310, 156 + Math.floor(k / 3) * 180, 504 + (k % 3) * 310, 156 + Math.floor(k / 3) * 180, {
        keys: drawIn([6, 11, 0, 21, 25][k], 0.2),
      }),
    ),
    arrow("turn", 1100, 186, 340, 304, { tone: "ghost", keys: drawIn(17, 0.5) }),
    para("key", 120, 470, 1040, "Stored **before** the ✓. Everything after step 2 is just making it fast.", 27, { tone: "ok", keys: enter(31) }),
  ],
  say: [
    [0.3, "Follow one message. Alice's phone gives it a random id, the client message id, and sends it."],
    [6, "The chat service gives it the next **sequence number** for this conversation, forty-two, and stores it."],
    [11, "Only then does it reply to Alice. Now she sees one tick. Storing before the tick is what makes the tick a promise."],
    [17, "Next, it asks the registry where Bob's devices are connected."],
    [21, "And sends the message to that gateway, which pushes it down Bob's socket."],
    [25, "Bob's phone confirms, and Alice sees two ticks."],
    [31, "If any step after storing fails, Bob still gets the message the next time his phone syncs."],
  ],
};

const order: Scene = {
  id: "order",
  title: "Ordering",
  dur: 34,
  actors: [
    panel("bad", 50, 80, 560, 300, "Phone clocks", { tone: "bad", keys: enter(0.3) }),
    chip("q", 80, 150, 500, "10:02:05  Lunch at 1?", "none", { size: 22, keys: enter(1) }),
    chip("a", 80, 220, 500, "10:02:01  Sure!", "none", { size: 22, keys: enter(2) }),
    para("bx", 80, 300, 500, "The answer shows up above the question.", 23, { tone: "bad", keys: enter(4) }),
    panel("good", 670, 80, 560, 300, "One counter per conversation", { tone: "ok", keys: enter(9) }),
    chip("q2", 700, 150, 500, "seq 41  Lunch at 1?", "ok", { size: 22, keys: enter(10) }),
    chip("a2", 700, 220, 500, "seq 42  Sure!", "ok", { size: 22, keys: enter(10.5) }),
    code("inc", 700, 296, 500, 56, "seq = INCR conv:{id}:seq", { size: 20, keys: enter(13) }),
    para("gap", 80, 440, 1120, "A phone with 40 that receives 42 knows 41 is missing, and fetches it.", 26, { keys: enter(22) }),
  ],
  say: [
    [0.3, "Order. Phone clocks can be off by minutes."],
    [2, "Sort by them and a reply can appear above the question it answers."],
    [9, "Instead, each conversation gets its own counter, and every device sorts by it. Everyone sees the same order."],
    [16, "Order only matters inside one conversation, so the counters are independent. No global bottleneck."],
    [22, "And sequence numbers expose gaps. A phone holding forty that receives forty-two knows forty-one is missing, and asks for it."],
  ],
};

const dedupe: Scene = {
  id: "dedupe",
  title: "Retries without duplicates",
  dur: 36,
  actors: [
    emo("al", 60, 120, "👩", 54, { keys: enter(0.3) }),
    box("srv", 820, 90, 340, 110, "Chat service", { size: 26, tone: "a", keys: enter(0.3) }),
    arrow("s1", 160, 130, 814, 130, { text: "send id=7f3a", keys: drawIn(1) }),
    arrow("ack", 814, 175, 160, 175, { tone: "bad", text: "ack lost", keys: [...drawIn(3), at(3.8, { strike: true })] }),
    arrow("s2", 160, 260, 814, 260, { text: "retry id=7f3a", tone: "warn", keys: drawIn(9) }),
    code("map", 680, 300, 520, 60, "7f3a → seq 42  (already stored)", { size: 21, keys: enter(13) }),
    para("eq", 100, 420, 1080, "**At least once** (retries) + **dedupe by id** = stored exactly once.", 28, { tone: "ok", keys: enter(19) }),
    para("out", 100, 500, 1080, "Unsent messages wait in a local outbox, so they survive the app being closed.", 24, { tone: "ghost", keys: enter(27) }),
  ],
  say: [
    [0.3, "Networks drop things. Say Alice's message arrives, but the acknowledgement is lost on the way back."],
    [9, "Her phone retries, with the same client message id."],
    [13, "The server remembers that id and returns the original sequence number instead of storing a second copy."],
    [19, "Retries give at-least-once delivery. Deduplicating by id turns that into exactly one stored copy."],
    [27, "Messages not yet acknowledged wait in a small outbox on the phone, so they survive the app being closed."],
  ],
};

const sync: Scene = {
  id: "sync",
  title: "Offline and many devices",
  dur: 36,
  actors: [
    emo("off", 60, 100, "📴", 54, { keys: enter(0.3) }),
    para("p1", 160, 108, 1040, "No registry entry → send a **push notification**. Best effort: never the only copy.", 25, { keys: enter(0.3) }),
    emo("on", 60, 220, "📶", 54, { keys: enter(7) }),
    code("sy", 160, 214, 640, 60, "sync { conv 9: lastSeq 40 }  →  41, 42", { size: 21, keys: enter(7) }),
    para("p2", 160, 296, 1040, "Sync is the **real** delivery. Live pushes just make it instant.", 25, { tone: "ok", keys: enter(12) }),
    emo("md", 60, 390, "📱💻", 40, { w: 90, keys: enter(20) }),
    para("p3", 160, 396, 1040, "One registry entry **per device**. Each one acks and syncs on its own, and your own sent messages reach your laptop too.", 25, {
      keys: enter(20),
    }),
  ],
  say: [
    [0.3, "If Bob is offline, there is no registry entry. The server sends a push notification instead. But push can be delayed or dropped, so it is never the only copy."],
    [7, "When Bob's phone reconnects, it says: in this conversation I have up to forty. The server sends forty-one and forty-two."],
    [12, "That sync is the real delivery mechanism. Live pushes only make it instant."],
    [20, "Each device has its own registry entry, acks on its own, and syncs on its own. That is also how your sent message shows up on your laptop."],
  ],
};

const groups: Scene = {
  id: "groups",
  title: "Group chats",
  dur: 32,
  actors: [
    box("m", 60, 200, 230, 100, "1 message", { size: 26, sub: "stored once", tone: "a", keys: enter(0.3) }),
    ...[0, 1, 2].map((k): Actor => arrow(`g${k}`, 296, 250, 494, 130 + k * 120, { keys: drawIn(6 + k * 0.2, 0.4) })),
    ...[0, 1, 2].map((k): Actor =>
      box(`gw${k}`, 500, 90 + k * 120, 260, 84, `Gateway ${k + 1}`, { size: 22, sub: `${[120, 95, 85][k]} devices, 1 call`, tone: "info", keys: enter(6.2 + k * 0.2) }),
    ),
    para("n", 820, 130, 400, "200 members × 1.5 devices ≈ 300 deliveries, but only one call per gateway.", 24, { keys: enter(10) }),
    para("big", 60, 470, 1160, "Huge channels: skip per-member writes; devices pull the channel's log when opened.", 25, { tone: "warn", keys: enter(20) }),
  ],
  say: [
    [0.3, "A group message is stored once, under the group's conversation."],
    [6, "Fan-out happens on delivery. Group the members' devices by gateway, and send one call per gateway with its list of sockets."],
    [10, "Two hundred members with one and a half devices each is three hundred deliveries, but only one call for each gateway."],
    [20, "For huge channels, stop writing per member at all. Devices pull the channel's log when someone opens it."],
  ],
};

const storm: Scene = {
  id: "storm",
  title: "Gateway crashes",
  dur: 34,
  actors: [
    box("gw", 80, 90, 280, 110, "Gateway 3", { size: 26, sub: "300K sockets", tone: "info", keys: [...enter(0.3), at(1.5, { tone: "bad" as Tone, sub: "crashed 💥" })] }),
    para("p1", 420, 100, 780, "Nothing is lost: undelivered messages are already stored. Phones reconnect and sync.", 25, { keys: enter(3) }),
    ...[0, 1, 2, 3, 4, 5, 6, 7].map((k): Actor =>
      emo(`r${k}`, 120 + k * 130, 250, "📱", 38, { keys: [...enter(9 + (k % 4) * 0.05), ...exit(14)] }),
    ),
    txt("all", 80, 320, 1120, "All 300K in the same second: a **reconnect storm**", 28, { tone: "bad", keys: [...enter(9.5), ...exit(14)] }),
    code("bo", 160, 260, 960, 70, "retry in  random(0, 2^attempt) seconds", { size: 24, keys: enter(15) }),
    para("p2", 160, 360, 960, "**Jitter** spreads the reconnects out. Drain gateways slowly on deploys.", 26, { tone: "ok", keys: enter(18) }),
  ],
  say: [
    [0.3, "Now a gateway crashes, with three hundred thousand sockets."],
    [3, "No message is lost: anything not yet delivered is already stored. The phones just reconnect and sync."],
    [9, "The danger is that they all reconnect in the same second, swamping the other gateways. That is a reconnect storm."],
    [15, "The fix is random backoff. Each phone waits a random time that grows with each attempt, so reconnects spread out."],
    [21, "Deploys work the same way: drain a gateway slowly, instead of cutting everyone off at once."],
  ],
};

const presence: Scene = {
  id: "presence",
  title: "Presence and typing",
  dur: 28,
  actors: [
    code("p", 80, 90, 600, 60, "presence:bob = online   ttl 60s", { size: 22, keys: enter(0.3) }),
    para("p1", 80, 180, 1120, "**Soft state**: heartbeats refresh it. A dead phone just expires.", 26, { keys: enter(3) }),
    para("p2", 80, 260, 1120, "Push changes only to people with that chat **open**, not all 500 contacts.", 26, { keys: enter(10) }),
    chip("ty", 80, 360, 340, "Bob is typing…", "ghost", { size: 24, keys: enter(17) }),
    para("p3", 450, 366, 760, "Never stored, never retried, gone after a few seconds.", 25, { tone: "ghost", keys: enter(17) }),
  ],
  say: [
    [0.3, "Last, online status. It is a key with an expiry, refreshed by heartbeats."],
    [3, "If a phone dies, nobody has to announce it. The key simply expires."],
    [10, "And don't broadcast it to every contact. Send it only to people who have that chat open right now."],
    [17, "Typing indicators are even lighter: never stored, never retried, and they vanish after a few seconds."],
  ],
};

const recap = recapScene(
  [
    "Gateways hold sockets; a **registry** says where each device is",
    "**Store, then ✓**: the tick is a promise",
    "Per-conversation **sequence numbers** for order and gaps",
    "Retries + **dedupe by clientMsgId** = exactly one copy",
    "**Sync from lastSeq** is the real delivery; push is a hint",
  ],
  [
    "Gateways hold the sockets, and a registry says where each device is.",
    "Store the message before sending the tick.",
    "Order each conversation with its own sequence numbers.",
    "Retry, and dedupe by the client's message id.",
    "And remember that sync is the real delivery. Live pushes just make it instant.",
  ],
  "Now open the message delivery playground in this lesson, and try losing an ack yourself.",
);

const spec: ExplainerSpec = {
  slug: "chat-system",
  title: "Chat",
  subtitle: "Never lost, never twice, in order",
  scenes: [intro, shape, path, order, dedupe, sync, groups, storm, presence, recap],
};

export default spec;
