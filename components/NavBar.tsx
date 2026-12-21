"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "./ThemeToggle";

interface NavTrack { id: string; short: string; icon: string }

export function NavBar({ tracks }: { tracks: NavTrack[] }) {
  const path = usePathname() ?? "/";
  const isActive = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
  return (
    <header className="topbar">
      <div className="container topbar-inner">
        <Link href="/" className="brand" aria-label="SysDesign Atlas home">
          <span className="brand-mark">◆</span>
          <span>
            SysDesign <b>Atlas</b>
          </span>
        </Link>
        <nav className="top-links" aria-label="Main">
          <Link href="/" className={isActive("/") ? "is-active" : ""}>Home</Link>
          <Link href="/roadmaps" className={isActive("/roadmaps") ? "is-active" : ""}>Roadmaps</Link>
          <Link href="/practice" className={isActive("/practice") ? "is-active" : ""}>Practice</Link>
          <Link href="/glossary" className={isActive("/glossary") ? "is-active" : ""}>Glossary</Link>
          <Link href="/videos" className={isActive("/videos") ? "is-active" : ""}>Videos</Link>
        </nav>
        <ThemeToggle />
      </div>
      <div className="trackbar">
        <nav className="container trackbar-inner" aria-label="Tracks">
          {tracks.map((t) => (
            <Link key={t.id} href={`/${t.id}`} data-track={t.id} className={`track-pill ${isActive(`/${t.id}`) ? "is-active" : ""}`}>
              <span className="track-dot" aria-hidden />
              {t.short}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
