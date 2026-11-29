"use client";

import Link from "next/link";
import { RoadmapItem } from "@/lib/types";
import { useProgress } from "./Progress";

export function RoadmapItemRow({ item }: { item: RoadmapItem }) {
  const { isDone, toggle } = useProgress();
  const d = isDone(item.id);
  return (
    <li className={d ? "is-done" : ""}>
      <label>
        <input type="checkbox" checked={d} onChange={() => toggle(item.id)} />
        <span>{item.text}</span>
      </label>
      {item.link && (
        <Link className="small" href={item.link}>
          Open lesson →
        </Link>
      )}
    </li>
  );
}
