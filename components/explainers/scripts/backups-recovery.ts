import { at, enter, type ExplainerSpec } from "../engine";
import { chip, introScene, para, recapScene, type Scene } from "../kit";

/*
 * Backups and incident response from zero: replicas are not backups, RPO and RTO, snapshots plus
 * write-ahead logs for point-in-time recovery, retention longer than detection, off-site copies, drills.
 */

const intro = introScene(
  "Backups & Recovery",
  "when someone drops the table",
  "RPO · RTO · point-in-time recovery · drills",
  "💾 ⏪ 🔒 🧪",
  [
    [0.4, "Backups and recovery, explained from zero in about two minutes."],
    [5, "Sooner or later, someone runs the wrong command on production."],
  ],
);

const replicas: Scene = {
  id: "replicas",
  title: "Replicas aren't backups",
  dur: 26,
  actors: [
    chip("d", 60, 70, 640, "DROP TABLE orders, at 14:02", "bad", { size: 22, keys: enter(0.3) }),
    chip("r", 60, 160, 640, "replicas copy the drop within a second", "bad", { size: 21, keys: enter(5) }),
    para("p", 60, 270, 1160, "Replicas protect against **machines dying**. Backups protect against **mistakes**, bugs and attackers.", 24, { keys: enter(11) }),
    chip("rpo", 60, 380, 560, "RPO: how much data can we lose?", "info", { size: 21, keys: enter(17) }),
    chip("rto", 660, 380, 560, "RTO: how long can we be down?", "info", { size: 21, keys: enter(20) }),
  ],
  say: [
    [0.3, "Someone drops the orders table on production."],
    [5, "Your replicas faithfully copy that drop within a second. They can't help."],
    [11, "Replicas protect you when machines die. Backups protect you from mistakes, bugs and attackers."],
    [17, "Two numbers frame every plan. The recovery point objective: how much data you can afford to lose."],
    [20, "And the recovery time objective: how long you can afford to be down."],
  ],
};

const pitr: Scene = {
  id: "pitr",
  title: "Point-in-time recovery",
  dur: 28,
  actors: [
    chip("n", 60, 70, 640, "nightly backup only: lose up to 24 hours", "bad", { size: 21, keys: enter(0.3) }),
    chip("s", 60, 170, 640, "daily snapshot + continuous WAL archive", "ok", { size: 21, keys: enter(6) }),
    chip("r", 60, 260, 640, "restore snapshot, replay log to 14:01:59", "ok", { size: 21, keys: [...enter(12), at(12, { glow: true })] }),
    chip("d", 60, 370, 640, "a delayed replica, 1 hour behind, is a fast undo", "info", { size: 21, keys: enter(19) }),
  ],
  say: [
    [0.3, "A nightly backup alone means losing up to a whole day of orders."],
    [6, "Instead, take a snapshot every day, and continuously archive the database's write-ahead log."],
    [12, "To recover, restore the snapshot and replay the log right up to the second before the mistake."],
    [19, "A replica kept an hour behind on purpose gives an even faster undo for recent accidents."],
  ],
};

const keep: Scene = {
  id: "keep",
  title: "Retention and isolation",
  dur: 28,
  actors: [
    chip("rt", 60, 70, 640, "bug found after 9 days, backups kept 7", "bad", { size: 21, keys: enter(0.3) }),
    chip("rk", 60, 160, 640, "keep backups longer than it takes to notice", "ok", { size: 21, keys: enter(6) }),
    chip("ra", 60, 280, 640, "attacker deletes prod and the backups", "bad", { size: 21, keys: enter(12) }),
    chip("off", 60, 370, 640, "copies in a separate account, write-once", "ok", { size: 21, keys: enter(18) }),
  ],
  say: [
    [0.3, "Some damage is quiet. A bug corrupts data for nine days, but you only keep seven days of backups."],
    [6, "Keep backups longer than it could take you to notice a problem, often a month or more."],
    [12, "Ransomware and stolen credentials go after backups too, if they live in the same account."],
    [18, "So copy backups to a separate account, locked so they can't be changed or deleted for a while."],
  ],
};

const drill: Scene = {
  id: "drill",
  title: "Test the restore",
  dur: 26,
  actors: [
    chip("u", 60, 70, 640, "backups never tested: the restore fails", "bad", { size: 21, keys: enter(0.3) }),
    chip("d", 60, 160, 640, "regular restore drills, timed", "ok", { size: 21, keys: enter(6) }),
    chip("t", 60, 250, 640, "2 TB restore takes 6 hours: does that meet the RTO?", "warn", { size: 20, keys: enter(11) }),
    chip("i", 60, 370, 640, "incident: stop the damage, communicate, write it up", "info", { size: 20, keys: enter(17) }),
  ],
  say: [
    [0.3, "A backup you've never restored is only a hope. Many teams discover it's broken on the worst day."],
    [6, "Run restore drills regularly, and time them."],
    [11, "If restoring two terabytes takes six hours, and your target is one, you need a different plan before the incident."],
    [17, "And when it does happen, stop the damage first, keep people informed, and write a blameless review afterwards."],
  ],
};

const recap = recapScene(
  [
    "**Replicas are not backups**",
    "Know your **RPO** and **RTO**",
    "**Snapshots + log** for point-in-time recovery",
    "Retention > detection; **separate account**",
    "**Drill** restores and time them",
  ],
  [
    "Replicas are not backups.",
    "Know how much data and time you can lose.",
    "Use snapshots plus the log, for point-in-time recovery.",
    "Keep backups longer than detection takes, in a separate account.",
    "And drill your restores, and time them.",
  ],
  "Now open the backups playground in this lesson, and recover a dropped table.",
);

const spec: ExplainerSpec = {
  slug: "backups-recovery",
  title: "Backups & Recovery",
  subtitle: "when someone drops the table",
  scenes: [intro, replicas, pitr, keep, drill, recap],
};

export default spec;
