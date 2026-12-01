import { Guide } from "@/lib/types";

export const lldGuides: Record<string, Guide> = {
  "lld/lld-approach": {
    intro: [
      "A low-level design (LLD) or machine-coding interview asks you to design the **classes, interfaces and interactions** of a small system, such as a parking lot or elevator, and often write working code in 60–90 minutes. It tests object-oriented modelling, clean code and handling of edge cases, not distributed systems.",
      "Interviewers look for clear entities, sensible responsibilities, extensibility (new vehicle types, new pricing rules) and correct behaviour under concurrency when relevant. A repeatable approach keeps you from getting lost in details.",
    ],
    analogy:
      "It's like designing a board game before building it. First list the pieces and rules, then decide who is responsible for what (the dice, the board, the players), then write the rulebook in a way that new pieces can be added later without rewriting everything.",
    how: [
      "**Clarify requirements:** core use cases, actors and constraints. Write 4–6 bullet points.",
      "**Identify entities:** the nouns (Vehicle, Spot, Ticket, Floor) and their key attributes.",
      "**Assign responsibilities:** the verbs; which class owns which behaviour. Keep classes small and cohesive.",
      "**Define interfaces and relationships:** composition vs inheritance; introduce interfaces where behaviour varies (pricing, strategy).",
      "**Write the code:** start with the main flow end to end, then edge cases, then concurrency and tests.",
    ],
    example: {
      title: "first 5 minutes of a parking lot",
      lines: [
        "Requirements: multiple floors; spot sizes S/M/L; issue ticket on entry; pay on exit; show free spots per floor.",
        "Entities: `ParkingLot`, `Floor`, `Spot`, `Vehicle`, `Ticket`, `PricingStrategy`, `PaymentProcessor`.",
        "Variation points → interfaces: `SpotAssignmentStrategy` (nearest, by floor) and `PricingStrategy` (hourly, flat).",
      ],
    },
    terms: [
      ["Entity", "A domain object with identity, like a Ticket or Vehicle."],
      ["Responsibility", "The behaviour a class owns and is accountable for."],
      ["Cohesion", "How focused a class is on a single purpose."],
      ["Coupling", "How much classes depend on each other's details."],
      ["Composition", "Building objects from other objects (has-a) rather than inheritance (is-a)."],
    ],
    mistakes: [
      "Starting to code without listing requirements and entities.",
      "God classes (a `ParkingLotManager` that does everything).",
      "Deep inheritance trees where composition or strategies would be simpler.",
      "Ignoring concurrency when two users can grab the same spot or seat.",
    ],
    inPractice: [
      "Machine-coding rounds at Flipkart, Uber, Swiggy, Atlassian and Amazon follow this format.",
      "The same skills apply to real code reviews: clear boundaries and extension points.",
    ],
    takeaways: [
      "Requirements → entities → responsibilities → interfaces → code.",
      "Use interfaces where behaviour varies.",
      "Finish a working main flow before polishing.",
    ],
  },

  "lld/solid": {
    intro: [
      "**SOLID** is five design principles that make object-oriented code easier to change: **S**ingle responsibility, **O**pen/closed, **L**iskov substitution, **I**nterface segregation and **D**ependency inversion. They're guidelines rather than laws, and they appear in nearly every LLD interview.",
      "The common thread is managing change: code should be organized so a new requirement means adding a small piece, not editing many fragile places.",
    ],
    analogy:
      "Think of a well-designed kitchen. Each appliance does one job (single responsibility), you can plug in a new appliance without rewiring the house (open/closed), any kettle works in any socket (Liskov), the toaster doesn't need a dishwasher's controls (interface segregation), and appliances depend on a standard socket, not the specific power plant (dependency inversion).",
    how: [
      "**Single Responsibility:** a class should have one reason to change. Split `Invoice` calculation from `InvoicePrinter` and `InvoiceRepository`.",
      "**Open/Closed:** add new behaviour by adding classes (new `PaymentMethod`), not by editing a growing `if/else` chain.",
      "**Liskov Substitution:** a subclass must work anywhere its parent does, without surprises or stronger preconditions.",
      "**Interface Segregation:** prefer several small interfaces (`Printer`, `Scanner`) over one fat one that forces empty implementations.",
      "**Dependency Inversion:** high-level code depends on abstractions (`NotificationSender`), with concrete classes injected.",
    ],
    example: {
      title: "open/closed in pricing",
      lines: [
        "Before: `if (type == WEEKEND) ... else if (type == HOLIDAY) ... else if (type == MEMBER) ...` edited every time a rule is added.",
        "After: interface `PricingRule { apply(price) }` with `WeekendRule`, `HolidayRule`, `MemberRule`.",
        "Adding a festival discount = one new class, no edits to tested code.",
      ],
    },
    terms: [
      ["Single Responsibility", "A class has one reason to change."],
      ["Open/Closed", "Open for extension, closed for modification."],
      ["Liskov Substitution", "Subtypes must be usable wherever their base type is expected."],
      ["Interface Segregation", "Clients shouldn't depend on methods they don't use."],
      ["Dependency Inversion", "Depend on abstractions; inject concrete implementations."],
    ],
    mistakes: [
      "Over-applying SOLID: interfaces for everything, even with one implementation that will never change.",
      "The classic Liskov violation: `Square extends Rectangle` where setting width changes height.",
      "Creating dependencies with `new` inside business logic, making it impossible to test.",
    ],
    inPractice: [
      "Spring and .NET dependency injection are built around dependency inversion.",
      "Plugin systems (IDE extensions, payment providers) rely on open/closed design.",
    ],
    takeaways: [
      "SOLID is about making change cheap and safe.",
      "Prefer small classes and small interfaces.",
      "Apply where change is likely, not everywhere.",
    ],
  },

  "lld/design-patterns": {
    intro: [
      "Design patterns are proven, named solutions to recurring design problems. Knowing them gives you a shared vocabulary (\"let's use a strategy here\") and a toolbox for LLD interviews. They fall into three groups: **creational** (how objects are created), **structural** (how they're composed) and **behavioural** (how they interact).",
      "You don't need all 23 classic patterns. A handful (Strategy, Observer, Factory, Builder, Singleton, Decorator, State, Command, Adapter) cover most interview problems.",
    ],
    analogy:
      "Design patterns are like common chess openings. You don't invent a new opening every game; you recognize the situation and play a well-known move that experienced players understand immediately.",
    how: [
      "**Strategy:** swap algorithms behind an interface (pricing, spot assignment, payment).",
      "**Observer:** notify subscribers when something changes (display boards, event listeners).",
      "**Factory / Builder:** centralize object creation; Builder for objects with many optional fields.",
      "**State:** move state-specific behaviour into state classes (vending machine, elevator, order status).",
      "**Decorator / Adapter / Command:** add behaviour by wrapping, convert one interface into another, and encapsulate actions (undo/redo, queued jobs).",
    ],
    example: {
      title: "picking patterns for a vending machine",
      lines: [
        "Behaviour changes by mode (idle, has coin, dispensing) → **State** pattern instead of a giant switch.",
        "Different payment types (coins, card, UPI) → **Strategy**.",
        "Notify the admin when stock is low → **Observer**.",
      ],
    },
    terms: [
      ["Strategy", "Encapsulates interchangeable algorithms behind one interface."],
      ["Observer", "Subscribers are notified automatically when a subject changes."],
      ["Factory", "Creates objects without exposing creation logic to the caller."],
      ["Builder", "Constructs complex objects step by step."],
      ["State", "Lets an object change behaviour when its internal state changes."],
      ["Decorator", "Wraps an object to add behaviour without changing its class."],
    ],
    mistakes: [
      "Forcing patterns where a simple function would do.",
      "Singletons as hidden global state, which makes testing hard.",
      "Naming classes after patterns (`PaymentStrategyFactoryManager`) instead of the domain.",
    ],
    inPractice: [
      "Java I/O streams use Decorator; GUI toolkits use Observer; Spring uses Factory and Proxy heavily.",
      "Redux reducers and command queues are Command/State ideas in modern code.",
    ],
    takeaways: [
      "Learn the core handful and the problem each solves.",
      "State and Strategy appear in most LLD problems.",
      "Patterns serve clarity; never add them for show.",
    ],
  },

  "lld/concurrency": {
    intro: [
      "Concurrency is about correctly handling several things happening at once: multiple threads updating the same data, many users booking the same seat, background tasks running alongside requests. Bugs here are subtle because they depend on timing and often don't show up in tests.",
      "The core tools are **locks** (mutexes), **atomic operations**, **thread-safe collections**, **immutability** and **message passing**. The core dangers are **race conditions**, **deadlocks** and **starvation**.",
    ],
    analogy:
      "A shared kitchen with several cooks: if two cooks grab the last egg at the same time, someone's recipe fails (race condition). If cook A holds the pan waiting for the spatula and cook B holds the spatula waiting for the pan, nobody cooks (deadlock).",
    how: [
      "Identify **shared mutable state** and the invariants that must hold (e.g. a seat is booked by at most one user).",
      "Protect each invariant with a **lock** or an **atomic** operation (compare-and-swap, `AtomicInteger`, `ConcurrentHashMap.compute`).",
      "Keep critical sections short and never call slow external services while holding a lock.",
      "Avoid deadlocks by acquiring multiple locks in a **consistent global order**, or use `tryLock` with timeouts.",
      "Prefer immutable objects and thread-confined data; use executors and queues instead of raw threads.",
    ],
    example: {
      title: "two users booking seat A1",
      lines: [
        "Thread 1 checks `seat.isFree()` → true. Thread 2 checks `seat.isFree()` → true.",
        "Both set `seat.bookedBy = me` → **double booking**.",
        "Fix: `synchronized(seat) { if (free) book(); }` or an atomic `compareAndSet(FREE, BOOKED)`; only one thread wins.",
      ],
    },
    terms: [
      ["Race condition", "Behaviour depends on the unpredictable timing of threads."],
      ["Mutex / lock", "Ensures only one thread at a time runs a critical section."],
      ["Deadlock", "Threads wait on each other forever, holding resources the others need."],
      ["Compare-and-swap (CAS)", "Atomic update that succeeds only if the value is unchanged."],
      ["Visibility", "Whether a write by one thread is seen by others (volatile, memory barriers)."],
      ["Thread pool", "A fixed set of reusable threads executing submitted tasks."],
    ],
    mistakes: [
      "Check-then-act without holding a lock across both steps.",
      "Locking on the wrong object, or a different object in each method.",
      "Global locks that serialize everything and destroy throughput.",
    ],
    inPractice: [
      "Java's `java.util.concurrent`, Go's channels and Rust's ownership model are three different answers to the same problems.",
      "Databases use the same ideas: row locks, MVCC and optimistic concurrency.",
    ],
    takeaways: [
      "Find shared mutable state and guard its invariants.",
      "Short critical sections; consistent lock order.",
      "Prefer atomics, concurrent collections and immutability.",
    ],
  },

  "lld/lru-cache": {
    intro: [
      "An **LRU (Least Recently Used) cache** holds a fixed number of items and, when full, evicts the item that hasn't been used for the longest time. It's a classic interview problem because the obvious solutions are slow, and the right one combines two data structures to get **O(1)** `get` and `put`.",
      "The standard design uses a **hash map** (key → node) for instant lookup and a **doubly linked list** ordered by recency so moving and removing nodes is constant time.",
    ],
    analogy:
      "Think of a small desk that fits only 5 books. Each time you use a book, you put it on top of the pile. When you need room for a new book, you remove the one at the bottom, which you haven't touched in the longest time.",
    how: [
      "Keep a `HashMap<Key, Node>` and a doubly linked list with dummy **head** (most recent) and **tail** (least recent).",
      "`get(key)`: if absent, return miss. Otherwise unlink the node and move it to the head; return its value.",
      "`put(key, value)`: if present, update value and move to head.",
      "If new and the cache is full, remove the node before the tail and delete its key from the map; then insert the new node at the head.",
      "For thread safety, wrap operations in a lock or use segmented caches.",
    ],
    example: {
      title: "capacity 3",
      lines: [
        "put A, put B, put C → order (recent → old): C B A.",
        "get A → A C B. put D → cache full → evict **B** (least recent) → D A C.",
        "Each step is O(1): one map lookup plus a few pointer changes.",
      ],
    },
    terms: [
      ["LRU", "Evicts the least recently used item."],
      ["LFU", "Evicts the least frequently used item."],
      ["Doubly linked list", "Each node points to both previous and next, allowing O(1) removal."],
      ["Sentinel nodes", "Dummy head/tail nodes that remove edge cases in list operations."],
      ["Hit / miss", "Whether a requested key was found in the cache."],
    ],
    mistakes: [
      "Using an array or singly linked list, making removal O(n).",
      "Forgetting to remove the evicted key from the map.",
      "Not updating recency on `put` of an existing key.",
    ],
    inPractice: [
      "Java's `LinkedHashMap` with access order is an LRU cache in a few lines.",
      "Redis, CPU caches and database buffer pools use LRU or approximations of it.",
    ],
    takeaways: [
      "HashMap + doubly linked list = O(1) get and put.",
      "Move to front on every access; evict from the back.",
      "Sentinel nodes keep the code simple.",
    ],
  },

  "lld/parking-lot": {
    intro: [
      "The parking lot is the most famous LLD problem. You design a system that tracks spots across floors, assigns the right size spot to each vehicle, issues tickets, calculates fees and frees spots on exit, often with several entry and exit gates operating at once.",
      "It tests entity modelling, use of **strategies** for assignment and pricing, and **concurrency** so two gates don't assign the same spot.",
    ],
    analogy:
      "It's like a hotel for cars. The front desk (entry gate) checks what kind of room is needed, assigns an available one, gives a key card (ticket), and at checkout (exit gate) calculates the bill based on how long you stayed.",
    how: [
      "Entities: `ParkingLot` → `Floor` → `Spot` (size, isFree), `Vehicle` (type), `Ticket` (spot, entry time), `Gate`.",
      "On entry, a `SpotAssignmentStrategy` finds a free compatible spot (e.g. nearest to the gate, smallest that fits).",
      "Assigning a spot must be **atomic**: lock the spot or use per-floor free-spot queues with thread-safe removal.",
      "On exit, a `PricingStrategy` computes the fee from the duration and vehicle type; payment is processed and the spot is released.",
      "A display board **observes** spot changes to show free counts per floor and type.",
    ],
    example: {
      title: "fee calculation",
      lines: [
        "Car enters 09:10, leaves 12:40 → 3.5 h → billed as 4 hours.",
        "Hourly strategy: first hour ₹50, then ₹30/hour → 50 + 3 × 30 = **₹140**.",
        "Switching to a flat weekend rate means injecting a different `PricingStrategy`, with no other code change.",
      ],
    },
    terms: [
      ["Spot assignment strategy", "Pluggable policy for choosing a parking spot."],
      ["Pricing strategy", "Pluggable policy for calculating the fee."],
      ["Ticket", "Record linking a vehicle, spot and entry time."],
      ["Observer", "Pattern used to update display boards when spots change."],
      ["Atomic assignment", "Ensuring a spot can only be given to one vehicle."],
    ],
    mistakes: [
      "Vehicle subclasses containing parking logic; keep behaviour in services and strategies.",
      "Scanning all spots on every entry; keep free-spot sets per type.",
      "Two gates assigning the same spot due to unsynchronized check-and-set.",
    ],
    inPractice: [
      "Real parking systems use sensors per spot and central servers with similar models.",
      "This problem is a staple at Amazon, Uber, Flipkart and many machine-coding rounds.",
    ],
    takeaways: [
      "Strategies for assignment and pricing.",
      "Free-spot pools per type for O(1) assignment.",
      "Atomic allocation for concurrent gates.",
    ],
  },

  "lld/elevator": {
    intro: [
      "An elevator system moves one or more cars between floors in response to hall calls (up/down buttons on floors) and car calls (floor buttons inside). The design challenge is the **scheduling algorithm** that decides which car serves which request and in what order, while keeping the design extensible.",
      "Elevators are a natural fit for the **State** pattern (moving up, moving down, idle, doors open, maintenance) and the **Strategy** pattern (dispatch algorithm).",
    ],
    analogy:
      "An elevator is like a bus on a vertical route. It keeps going in one direction picking up and dropping off passengers whose stops are on the way, and only turns around when there are no more stops ahead.",
    how: [
      "Entities: `ElevatorSystem`, `ElevatorCar` (current floor, direction, state, stop set), `Request` (floor, direction), `Dispatcher`.",
      "Hall calls go to the `Dispatcher`, which uses a strategy to choose the best car (e.g. nearest car moving toward the request).",
      "Each car keeps sorted stops; with the **SCAN/LOOK** algorithm it serves all stops in its current direction before reversing.",
      "A **state machine** controls behaviour: Idle → MovingUp/MovingDown → DoorsOpen → Idle, plus Maintenance/Emergency.",
      "A simulation loop ticks time forward, moving cars a floor at a time and opening doors at stops.",
    ],
    example: {
      title: "LOOK scheduling",
      lines: [
        "Car at floor 3 moving up with stops {5, 8}. A new request comes from floor 6 going up.",
        "6 is on the way → inserted → serves 5, 6, 8, then reverses if there are lower stops.",
        "A request at floor 2 going up waits until the car reverses, or is assigned to another car.",
      ],
    },
    terms: [
      ["Hall call", "A request from a floor button (up or down)."],
      ["Car call", "A request from a button inside the elevator."],
      ["SCAN / LOOK", "Algorithms that serve requests in one direction before reversing."],
      ["Dispatcher", "Component that assigns hall calls to cars."],
      ["State pattern", "Encapsulates behaviour for each elevator state in its own class."],
    ],
    mistakes: [
      "First-come-first-served scheduling that makes the car bounce between distant floors.",
      "One huge class with switch statements on state.",
      "Ignoring capacity, door timing, and emergency/maintenance modes.",
    ],
    inPractice: [
      "Modern buildings use destination dispatch: you enter your floor in the lobby and are assigned a car.",
      "Otis, KONE and Schindler use optimization algorithms to minimize waiting and travel time.",
    ],
    takeaways: [
      "State pattern for car behaviour, Strategy for dispatch.",
      "LOOK scheduling avoids zig-zagging.",
      "Model time with a tick-based simulation.",
    ],
  },

  "lld/splitwise": {
    intro: [
      "Splitwise lets groups track shared expenses and figures out who owes whom. You add an expense (\"Alice paid ₹1,200 for dinner, split among 4\"), and the app keeps balances and suggests the fewest payments to settle up.",
      "The design covers different **split types** (equal, exact amounts, percentages), keeping **balances** per pair or per person, and **simplifying debts** to minimize the number of transactions.",
    ],
    analogy:
      "It's like a shared notebook on a group trip where every bill is written down with who paid and who benefited. At the end, instead of everyone paying everyone, the group works out the shortest list of payments that makes everyone even.",
    how: [
      "Entities: `User`, `Group`, `Expense` (payer, amount, splits), `Split` (user, amount), `BalanceSheet`.",
      "`SplitStrategy` implementations: `EqualSplit`, `ExactSplit`, `PercentSplit`, each validating totals.",
      "Adding an expense updates **net balances**: payer +amount, each participant −share.",
      "**Debt simplification:** match the biggest creditor with the biggest debtor repeatedly (greedy with heaps).",
      "Handle money in **integer minor units** (paise/cents) and distribute rounding remainders deterministically.",
    ],
    example: {
      title: "settling a trip",
      lines: [
        "Net balances: Alice +600, Bob −200, Carol −300, Dan −100.",
        "Greedy settlement: Carol → Alice 300, Bob → Alice 200, Dan → Alice 100.",
        "**3 payments** instead of up to 6 if everyone paid back each person they owed individually.",
      ],
    },
    terms: [
      ["Net balance", "Total a user is owed minus what they owe."],
      ["Split strategy", "Rule for dividing an expense among participants."],
      ["Debt simplification", "Reducing the number of payments needed to settle a group."],
      ["Minor units", "Storing money as integers of the smallest currency unit."],
      ["Rounding remainder", "Leftover paise/cents when an amount doesn't divide evenly."],
    ],
    mistakes: [
      "Using floating-point numbers for money.",
      "Percent splits that don't add up to 100% (or exact splits that don't match the total).",
      "Recomputing balances from all expenses on every read instead of maintaining them incrementally.",
    ],
    inPractice: [
      "Splitwise, Tricount and Google Pay's split features use similar models.",
      "The minimum-transactions problem is NP-hard in general, so apps use greedy heuristics.",
    ],
    takeaways: [
      "Strategies for split types with validation.",
      "Maintain net balances; simplify greedily.",
      "Integer money and deterministic rounding.",
    ],
  },

  "lld/movie-booking": {
    intro: [
      "A movie booking system (BookMyShow, Fandango) lets users browse movies, pick a show at a theatre, choose seats on a seat map and pay. The critical requirement is that **two people can never book the same seat**, even when they click at the same moment.",
      "The LLD focuses on modelling theatres, screens, shows and seats, a **temporary seat lock** while the user pays, and clean status transitions for bookings.",
    ],
    analogy:
      "When you point to a seat at a cinema counter, the clerk puts a \"reserved\" tag on it while you pay. If you walk away without paying, the tag is removed after a few minutes and someone else can take the seat.",
    how: [
      "Entities: `Movie`, `Theatre`, `Screen`, `Seat` (row, number, type), `Show` (movie, screen, time), `ShowSeat` (status per show), `Booking`.",
      "A user selects seats; `SeatLockService` locks the `ShowSeat`s for that user for ~10 minutes, atomically and all-or-nothing.",
      "Payment runs; on success the booking is `CONFIRMED` and seats become `BOOKED`; on failure or timeout the locks are released.",
      "Pricing varies by seat type and show time via a `PricingStrategy`.",
      "Concurrency: lock acquisition uses synchronized maps or database conditional updates on `ShowSeat` status.",
    ],
    example: {
      title: "lock expiry",
      lines: [
        "Ravi locks seats F7 and F8 at 7:00:00; lock expires at 7:10:00.",
        "Priya tries F8 at 7:02 → rejected (locked). Ravi's payment fails at 7:04 → locks released.",
        "Priya retries at 7:05 → success.",
      ],
    },
    terms: [
      ["Show seat", "A seat's status for a specific show, separate from the physical seat."],
      ["Seat lock", "Temporary hold on seats during checkout, with an expiry."],
      ["Booking status", "Pending → Confirmed / Cancelled / Expired."],
      ["All-or-nothing lock", "Lock all requested seats or none of them."],
      ["Pricing strategy", "Pluggable rule for seat prices."],
    ],
    mistakes: [
      "Storing seat status on the physical `Seat` instead of per show.",
      "Locking seats one by one and leaving partial locks on failure.",
      "No lock expiry, so abandoned checkouts block seats.",
    ],
    inPractice: [
      "BookMyShow and Fandango use seat holds with timeouts during payment.",
      "The same model applies to flights, concerts and restaurant tables.",
    ],
    takeaways: [
      "Separate physical seats from per-show seat status.",
      "Atomic, all-or-nothing, expiring seat locks.",
      "Clear booking state transitions.",
    ],
  },

  "lld/rate-limiter-lld": {
    intro: [
      "Designing a rate limiter at the class level means building a component that decides, per client, whether each request is allowed. It's a great LLD problem because it combines **algorithm choice**, **clean interfaces** (so algorithms can be swapped) and **thread safety**.",
      "Common algorithms are token bucket, leaky bucket, fixed window counter, sliding window log and sliding window counter. A good design hides them behind one interface.",
    ],
    analogy:
      "It's like a turnstile at a stadium that only lets a certain number of people through per minute. You can swap the turnstile mechanism (token-based, timed gates) without changing how fans walk up and try to enter.",
    how: [
      "Define `interface RateLimiter { boolean allow(String clientId); }`.",
      "Implement `TokenBucketLimiter`, `SlidingWindowLimiter` and so on, each with its own config (capacity, refill rate, window).",
      "Store per-client state in a `ConcurrentHashMap<String, Bucket>`; update each bucket atomically (synchronized or CAS).",
      "Use a `RateLimiterFactory` or config to choose algorithm per API or plan.",
      "Inject a **clock** interface so tests can control time; evict idle client state to bound memory.",
    ],
    example: {
      title: "sliding window counter",
      lines: [
        "Limit 100/min. Previous minute had 80 requests; current minute so far has 30; we're 25% into the current minute.",
        "Estimate = 30 + 80 × 0.75 = **90** → allowed (under 100).",
        "This avoids the fixed-window burst problem with only two counters per client.",
      ],
    },
    terms: [
      ["Token bucket", "Tokens refill steadily; each request consumes one; allows bursts."],
      ["Fixed window", "Counts requests per calendar window; simple but bursty at edges."],
      ["Sliding window log", "Stores timestamps of each request; precise but memory-heavy."],
      ["Sliding window counter", "Weighted mix of current and previous window counts."],
      ["Injectable clock", "Abstracting time so behaviour can be tested deterministically."],
    ],
    mistakes: [
      "Non-atomic read-modify-write on counters across threads.",
      "Using `System.currentTimeMillis()` directly, making tests flaky.",
      "Never evicting state for inactive clients (memory leak).",
    ],
    inPractice: [
      "Guava's `RateLimiter` and Resilience4j implement these algorithms in Java.",
      "Gateways like Envoy and Kong offer local and distributed rate limiting.",
    ],
    takeaways: [
      "One interface, many algorithms (Strategy).",
      "Thread-safe per-client state with atomic updates.",
      "Inject the clock and bound memory.",
    ],
  },

  "lld/vending-machine": {
    intro: [
      "A vending machine accepts money, lets the user select a product, dispenses it and returns change. It's the textbook example of the **State pattern**, because the same action (pressing a button, inserting a coin) does different things depending on the machine's current state.",
      "The design also covers inventory, change-making with limited coins, and cancellation/refund paths.",
    ],
    analogy:
      "A vending machine behaves like a polite shopkeeper with moods: when idle, they wait for money; once paid, they wait for your choice; while handing over a product, they ignore new requests until done.",
    how: [
      "States: `Idle`, `HasMoney`, `Dispensing`, `OutOfService`, all implementing `VendingState { insertCoin(), selectProduct(), cancel(), dispense() }`.",
      "The `VendingMachine` context holds the current state, inventory, balance and coin box, and delegates actions to the state.",
      "Inserting coins in `Idle` moves to `HasMoney`; selecting a product checks stock and balance, then moves to `Dispensing`.",
      "After dispensing, compute **change** greedily from available coins; if exact change isn't possible, refuse or refund.",
      "`cancel()` in `HasMoney` refunds the balance and returns to `Idle`.",
    ],
    example: {
      title: "a purchase",
      lines: [
        "Product costs ₹35. User inserts ₹20 + ₹20 → balance ₹40 → state `HasMoney`.",
        "Selects the product → stock OK, balance OK → `Dispensing` → product released.",
        "Change ₹5 returned from the coin box → state `Idle`. If no ₹5 coin was available, the purchase is refused before dispensing.",
      ],
    },
    terms: [
      ["State pattern", "Each state is a class implementing the same interface with state-specific behaviour."],
      ["Context", "The object (vending machine) that holds and switches the current state."],
      ["Transition", "Moving from one state to another in response to an event."],
      ["Change-making", "Returning the correct change using available denominations."],
      ["Inventory", "Products and their counts per slot."],
    ],
    mistakes: [
      "One big `switch(state)` in every method.",
      "Dispensing before verifying that change can be returned.",
      "Allowing actions in invalid states (selecting a product with no money inserted).",
    ],
    inPractice: [
      "Embedded controllers in real vending and ticket machines are explicit state machines.",
      "The same approach models order lifecycles, ATMs and traffic lights.",
    ],
    takeaways: [
      "State pattern removes sprawling conditionals.",
      "Validate stock, balance and change before dispensing.",
      "Every action is defined for every state, even if it just rejects.",
    ],
  },

  "lld/connect-four": {
    intro: [
      "Connect Four is a two-player game on a 6×7 grid: players take turns dropping discs into columns, and the first to connect four in a row horizontally, vertically or diagonally wins. As an LLD problem it tests clean game modelling, turn management and an efficient **win check**.",
      "Good designs separate the **board** (state and rules) from **players** (human or AI) and the **game** loop, so you can add bots, different board sizes or undo without rewrites.",
    ],
    analogy:
      "It's like a referee watching a game: the board holds the pieces, the players make moves, and the referee checks after each move whether it was legal and whether someone just won.",
    how: [
      "Entities: `Board` (grid, `dropDisc(col, colour)` → row), `Player` (interface: `chooseColumn(board)`), `Game` (players, turn, status).",
      "`dropDisc` finds the lowest empty row in the column; invalid if the column is full.",
      "After each move, check only lines through the **last placed disc**: count consecutive discs in 4 directions (horizontal, vertical, two diagonals).",
      "The game ends on a win or when the board is full (draw).",
      "Players implement a strategy: `HumanPlayer` reads input; `BotPlayer` can use minimax with alpha-beta pruning.",
    ],
    example: {
      title: "efficient win check",
      lines: [
        "Scanning the whole 6×7 board after each move: 42 cells × 4 directions.",
        "Checking only from the last move: at most 4 directions × 6 neighbours ≈ **24 cells**.",
        "For each direction, count matching discs both ways from the last move; if count ≥ 4, that player wins.",
      ],
    },
    terms: [
      ["Board", "The grid holding the game state."],
      ["Turn", "Whose move it currently is."],
      ["Win condition", "Four connected discs in any direction."],
      ["Minimax", "Game-tree search assuming both players play optimally."],
      ["Alpha-beta pruning", "Skipping branches that can't affect the final decision."],
    ],
    mistakes: [
      "Re-scanning the entire board for wins after every move.",
      "Mixing input/output code into the board logic.",
      "Not handling full columns or a full board (draw).",
    ],
    inPractice: [
      "Connect Four was mathematically solved: the first player can force a win with perfect play.",
      "The same structure (board, players, rules engine) applies to chess, tic-tac-toe and other games.",
    ],
    takeaways: [
      "Separate board, players and game loop.",
      "Check wins only from the last move.",
      "Players as a strategy interface enables bots.",
    ],
  },

  "lld/amazon-locker": {
    intro: [
      "Amazon Locker lets customers pick up packages from self-service lockers. The system assigns a suitably sized locker for a package, generates a one-time code, notifies the customer, and frees the locker after pickup or when the package expires and is returned.",
      "The design covers **size matching**, **code generation and validation**, **expiry handling** and concurrency when many deliveries are assigned at once.",
    ],
    analogy:
      "It's like a hotel for parcels. A parcel checks in to a room that fits it, the customer gets a key code by SMS, and if they don't collect within a few days, the parcel checks out and goes back to the sender.",
    how: [
      "Entities: `LockerLocation`, `Locker` (size, status), `Package` (size, order), `LockerAssignment` (locker, package, code, expiry).",
      "On delivery, find the **smallest available locker** that fits the package size, atomically reserving it.",
      "Generate a random one-time code (store only a hash) and notify the customer.",
      "On pickup, validate code and expiry, open the locker, mark the assignment complete and free the locker.",
      "A scheduled job finds expired assignments and creates return tasks for couriers.",
    ],
    example: {
      title: "size allocation",
      lines: [
        "Location has lockers: 20 small, 10 medium, 5 large. A medium package arrives.",
        "Try medium first; if none free, upgrade to large (never downgrade).",
        "Keeping per-size free lists makes allocation O(1) and avoids wasting large lockers on small parcels.",
      ],
    },
    terms: [
      ["One-time code", "A single-use pickup code tied to one assignment."],
      ["Size matching", "Choosing the smallest locker that fits a package."],
      ["Expiry", "Deadline after which an uncollected package is returned."],
      ["Free list", "A pool of available lockers per size for quick allocation."],
      ["Reservation", "Atomically claiming a locker so it can't be assigned twice."],
    ],
    mistakes: [
      "Storing pickup codes in plain text.",
      "Assigning the first free locker of any size, wasting large lockers.",
      "No expiry handling, so lockers stay full forever.",
    ],
    inPractice: [
      "Amazon Hub Lockers, InPost and UPS Access Point lockers use similar flows.",
      "Ideas carry over to luggage storage and smart-locker systems in offices.",
    ],
    takeaways: [
      "Smallest-fit allocation with per-size free lists.",
      "Hashed one-time codes with expiry.",
      "Background jobs for returns.",
    ],
  },

  "lld/file-system": {
    intro: [
      "Designing an in-memory file system means modelling directories and files with operations like `mkdir`, `ls`, `addContentToFile`, `readContentFromFile`, `rm` and `mv`. It's an LLD exercise in tree structures and the **Composite** pattern.",
      "Key decisions are how to represent the tree, how to parse paths and how to support features like sizes, permissions and search without making the code messy.",
    ],
    analogy:
      "A file system is like a set of nested folders in a filing cabinet. A folder can hold papers or more folders, and you find anything by following a path: Cabinet → Projects → 2026 → report.txt.",
    how: [
      "Define an abstract `Node` (name, parent, createdAt) with subclasses `File` (content, size) and `Directory` (children map) — the **Composite** pattern.",
      "Each `Directory` stores children in a `Map<String, Node>` (or a sorted map for ordered `ls`).",
      "Path operations split `/a/b/c` into parts and walk the tree from the root, creating missing directories for `mkdir -p`.",
      "Size of a directory = sum of child sizes, computed recursively or cached and updated on change.",
      "Extras: permissions on nodes, search by name/extension via a **Visitor** or filter strategies.",
    ],
    example: {
      title: "operations",
      lines: [
        "`mkdir /docs/2026` → creates `docs` then `2026` under root.",
        "`addContentToFile /docs/2026/notes.txt \"hello\"` → creates the file, size 5.",
        "`ls /docs` → `[2026]`; `size /docs` → 5 bytes via recursive sum.",
      ],
    },
    terms: [
      ["Composite pattern", "Treats individual objects and groups of objects uniformly."],
      ["Path resolution", "Walking the tree to find the node at a given path."],
      ["Inode", "In real file systems, the metadata record for a file."],
      ["Visitor pattern", "Separates operations (search, size) from the node classes."],
      ["Trie-like structure", "A tree keyed by path components."],
    ],
    mistakes: [
      "Storing full paths as flat strings, which makes moves and renames painful.",
      "No validation of names or paths (empty segments, `..`).",
      "Recomputing directory sizes over the whole tree on every query in large systems.",
    ],
    inPractice: [
      "Unix file systems use inodes and directory entries, a similar tree model.",
      "Cloud drives (Google Drive, Dropbox) store file trees as parent-child metadata in databases.",
    ],
    takeaways: [
      "Composite pattern: files and directories share a `Node` base.",
      "Walk path components through child maps.",
      "Add features via visitors and strategies, not by bloating nodes.",
    ],
  },

  "lld/logger-pubsub": {
    intro: [
      "Two classic LLD problems share the same core idea: a **logger** that routes messages to different outputs by level, and a **pub/sub system** that delivers messages from publishers to subscribers by topic. Both decouple the producer of a message from its consumers.",
      "They test the **Observer** pattern, **Chain of Responsibility** (log levels), **Strategy** (output formats/sinks) and, for pub/sub, thread-safe asynchronous delivery.",
    ],
    analogy:
      "A pub/sub system is like a magazine subscription service: publishers send issues to the service, and the service mails each issue to everyone subscribed to that magazine. Publishers never need to know who their readers are.",
    how: [
      "**Logger:** `Logger.log(level, msg)` passes the message through handlers (DEBUG → INFO → ERROR) or filters by minimum level.",
      "Each `LogSink` (console, file, remote) is a strategy with a `Formatter`; loggers can write to several sinks.",
      "Writing is often **asynchronous**: messages go into a bounded queue and a background thread flushes them.",
      "**Pub/sub:** a `Broker` keeps `Map<Topic, List<Subscriber>>`; `publish(topic, msg)` delivers to each subscriber.",
      "For pub/sub reliability, give each subscriber its own queue and **offset**, so a slow subscriber doesn't block others and can resume.",
    ],
    example: {
      title: "slow subscriber",
      lines: [
        "Topic `orders` has subscribers Email (fast) and Analytics (slow).",
        "Synchronous delivery: every publish waits for Analytics → publishers slow down.",
        "Per-subscriber queues: Email stays current; Analytics lags behind but catches up without affecting anyone else.",
      ],
    },
    terms: [
      ["Observer pattern", "Subscribers get notified when a subject publishes an event."],
      ["Chain of Responsibility", "A request passes through a chain of handlers until one handles it."],
      ["Log level", "Severity such as DEBUG, INFO, WARN, ERROR."],
      ["Topic", "A named channel that messages are published to."],
      ["Offset", "A subscriber's position in a topic's message sequence."],
    ],
    mistakes: [
      "Synchronous I/O for every log line on the request thread.",
      "Unbounded in-memory queues that run out of memory under load.",
      "One slow subscriber blocking delivery to all others.",
    ],
    inPractice: [
      "Log4j/Logback use appenders and async loggers; SLF4J abstracts the logging backend.",
      "Kafka, Google Pub/Sub and Redis Pub/Sub implement pub/sub at scale.",
    ],
    takeaways: [
      "Decouple producers from consumers.",
      "Strategies for sinks and formats; async with bounded queues.",
      "Per-subscriber queues and offsets isolate slow consumers.",
    ],
  },
};
