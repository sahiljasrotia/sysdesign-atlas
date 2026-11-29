import { Topic } from "@/lib/types";

export const lld: Topic[] = [
  {
    slug: "lld-approach",
    title: "How to Approach an LLD Round",
    level: "Core",
    minutes: 8,
    summary: "A structured method for 60–90 minute machine-coding/OOD rounds: requirements → entities → relationships → APIs → code → extensibility.",
    tags: ["framework", "ood"],
    sections: [
      {
        h: "Steps",
        items: [
          "**Clarify** functional scope and constraints (concurrency? persistence? scale?).",
          "**Identify entities** (nouns) and **behaviours** (verbs). Draw a quick class diagram.",
          "Define **interfaces first**; inject dependencies; keep classes small and cohesive.",
          "Pick patterns only when they solve a real variation point (Strategy for pricing, State for lifecycle, Observer for events).",
          "Write runnable code with a demo/driver; handle edge cases and thread safety explicitly.",
          "Finish with **extensibility** talk: how would you add feature X without modifying existing classes?",
        ],
      },
      {
        h: "What seniors are judged on",
        items: ["Clean abstractions and naming", "Correct concurrency handling", "Testability", "Not over-engineering — justify every pattern"],
      },
    ],
    questions: ["When is a design pattern over-engineering?"],
  },
  {
    slug: "solid",
    title: "SOLID & Clean Design Principles",
    level: "Core",
    minutes: 10,
    summary: "SOLID with concrete examples, plus DRY, KISS, YAGNI, composition over inheritance, and Law of Demeter.",
    tags: ["solid", "oop", "principles"],
    sections: [
      {
        h: "SOLID",
        items: [
          "**S**ingle Responsibility — one reason to change (InvoicePrinter ≠ InvoiceRepository).",
          "**O**pen/Closed — extend via new classes (new `PaymentStrategy`), not editing switch statements.",
          "**L**iskov Substitution — subtypes must honor the base contract (Square extends Rectangle breaks it).",
          "**I**nterface Segregation — small role interfaces (`Readable`, `Writable`) over fat ones.",
          "**D**ependency Inversion — depend on abstractions; inject `NotificationSender`, not `SmtpClient`.",
        ],
      },
      { h: "Also", items: ["Composition over inheritance", "Tell, don't ask", "Make illegal states unrepresentable (types, enums, value objects)"] },
    ],
    questions: ["Give an LSP violation you've seen in production code."],
  },
  {
    slug: "design-patterns",
    title: "Design Patterns That Actually Show Up",
    level: "Core",
    minutes: 15,
    summary: "The ~12 GoF patterns that matter in interviews and real codebases, with when-to-use guidance.",
    tags: ["patterns", "gof"],
    sections: [
      { h: "Creational", items: ["**Factory / Abstract Factory** — create families of objects behind an interface.", "**Builder** — complex immutable objects with many optional fields.", "**Singleton** — use sparingly; prefer DI container scope."] },
      { h: "Structural", items: ["**Adapter** — wrap a third-party API (PSP, SMS provider).", "**Decorator** — add behaviour (logging, caching, retries) without subclassing.", "**Facade** — simple API over a complex subsystem.", "**Proxy** — lazy loading, access control, remote calls."] },
      {
        h: "Behavioral",
        items: [
          "**Strategy** — interchangeable algorithms (pricing, parking fee, rate limiting).",
          "**Observer / Pub-Sub** — event notifications.",
          "**State** — lifecycle-driven behaviour (vending machine, order).",
          "**Command** — encapsulate requests (undo/redo, job queues).",
          "**Chain of Responsibility** — middleware, approval flows, ATM dispensers.",
          "**Template Method** — fixed skeleton, variable steps.",
        ],
      },
    ],
    code: {
      lang: "java",
      src: `interface PricingStrategy { Money price(Booking b); }

class SurgePricing implements PricingStrategy {
  private final PricingStrategy base; private final double multiplier;
  SurgePricing(PricingStrategy base, double m) { this.base = base; this.multiplier = m; }
  public Money price(Booking b) { return base.price(b).times(multiplier); } // decorator + strategy
}`,
    },
    questions: ["Strategy vs State — what's the difference?", "Where would you use Decorator in a microservice client?"],
  },
  {
    slug: "concurrency",
    title: "Concurrency for LLD Rounds",
    level: "Advanced",
    minutes: 14,
    summary: "Locks, atomics, producer-consumer, read-write locks, deadlock avoidance and thread-safe data structures.",
    tags: ["concurrency", "threads", "locks"],
    sections: [
      {
        h: "Toolkit",
        items: [
          "`synchronized` / `ReentrantLock` (tryLock with timeout), `ReadWriteLock` for read-heavy state.",
          "Atomics & CAS (`AtomicLong`, `ConcurrentHashMap.compute`) for counters and maps.",
          "`BlockingQueue` for producer-consumer; `ExecutorService` / virtual threads (Java 21) for task execution.",
          "Deadlock avoidance: global lock ordering, tryLock, minimize lock scope.",
          "Fine-grained locking: lock per entity (per seat, per parking spot) instead of a global lock.",
        ],
      },
    ],
    code: {
      lang: "java",
      src: `class BoundedBlockingQueue<T> {
  private final Deque<T> q = new ArrayDeque<>(); private final int cap;
  private final ReentrantLock lock = new ReentrantLock();
  private final Condition notFull = lock.newCondition(), notEmpty = lock.newCondition();
  BoundedBlockingQueue(int cap) { this.cap = cap; }
  void put(T t) throws InterruptedException {
    lock.lock(); try { while (q.size() == cap) notFull.await(); q.addLast(t); notEmpty.signal(); }
    finally { lock.unlock(); }
  }
  T take() throws InterruptedException {
    lock.lock(); try { while (q.isEmpty()) notEmpty.await(); T t = q.removeFirst(); notFull.signal(); return t; }
    finally { lock.unlock(); }
  }
}`,
    },
    questions: ["Implement a thread-safe LRU cache.", "Design a multi-threaded web crawler with a fixed thread pool."],
  },
  {
    slug: "lru-cache",
    title: "LRU / LFU Cache",
    level: "Core",
    minutes: 10,
    summary: "HashMap + doubly linked list for O(1) LRU; frequency buckets for LFU; thread-safety and TTL extensions.",
    tags: ["cache", "data-structures"],
    code: {
      lang: "java",
      src: `class LRUCache<K, V> {
  private final int cap; private final Map<K, Node<K, V>> map = new HashMap<>();
  private final Node<K, V> head = new Node<>(null, null), tail = new Node<>(null, null);
  LRUCache(int cap) { this.cap = cap; head.next = tail; tail.prev = head; }
  synchronized V get(K k) { var n = map.get(k); if (n == null) return null; moveToFront(n); return n.val; }
  synchronized void put(K k, V v) {
    var n = map.get(k);
    if (n != null) { n.val = v; moveToFront(n); return; }
    if (map.size() == cap) { var lru = tail.prev; unlink(lru); map.remove(lru.key); }
    n = new Node<>(k, v); map.put(k, n); addFront(n);
  }
  private void moveToFront(Node<K, V> n) { unlink(n); addFront(n); }
  private void unlink(Node<K, V> n) { n.prev.next = n.next; n.next.prev = n.prev; }
  private void addFront(Node<K, V> n) { n.next = head.next; n.prev = head; head.next.prev = n; head.next = n; }
  static class Node<K, V> { K key; V val; Node<K, V> prev, next; Node(K k, V v) { key = k; val = v; } }
}`,
    },
    sections: [
      { h: "Extensions", items: ["**LFU**: map key→node, map freq→LinkedHashSet, track minFreq.", "TTL: store expiry, lazy eviction on get + background sweeper.", "Concurrency: segment the cache (striped locks) like ConcurrentHashMap."] },
    ],
    questions: ["Make the eviction policy pluggable.", "How would you make it scale across machines?"],
  },
  {
    slug: "parking-lot",
    title: "Parking Lot",
    level: "Core",
    minutes: 15,
    summary: "Multi-level lot with spot types, pluggable spot allocation and fee strategies, entry/exit gates and concurrency.",
    tags: ["ood", "strategy", "classic"],
    diagram: `ParkingLot ─1..*─► Level ─1..*─► ParkingSpot {type, isFree}
     │                                  ▲
     ├── EntryGate ─► SpotAllocationStrategy (nearest, by type)
     ├── ExitGate  ─► FeeStrategy (hourly, flat, weekend) ─► PaymentProcessor
     └── TicketRepository : Ticket {id, vehicle, spot, entryTime}`,
    sections: [
      {
        h: "Key points",
        items: [
          "Vehicle types (bike, car, truck) map to compatible spot types.",
          "`SpotAllocationStrategy` and `FeeStrategy` interfaces — Open/Closed for new rules.",
          "Concurrent gates: atomically claim spots (per-level lock or `compareAndSet` on spot state).",
          "Display boards subscribe to spot changes (Observer).",
        ],
      },
    ],
    questions: ["Add EV charging spots with per-kWh billing.", "How do two entry gates avoid assigning the same spot?"],
  },
  {
    slug: "elevator",
    title: "Elevator System",
    level: "Advanced",
    minutes: 15,
    summary: "Elevator state machine, request dispatching strategies (SCAN/LOOK), and controller design.",
    tags: ["state", "scheduling"],
    sections: [
      {
        h: "Key points",
        items: [
          "Elevator `State`: IDLE, MOVING_UP, MOVING_DOWN, DOORS_OPEN, MAINTENANCE.",
          "Each car keeps two sorted sets: up-stops and down-stops (LOOK algorithm).",
          "`DispatchStrategy` picks a car for hall calls: nearest same-direction car, least load, zoning.",
          "Controller runs a tick loop or event-driven simulation; thread-safe request queues.",
        ],
      },
    ],
    questions: ["How would you optimize for morning rush hour in an office building?"],
  },
  {
    slug: "splitwise",
    title: "Expense Sharing (Splitwise-style)",
    level: "Core",
    minutes: 12,
    summary: "Users, groups, expenses with split types, balance sheets and debt simplification.",
    tags: ["ood", "graph", "strategy"],
    sections: [
      {
        h: "Key points",
        items: [
          "`Split` strategy: EQUAL, EXACT, PERCENT — validate totals.",
          "Balance map `Map<UserId, Map<UserId, Money>>` or net balance per user.",
          "**Debt simplification**: compute net balances, greedily match max creditor with max debtor (min transactions is NP-hard in general).",
          "Use `BigDecimal` / integer minor units for money; handle rounding remainder deterministically.",
        ],
      },
    ],
    questions: ["How do you handle multi-currency expenses?"],
  },
  {
    slug: "movie-booking",
    title: "Movie Ticket Booking (BookMyShow-style)",
    level: "Advanced",
    minutes: 15,
    summary: "Cinemas, shows, seats, seat locking with TTL, payment flow and concurrency-safe booking.",
    tags: ["concurrency", "ood"],
    sections: [
      {
        h: "Key points",
        items: [
          "Entities: City, Cinema, Screen, Seat, Movie, Show, ShowSeat(status), Booking, Payment.",
          "`SeatLockProvider` interface: in-memory (with expiry) or Redis-based implementation.",
          "Lock seats atomically as a set (all-or-nothing); release on timeout or payment failure.",
          "Booking state: CREATED → PENDING_PAYMENT → CONFIRMED / EXPIRED / CANCELLED.",
        ],
      },
    ],
    questions: ["Two users select overlapping seats at the same time — walk through the code path."],
  },
  {
    slug: "rate-limiter-lld",
    title: "Rate Limiter (LLD)",
    level: "Core",
    minutes: 10,
    summary: "Pluggable algorithms behind an interface, per-client buckets, thread-safety and config reloading.",
    tags: ["strategy", "concurrency"],
    code: {
      lang: "java",
      src: `interface RateLimiter { boolean allow(String clientId); }

class TokenBucketLimiter implements RateLimiter {
  private final long capacity; private final double refillPerNano;
  private final ConcurrentHashMap<String, Bucket> buckets = new ConcurrentHashMap<>();
  TokenBucketLimiter(long capacity, double perSecond) { this.capacity = capacity; this.refillPerNano = perSecond / 1e9; }
  public boolean allow(String id) {
    return buckets.computeIfAbsent(id, k -> new Bucket(capacity)).tryConsume(capacity, refillPerNano);
  }
  static final class Bucket {
    private double tokens; private long last = System.nanoTime();
    Bucket(long cap) { tokens = cap; }
    synchronized boolean tryConsume(long cap, double rate) {
      long now = System.nanoTime(); tokens = Math.min(cap, tokens + (now - last) * rate); last = now;
      if (tokens >= 1) { tokens -= 1; return true; } return false;
    }
  }
}`,
    },
    sections: [{ h: "Extensions", items: ["Evict idle buckets (Caffeine with expireAfterAccess).", "Rules engine: per-endpoint, per-tier limits loaded from config."] }],
    questions: ["Make it work across a fleet of 50 servers."],
  },
  {
    slug: "vending-machine",
    title: "Vending Machine / ATM",
    level: "Core",
    minutes: 10,
    summary: "State pattern for lifecycle, Chain of Responsibility for cash dispensing, inventory management.",
    tags: ["state", "chain-of-responsibility"],
    sections: [
      {
        h: "Key points",
        items: [
          "States: Idle → HasMoney → Dispensing → (ReturnChange) → Idle. Each state rejects invalid actions.",
          "ATM dispenser: chain of note handlers (2000 → 500 → 100) with greedy dispensing and availability checks.",
          "Inventory with thread-safe decrement; admin restock mode.",
        ],
      },
    ],
    questions: ["How do you handle a power failure mid-dispense?"],
  },
  {
    slug: "connect-four",
    title: "Connect Four (Game Design)",
    level: "Core",
    minutes: 12,
    summary: "A classic game-modelling round: board state, turns, move validation, win detection and making the rules extensible.",
    tags: ["ood", "game", "state"],
    sections: [
      { h: "Key points", items: [
        "Entities: `Game`, `Board` (7×6 grid), `Player`, `Disc`, `Move`; `GameState` = IN_PROGRESS / WON / DRAW.",
        "`dropDisc(col)` finds the lowest empty row in O(rows); reject full columns and moves out of turn.",
        "**Win check only around the last move**: count consecutive discs in 4 directions (−, |, \\, /) → O(1) per move.",
        "Keep rules in a `WinCondition` strategy (connect-N, variants) and players behind an interface (human, AI).",
        "Undo via a move stack (Command pattern); serialize the move list to replay or persist a game.",
      ] },
    ],
    code: {
      lang: "java",
      src: `boolean wins(int r, int c, Disc d) {
  int[][] dirs = {{0,1},{1,0},{1,1},{1,-1}};
  for (int[] v : dirs) {
    int n = 1 + count(r, c, v[0], v[1], d) + count(r, c, -v[0], -v[1], d);
    if (n >= 4) return true;
  }
  return false;
}
int count(int r, int c, int dr, int dc, Disc d) {
  int n = 0; r += dr; c += dc;
  while (inBounds(r, c) && grid[r][c] == d) { n++; r += dr; c += dc; }
  return n;
}`,
    },
    questions: ["How would you support an N×M board with connect-K?", "Add an AI opponent without changing Game."],
  },
  {
    slug: "amazon-locker",
    title: "Amazon Locker",
    level: "Advanced",
    minutes: 14,
    summary: "Assign packages to lockers by size, issue pickup codes, handle expiry and returns, and stay correct when two deliveries race for the last slot.",
    tags: ["ood", "concurrency", "allocation"],
    sections: [
      { h: "Key points", items: [
        "Entities: `LockerLocation`, `Locker` (size S/M/L, state), `Package`, `Reservation`, `AccessCode`.",
        "`SlotAllocationStrategy`: smallest locker that fits, falling back to larger sizes.",
        "Reserve atomically (CAS on locker state) so two couriers can't take the same compartment.",
        "Access codes are random, single-use, expire after N days → package returned; notify via an `Observer` / notification service.",
        "Separate the hardware controller (open door) behind an interface for testing.",
      ] },
    ],
    questions: ["A courier arrives with a package but no locker of that size is free. What happens?"],
  },
  {
    slug: "file-system",
    title: "In-memory File System",
    level: "Advanced",
    minutes: 14,
    summary: "Directories and files as a tree (Composite pattern): path resolution, mkdir -p, ls, read/write, move and permissions.",
    tags: ["ood", "composite", "tree"],
    sections: [
      { h: "Key points", items: [
        "**Composite**: `Node` (name, parent, metadata) → `Directory` (children map) and `File` (content buffer).",
        "Path resolution splits on '/', walks from the root, and handles `.`/`..`; `mkdir -p` creates missing parents.",
        "`ls` sorts children; `find` / `du` are recursive traversals (Visitor pattern).",
        "Concurrency: a read-write lock per node, or lock ordering by path for moves to avoid deadlocks.",
        "Extensions: symlinks (cycle detection), permissions (ACL per node), quotas.",
      ] },
    ],
    questions: ["Implement mv /a/b /c/d atomically.", "How would you add symbolic links without infinite loops?"],
  },
  {
    slug: "logger-pubsub",
    title: "Logging Framework & In-Memory Pub/Sub",
    level: "Advanced",
    minutes: 12,
    summary: "Appenders, levels, async logging with ring buffers; topics, subscribers, offsets and back-pressure for pub/sub.",
    tags: ["observer", "async", "concurrency"],
    sections: [
      {
        h: "Logger",
        items: ["Logger → Filter(level) → Formatter → Appenders (console, file, remote) — Chain/Observer.", "Async appender with bounded queue; drop/ block policy when full.", "Rolling files by size/time."] },
      {
        h: "Pub/Sub",
        items: ["Topic holds an append-only list; each subscriber tracks its own offset (Kafka-like).", "Consumers run on their own threads; support reset offset / replay.", "Back-pressure via bounded buffers per subscriber."] },
    ],
    questions: ["Design a Kafka-like in-memory message queue with consumer groups."],
  },
];
