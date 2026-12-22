import { at, enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * A payment system, explained from zero: idempotency keys end to end, a guarded state machine,
 * what a PSP timeout really means, webhooks that arrive twice or out of order, a double-entry
 * ledger written in one transaction, and nightly reconciliation.
 */

const intro = introScene(
  "Payment System",
  "never lose it, never take it twice",
  "Idempotency · state machine · timeouts · ledger · reconciliation",
  "💳 🧾 ⚖️ 🔁",
  [
    [0.4, "Designing a payment system like Stripe, explained from zero in about four minutes."],
    [5, "Two rules: never lose money, and never charge anyone twice."],
  ],
);

const idem: Scene = {
  id: "idem",
  title: "Idempotency keys",
  dur: 36,
  actors: [
    emo("u", 60, 110, "🛒", 56, { keys: enter(0.3) }),
    arrow("a1", 140, 120, 424, 120, { text: "Pay · key k-81", keys: drawIn(1.5) }),
    arrow("a2", 140, 170, 424, 170, { text: "retry · key k-81", tone: "warn", keys: drawIn(6) }),
    box("svc", 430, 90, 330, 120, "Payment service", { size: 27, sub: "keys table", tone: "info", keys: enter(1.5) }),
    arrow("a3", 766, 150, 914, 150, { text: "key k-81", keys: drawIn(3) }),
    box("psp", 920, 90, 280, 120, "Card network", { size: 26, sub: "PSP", tone: "ok", keys: enter(3) }),
    chip("r", 430, 250, 770, "k-81 seen before → return the stored result, charge nothing", "ok", { size: 21, keys: enter(9) }),
    para("p1", 60, 350, 1160, "The client makes the key **once per checkout**, and sends the same key on every retry.", 25, { keys: enter(15) }),
    para("p2", 60, 440, 1160, "Pass a key to the PSP too, so a retry from your side can't charge twice either.", 25, { tone: "ghost", keys: enter(22) }),
  ],
  say: [
    [0.3, "A shopper clicks pay. The request carries an idempotency key, made once for this checkout."],
    [3, "The payment service sends the charge on to the card network."],
    [6, "The response gets lost, so the app retries, with the same key."],
    [9, "The service finds that key in its table and returns the stored result. Nothing is charged a second time."],
    [15, "The rule is: one key per checkout, never a new key per retry. A fresh key on retry is exactly how double charges happen."],
    [22, "And the service passes its own key to the PSP, so its own retries are safe too."],
  ],
};

const states: Scene = {
  id: "states",
  title: "A guarded state machine",
  dur: 32,
  actors: [
    ...(["created", "authorised", "captured", "refunded"] as const).map((s, k): Actor =>
      chip(`s${k}`, 60 + k * 300, 90, 250, s, (["ghost", "info", "ok", "warn"] as Tone[])[k], { size: 23, keys: enter(0.5 + k * 1.2) }),
    ),
    ...[0, 1, 2].map((k): Actor => arrow(`t${k}`, 316 + k * 300, 116, 354 + k * 300, 116, { keys: drawIn(1.2 + k * 1.2, 0.2) })),
    code("c", 60, 200, 1160, 80, "UPDATE payments SET state='captured'\n WHERE id=$p AND state='authorised'", { size: 22, keys: enter(8) }),
    para("p1", 60, 320, 1160, "Every move names the state it expects. 0 rows changed? Someone already moved it.", 25, { keys: enter(14) }),
    para("p2", 60, 410, 1160, "A late \"failed\" can't undo a capture. A second capture changes nothing.", 25, { tone: "ok", keys: enter(21) }),
  ],
  say: [
    [0.3, "Each payment moves through fixed states: created, authorised, captured, and maybe refunded."],
    [8, "Every move is a conditional update. Capture this payment, but only if it is still authorised."],
    [14, "If zero rows change, someone else already moved it, so do nothing."],
    [21, "That way a late failure message can't undo a capture, and a second capture is harmless."],
  ],
};

const timeout: Scene = {
  id: "timeout",
  title: "When the PSP times out",
  dur: 34,
  actors: [
    box("svc", 60, 80, 300, 110, "Payment service", { size: 26, tone: "info", keys: enter(0.3) }),
    arrow("a", 366, 135, 784, 135, { text: "charge… no answer", tone: "warn", keys: drawIn(1) }),
    box("psp", 790, 80, 300, 110, "PSP", { size: 30, sub: "did it charge?", tone: "warn", keys: enter(1) }),
    chip("bad", 60, 240, 520, "Mark failed and let them retry", "bad", { size: 22, keys: [...enter(6), at(9, { strike: true })] }),
    para("b", 620, 246, 600, "The first charge may have gone through. Charged twice.", 23, { tone: "bad", keys: enter(6.5) }),
    chip("good", 60, 330, 520, "Mark unknown, then ask the PSP", "ok", { size: 22, keys: enter(14) }),
    para("g", 620, 336, 600, "Look the charge up by key until you know.", 23, { tone: "ok", keys: enter(14.5) }),
    para("p", 60, 440, 1160, "A timeout means **unknown**, not failed.", 28, { keys: enter(22) }),
  ],
  say: [
    [0.3, "The hardest moment: the service sends a charge, and the PSP never answers."],
    [6, "The tempting move is to mark it failed and let the shopper try again. But the first charge may have gone through, and now they pay twice."],
    [14, "Instead, mark the payment unknown, and keep asking the PSP about that key until you know what happened."],
    [22, "A timeout means unknown. Never treat it as failed."],
  ],
};

const webhooks: Scene = {
  id: "webhooks",
  title: "Webhooks arrive late, twice, out of order",
  dur: 30,
  actors: [
    ...(["captured", "authorised", "captured"] as const).map((e, k): Actor =>
      chip(`w${k}`, 60, 80 + k * 70, 380, `event ${k + 1}: ${e}`, "info", {
        size: 21,
        keys: [...enter(0.5 + k * 1.5), at(9 + k * 2.5, { tone: (k === 0 ? "ok" : "ghost") as Tone, text: k === 0 ? "event 1: applied" : `event ${k + 1}: ignored` })],
      }),
    ),
    para("r1", 500, 150, 720, "Store each event id; skip ones you've seen.", 25, { keys: enter(11.5) }),
    para("r2", 500, 230, 720, "Never move a state **backwards**.", 25, { keys: enter(14) }),
    para("p", 60, 340, 1160, "Then fetch the current state from the PSP, instead of trusting the order events arrive in.", 25, { tone: "ok", keys: enter(20) }),
  ],
  say: [
    [0.3, "The PSP also tells you what happened through webhooks. They can arrive late, twice, or in the wrong order."],
    [9, "Apply the first. A stale authorised event after the capture is ignored…"],
    [11.5, "…because the event id is stored and checked, and a duplicate is skipped."],
    [14, "And states only move forward."],
    [20, "When in doubt, fetch the current state from the PSP, rather than trusting the order things arrived in."],
  ],
};

const ledger: Scene = {
  id: "ledger",
  title: "Double-entry ledger",
  dur: 34,
  actors: [
    code("c", 60, 70, 760, 160, "BEGIN\n  debit   customer_card    $50\n  credit  merchant_balance $48.50\n  credit  fees             $1.50\nCOMMIT", { size: 22, keys: enter(0.5) }),
    chip("sum", 880, 120, 340, "debits = credits", "ok", { size: 24, keys: enter(7) }),
    para("p1", 60, 290, 1160, "Entries are **only appended**. A refund is new entries, never an edit.", 25, { keys: enter(12) }),
    para("p2", 60, 380, 1160, "All lines of one payment commit **together**. A crash can't leave half of it.", 25, { tone: "ok", keys: enter(19) }),
  ],
  say: [
    [0.3, "Money is recorded in a double-entry ledger. Every movement takes from one account and gives to another."],
    [7, "The debits and credits of every payment always add up to the same amount. If they don't, you have a bug."],
    [12, "Entries are only ever appended. A refund is new entries, never an edit to old ones."],
    [19, "And all the lines of one payment are written in one transaction, so a crash never leaves half a payment behind."],
  ],
};

const recon: Scene = {
  id: "recon",
  title: "Reconciliation",
  dur: 28,
  actors: [
    box("ours", 60, 80, 360, 110, "Our ledger", { size: 28, tone: "info", keys: enter(0.3) }),
    box("theirs", 860, 80, 360, 110, "PSP settlement file", { size: 26, tone: "info", keys: enter(0.3) }),
    arrow("a", 426, 135, 854, 135, { text: "match every line, nightly", keys: drawIn(3) }),
    chip("m1", 60, 250, 560, "charged, but we said failed", "bad", { size: 21, keys: enter(9) }),
    chip("m2", 660, 250, 560, "we captured, they have nothing", "warn", { size: 21, keys: enter(10) }),
    para("p", 60, 360, 1160, "Every mismatch becomes a ticket, or an automatic fix. Nothing is left to chance.", 25, { tone: "ok", keys: enter(16) }),
  ],
  say: [
    [0.3, "Last, the safety net. Every night, compare your ledger with the settlement file from the PSP."],
    [3, "Line by line."],
    [9, "It finds the rare cases every other step missed: someone charged when you said it failed, or a capture the PSP never saw."],
    [16, "Each mismatch becomes a fix or a ticket. With money, you check everything."],
  ],
};

const recap = recapScene(
  [
    "One **idempotency key** per checkout, passed to the PSP",
    "States move **forward only**, by conditional updates",
    "A timeout means **unknown**: look it up",
    "Webhooks: **dedupe** by id, ignore stale ones",
    "**Double-entry**, append-only, one transaction",
    "**Reconcile** with the PSP every night",
  ],
  [
    "One idempotency key per checkout, passed on to the PSP.",
    "States move forward only, through conditional updates.",
    "A timeout means unknown, so look it up.",
    "Webhooks are deduplicated, and stale ones ignored.",
    "A double-entry ledger, append-only, written in one transaction.",
    "And reconcile with the PSP every night.",
  ],
  "Now open the payments playground in this lesson, and try a timeout treated as a failure.",
);

const spec: ExplainerSpec = {
  slug: "payment-system",
  title: "Payment System",
  subtitle: "Never lose it, never take it twice",
  scenes: [intro, idem, states, timeout, webhooks, ledger, recon, recap],
};

export default spec;
