"use client";

import { useEffect, useState } from "react";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("light");
  useEffect(() => {
    const t = (localStorage.getItem("sda-theme") as "dark" | "light") || "light";
    setTheme(t);
    document.documentElement.dataset.theme = t;
  }, []);
  const flip = () => {
    const t = theme === "dark" ? "light" : "dark";
    setTheme(t);
    document.documentElement.dataset.theme = t;
    localStorage.setItem("sda-theme", t);
  };
  return (
    <button className="icon-btn" onClick={flip} aria-label="Toggle theme" title="Toggle theme">
      {theme === "dark" ? "☀️" : "🌙"}
    </button>
  );
}
