"use client";

import { useState } from "react";
import { Inline } from "../Inline";
import { Hint } from "./ui";

/* MySQL → MongoDB: how relational rows become documents, how row-level CDC
   events become document updates, and what each modelling choice costs. */

type Items = "embed" | "ref";
type Cust = "ref" | "snapshot";
type Ids = "keep" | "objectid";
type Money = "decimal" | "cents" | "double";
type Dates = "utc" | "local";

const ROWS = {
  customers: [["7", "Asha Rao", "asha@example.com", "2024-03-02 10:15:00"]],
  orders: [["1001", "7", "PAID", "1499.90", "2026-11-28 21:40:05"]],
  order_items: [
    ["5001", "1001", "BOOK-42", "2", "499.95"],
    ["5002", "1001", "MUG-07", "1", "500.00"],
  ],
};
const COLS = {
  customers: ["id INT", "name VARCHAR", "email VARCHAR", "created_at DATETIME"],
  orders: ["id BIGINT", "customer_id FK", "status ENUM", "total DECIMAL(10,2)", "created_at DATETIME"],
  order_items: ["id INT", "order_id FK", "sku VARCHAR", "qty INT", "price DECIMAL(10,2)"],
};

const EVENTS = [
  { id: "item-insert", label: "INSERT order_items (new line in order 1001)", row: "order_items {id: 5003, order_id: 1001, sku: 'PEN-01', qty: 3, price: 20.00}" },
  { id: "status", label: "UPDATE orders SET status='SHIPPED'", row: "orders {id: 1001, status: 'PAID' → 'SHIPPED'}" },
  { id: "item-delete", label: "DELETE order_items id=5002", row: "order_items {id: 5002, order_id: 1001}" },
  { id: "email", label: "UPDATE customers SET email (customer 7)", row: "customers {id: 7, email → 'asha.rao@example.com'}" },
];

function money(v: string, m: Money) {
  if (m === "decimal") return `NumberDecimal("${v}")`;
  if (m === "cents") return String(Math.round(parseFloat(v) * 100));
  return String(parseFloat(v));
}
function date(v: string, d: Dates) {
  return d === "utc" ? `ISODate("${new Date(v.replace(" ", "T") + "+05:30").toISOString()}")` : `ISODate("${v.replace(" ", "T")}Z")`;
}

export function SqlToMongo() {
  const [items, setItems] = useState<Items>("embed");
  const [cust, setCust] = useState<Cust>("ref");
  const [ids, setIds] = useState<Ids>("keep");
  const [m, setM] = useState<Money>("decimal");
  const [d, setD] = useState<Dates>("utc");
  const [ev, setEv] = useState("item-insert");

  const [o] = ROWS.orders;
  const [c] = ROWS.customers;
  const idOf = (n: string) => (ids === "keep" ? n : `ObjectId("6750…${n.slice(-2)}")`);
  const itemDoc = (r: string[], indent: string) =>
    `${indent}{ ${items === "ref" ? `_id: ${idOf(r[0])}, orderId: ${idOf(r[1])}, ` : `legacyItemId: ${r[0]}, `}sku: "${r[2]}", qty: ${r[3]}, price: ${money(r[4], m)} }`;

  const orderLines = [
    "// orders collection",
    "{",
    `  _id: ${idOf(o[0])},${ids === "objectid" ? `\n  legacyId: ${o[0]},` : ""}`,
    cust === "ref" ? `  customerId: ${idOf(o[1])},` : `  customer: { id: ${idOf(o[1])}, name: "${c[1]}", email: "${c[2]}" },  // snapshot at order time`,
    `  status: "${o[2]}",`,
    `  total: ${money(o[3], m)},`,
    `  createdAt: ${date(o[4], d)},`,
    ...(items === "embed" ? ["  items: [", ...ROWS.order_items.map((r, i) => itemDoc(r, "    ") + (i < ROWS.order_items.length - 1 ? "," : "")), "  ]"] : []),
    "}",
  ];
  const extra = [
    ...(items === "ref" ? ["", "// order_items collection", ...ROWS.order_items.map((r) => itemDoc(r, ""))] : []),
    ...(cust === "ref" ? ["", "// customers collection", `{ _id: ${idOf(c[0])}, name: "${c[1]}", email: "${c[2]}", createdAt: ${date(c[3], d)} }`] : []),
  ];

  const sqlRead = "SELECT o.*, i.sku, i.qty, i.price, c.name\nFROM orders o\nJOIN order_items i ON i.order_id = o.id\nJOIN customers c ON c.id = o.customer_id\nWHERE o.id = 1001;";
  const mongoRead =
    items === "embed" && cust === "snapshot"
      ? `db.orders.findOne({ _id: ${idOf("1001")} })\n// one read: everything is in the document`
      : items === "embed"
      ? `db.orders.findOne({ _id: ${idOf("1001")} })\ndb.customers.findOne({ _id: ${idOf("7")} })\n// or one aggregate with $lookup on customerId`
      : `db.orders.aggregate([\n  { $match: { _id: ${idOf("1001")} } },\n  { $lookup: { from: "order_items", localField: "_id", foreignField: "orderId", as: "items" } }${cust === "ref" ? `,\n  { $lookup: { from: "customers", localField: "customerId", foreignField: "_id", as: "customer" } }` : ""}\n])\n// joins come back as $lookup: slower than embedding`;

  const write = (() => {
    const oid = idOf("1001");
    switch (ev) {
      case "item-insert":
        return items === "embed"
          ? { op: `db.orders.updateOne({ _id: ${oid} },\n  { $push: { items: { legacyItemId: 5003, sku: "PEN-01", qty: 3, price: ${money("20.00", m)} } },\n    $inc: { total: ${money("60.00", m)} } })`, note: "A row in a **child** table becomes an update to the **parent** document. The transformer must route all events for order 1001, from both `orders` and `order_items`, to the **same Kafka partition** (key = order id, not the row's own id), or they can apply out of order." }
          : { op: `db.order_items.insertOne({ _id: ${idOf("5003")}, orderId: ${oid}, sku: "PEN-01", qty: 3, price: ${money("20.00", m)} })`, note: "Referenced model: a one-to-one copy of the row. Simple to migrate, but reads now need `$lookup`." };
      case "status":
        return { op: `db.orders.updateOne({ _id: ${oid} }, { $set: { status: "SHIPPED" } })`, note: "Straight field update. Use the binlog position or a version field so an older event can never overwrite a newer one." };
      case "item-delete":
        return items === "embed"
          ? { op: `db.orders.updateOne({ _id: ${oid} },\n  { $pull: { items: { legacyItemId: 5002 } } })`, note: "To delete an embedded item you need a stable key **inside** the array, so keep the old row id (`legacyItemId`) on each embedded item." }
          : { op: `db.order_items.deleteOne({ _id: ${idOf("5002")} })`, note: "Direct delete. Don't forget deletes: a backfill-only copy would keep this row forever." };
      default:
        return cust === "snapshot"
          ? { op: `db.customers.updateOne({ _id: ${idOf("7")} }, { $set: { email: "asha.rao@example.com" } })\n// orders keep the old email: snapshot at order time`, note: "With a **snapshot**, decide on purpose whether old orders should change. If they must, one customer update fans out to **every** order document (`updateMany`), which can be millions of writes." }
          : { op: `db.customers.updateOne({ _id: ${idOf("7")} }, { $set: { email: "asha.rao@example.com" } })`, note: "Referenced: one update, exactly like MySQL." };
    }
  })();

  const warnings: [string, "bad" | "ok" | "good"][] = [
    items === "embed" ? ["Embedded items: one read per order and atomic single-document updates. Fine while arrays stay bounded (MongoDB documents max out at **16 MB**).", "good"] : ["Referenced items: easy 1:1 migration, but every order read needs `$lookup` or two queries.", "ok"],
    cust === "snapshot" ? ["Customer snapshot: fast reads, but customer changes don't reach old orders (often correct for invoices).", "ok"] : ["Customer reference: no duplication; a second lookup when you need the name.", "good"],
    ids === "keep" ? ["Numeric `_id` kept: existing URLs, foreign keys and caches keep working. New inserts need an ID generator (no AUTO_INCREMENT in MongoDB).", "good"] : ["New ObjectIds: store `legacyId` with a unique index so old links and incoming CDC events can still be matched.", "ok"],
    m === "double" ? ["Doubles for money: `0.1 + 0.2 = 0.30000000000000004`. Totals stop matching MySQL's DECIMAL and verification fails.", "bad"] : m === "cents" ? ["Integer cents: exact and fast; every reader must remember the unit.", "good"] : ["Decimal128: exact, mirrors MySQL DECIMAL.", "good"],
    d === "local" ? ["DATETIME copied as if it were UTC: MySQL stored IST wall-clock time, so every timestamp is now **5h30m off**.", "bad"] : ["DATETIME converted from the server's time zone (IST) to UTC.", "good"],
  ];

  const Seg = <T extends string>({ v, set, opts }: { v: T; set: (x: T) => void; opts: [T, string][] }) => (
    <div className="pg-seg">{opts.map(([k, l]) => <button key={k} className={v === k ? "is-active" : ""} onClick={() => set(k)}>{l}</button>)}</div>
  );

  return (
    <div className="widget s2m">
      <div className="s2m-controls">
        <label>order_items <Seg v={items} set={setItems} opts={[["embed", "embed in order"], ["ref", "own collection"]]} /></label>
        <label>customer <Seg v={cust} set={setCust} opts={[["ref", "reference"], ["snapshot", "embed snapshot"]]} /></label>
        <label>ids <Seg v={ids} set={setIds} opts={[["keep", "keep numeric"], ["objectid", "new ObjectId"]]} /></label>
        <label>money <Seg v={m} set={setM} opts={[["decimal", "Decimal128"], ["cents", "int cents"], ["double", "double"]]} /></label>
        <label>dates <Seg v={d} set={setD} opts={[["utc", "convert to UTC"], ["local", "copy as-is"]]} /></label>
      </div>

      <div className="s2m-grid">
        <div>
          <div className="panel-label">MySQL: 3 tables</div>
          {(Object.keys(ROWS) as (keyof typeof ROWS)[]).map((t) => (
            <div key={t} className="s2m-table">
              <b>{t}</b>
              <table>
                <thead><tr>{COLS[t].map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>{ROWS[t].map((r) => <tr key={r[0]}>{r.map((x, i) => <td key={i}>{x}</td>)}</tr>)}</tbody>
              </table>
            </div>
          ))}
        </div>
        <div>
          <div className="panel-label">MongoDB: {1 + (items === "ref" ? 1 : 0) + (cust === "ref" ? 1 : 0)} collection(s)</div>
          <pre className="s2m-doc">{[...orderLines, ...extra].join("\n")}</pre>
        </div>
      </div>

      <div className="s2m-grid">
        <div>
          <div className="panel-label">Read an order: before</div>
          <pre className="s2m-doc is-sql">{sqlRead}</pre>
        </div>
        <div>
          <div className="panel-label">After</div>
          <pre className="s2m-doc">{mongoRead}</pre>
        </div>
      </div>

      <div className="panel-label">A change arrives from the MySQL binlog (CDC): what does the transformer write?</div>
      <div className="chips">
        {EVENTS.map((e) => <button key={e.id} className={`chip-btn small ${ev === e.id ? "is-active" : ""}`} onClick={() => setEv(e.id)}>{e.label}</button>)}
      </div>
      <div className="s2m-grid">
        <div>
          <div className="panel-label">Row event</div>
          <pre className="s2m-doc is-sql">{EVENTS.find((e) => e.id === ev)!.row}</pre>
        </div>
        <div>
          <div className="panel-label">MongoDB operation</div>
          <pre className="s2m-doc">{write.op}</pre>
        </div>
      </div>
      <Hint><Inline text={write.note} /></Hint>

      <div className="panel-label">What your choices mean</div>
      <ul className="s2m-warn">
        {warnings.map(([w, tone], i) => <li key={i} className={`cmp-verdict cmp-${tone}`}><span><Inline text={w} /></span></li>)}
      </ul>
    </div>
  );
}
