import { enter, type Actor, type ExplainerSpec, type Tone } from "../engine";
import { arrow, box, chip, code, drawIn, emo, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Security and multi-tenancy, explained from zero: login with OIDC vs delegated access with OAuth2,
 * short-lived tokens and why JWTs are hard to revoke, RBAC → ABAC → relationship-based permissions,
 * service identity with mTLS, and tenant isolation (pool, bridge, silo) with noisy-neighbour limits.
 */

const intro = introScene(
  "Security & Multi-tenancy",
  "who are you, what may you do",
  "Login · tokens · permissions · service identity · tenants",
  "🔐 🪪 🏢 🧱",
  [
    [0.4, "Security and multi-tenancy, explained from zero in about three minutes."],
    [4.5, "Every request answers two questions: who is this, and what are they allowed to do?"],
  ],
);

const identity: Scene = {
  id: "identity",
  title: "Logging in",
  dur: 32,
  actors: [
    emo("u", 60, 200, "🙋", 50, { keys: enter(0.3) }),
    box("idp", 300, 80, 320, 100, "Identity provider", { size: 24, sub: "OIDC login", tone: "info", keys: enter(0.5) }),
    arrow("a1", 150, 210, 294, 140, { text: "sign in", keys: drawIn(1) }),
    box("app", 300, 300, 320, 100, "Your app", { size: 24, tone: "a", keys: enter(6) }),
    arrow("a2", 460, 186, 460, 294, { tone: "ok", text: "token", keys: drawIn(6) }),
    chip("at", 700, 110, 520, "access token: 15 minutes", "ok", { size: 21, keys: enter(11) }),
    chip("rt", 700, 200, 520, "refresh token: gets a new one", "info", { size: 21, keys: enter(14) }),
    para("p", 700, 300, 520, "A stolen access token is only useful **for minutes**.", 23, { tone: "ghost", keys: enter(19) }),
  ],
  say: [
    [0.3, "Don't build login yourself. The user signs in with an identity provider, using OpenID Connect."],
    [6, "Your app receives a token that says who they are."],
    [11, "Keep access tokens short-lived, say fifteen minutes…"],
    [14, "…and use a refresh token to get a new one quietly."],
    [19, "Then a stolen access token is only useful for a few minutes. OAuth is the related standard for letting one app act on a user's behalf in another."],
  ],
};

const jwt: Scene = {
  id: "jwt",
  title: "JWT or session?",
  dur: 26,
  actors: [
    chip("j", 60, 90, 540, "JWT: checked without a lookup", "a", { size: 22, keys: enter(0.3) }),
    para("j1", 60, 180, 540, "Fast, but **can't be taken back** before it expires.", 23, { tone: "warn", keys: enter(5) }),
    chip("s", 660, 90, 560, "Session id: looked up each time", "info", { size: 22, keys: enter(10) }),
    para("s1", 660, 180, 560, "One more lookup, but **revoked instantly**.", 23, { tone: "ok", keys: enter(13) }),
    para("p", 60, 320, 1160, "With JWTs: short expiry, plus a deny-list for emergencies.", 24, { keys: enter(18) }),
  ],
  say: [
    [0.3, "A JWT carries its own signed claims, so any server can check it without a lookup."],
    [5, "But once issued, it can't be taken back until it expires."],
    [10, "A session id needs a lookup on every request…"],
    [13, "…but you can revoke it instantly."],
    [18, "If you use JWTs, keep them short-lived, and keep a small deny-list for emergencies."],
  ],
};

const authz: Scene = {
  id: "authz",
  title: "Permissions",
  dur: 30,
  actors: [
    chip("r", 60, 90, 360, "Roles", "info", { size: 23, keys: enter(0.3) }),
    para("r1", 60, 170, 360, "admin, editor, viewer", 22, { tone: "ghost", keys: enter(0.6) }),
    chip("a", 460, 90, 360, "Attributes", "a", { size: 23, keys: enter(7) }),
    para("a1", 460, 170, 360, "same department, work hours", 22, { tone: "ghost", keys: enter(7.3) }),
    chip("rel", 860, 90, 360, "Relationships", "ok", { size: 23, keys: enter(13) }),
    para("rel1", 860, 170, 360, "Ana can edit this doc because she's in the folder's team", 22, { tone: "ghost", keys: enter(13.3) }),
    para("p", 60, 330, 1160, "Drive-style sharing needs **relationships** (Zanzibar, OpenFGA).", 24, { keys: enter(21) }),
  ],
  say: [
    [0.3, "Authorization grows in steps. Roles first: admin, editor, viewer."],
    [7, "Then attributes, like the same department or working hours."],
    [13, "Then relationships: Ana can edit this document because she belongs to the team that owns its folder."],
    [21, "Sharing like Google Drive needs that last kind. Google's Zanzibar and open-source OpenFGA are built for it."],
  ],
};

const services: Scene = {
  id: "services",
  title: "Services prove who they are too",
  dur: 22,
  actors: [
    box("a", 60, 110, 320, 100, "orders", { size: 26, tone: "info", keys: enter(0.3) }),
    arrow("m", 386, 160, 894, 160, { tone: "ok", text: "mutual TLS: both sides show a certificate", keys: drawIn(1) }),
    box("b", 900, 110, 320, 100, "payments", { size: 26, tone: "a", keys: enter(1) }),
    para("p", 60, 280, 1160, "Being inside the network proves **nothing**. Every call is authenticated.", 24, { keys: enter(9) }),
  ],
  say: [
    [0.3, "Services need identities too. With mutual TLS, both sides of every call show a certificate."],
    [9, "Being inside your network proves nothing on its own. Every call is authenticated, and secrets live in a secrets manager, never in code."],
  ],
};

const TENANCY: [string, string, Tone][] = [
  ["Pool", "shared tables + tenant_id + row-level security", "ok"],
  ["Bridge", "a schema per tenant", "info"],
  ["Silo", "a database or whole stack per tenant", "a"],
];
const tenants: Scene = {
  id: "tenants",
  title: "Isolating tenants",
  dur: 34,
  actors: [
    ...TENANCY.flatMap(([k, t, tone], i): Actor[] => [
      chip(`k${i}`, 60, 80 + i * 90, 260, k, tone, { size: 23, keys: enter(0.5 + i * 5) }),
      para(`t${i}`, 360, 90 + i * 90, 860, t, 23, { keys: enter(0.8 + i * 5) }),
    ]),
    code("q", 60, 360, 1160, 56, "every tenant: own rate limits and quotas · big customers: own keys, own cell", { size: 20, keys: enter(17) }),
    para("p", 60, 450, 1160, "Cheaper and simpler at the top; **stronger isolation** at the bottom.", 23, { tone: "ghost", keys: enter(25) }),
  ],
  say: [
    [0.3, "A SaaS product serves many customers, called tenants, from one system. The cheapest model is the pool: shared tables, a tenant id on every row, and row-level security."],
    [5, "In the middle, a bridge: a separate schema per tenant."],
    [10, "And the most isolated, a silo: a separate database, or a whole stack, per tenant."],
    [17, "Whatever the model, give every tenant its own rate limits, so one noisy customer can't slow the rest. Large customers may get their own encryption keys and their own cell."],
    [25, "Pools are cheaper and simpler. Silos isolate better."],
  ],
};

const recap = recapScene(
  [
    "Log in with **OIDC**; short-lived access tokens",
    "JWTs are fast but **hard to revoke**",
    "Roles → attributes → **relationships**",
    "**mTLS**: every service call is authenticated",
    "Tenants: **pool, bridge, silo**, plus per-tenant limits",
  ],
  [
    "Log in through an identity provider, with short-lived access tokens.",
    "JWTs are fast to check, but hard to revoke.",
    "Permissions grow from roles, to attributes, to relationships.",
    "Every service call is authenticated with mutual TLS.",
    "And isolate tenants with a pool, a bridge, or a silo, plus per-tenant limits.",
  ],
  "Now try the practice questions at the end of this lesson, starting with Drive-style sharing.",
);

const spec: ExplainerSpec = {
  slug: "security-multitenancy",
  title: "Security & Multi-tenancy",
  subtitle: "Who are you, what may you do",
  scenes: [intro, identity, jwt, authz, services, tenants, recap],
};

export default spec;
