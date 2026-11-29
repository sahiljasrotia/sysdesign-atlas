import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import "./visuals.css";
import "./playground.css";
import { ProgressProvider } from "@/components/Progress";
import { ThemeToggle } from "@/components/ThemeToggle";
import { tracks } from "@/data/tracks";

export const metadata: Metadata = {
  title: "SysDesign Atlas — HLD, LLD & AI System Design for Senior Engineers",
  description:
    "Bite-sized lessons and roadmaps for 9+ year engineers: distributed systems, HLD case studies, LLD, AI/LLM system design.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.dataset.theme=localStorage.getItem('sda-theme')||'light'}catch(e){}`,
          }}
        />
      </head>
      <body>
        <ProgressProvider>
          <header className="topbar">
            <div className="container topbar-inner">
              <Link href="/" className="brand">
                <span className="brand-mark">◆</span>
                <span>
                  SysDesign <b>Atlas</b>
                </span>
              </Link>
              <nav className="nav">
                {tracks.map((t) => (
                  <Link key={t.id} href={`/${t.id}`}>
                    {t.short}
                  </Link>
                ))}
                <Link href="/roadmaps">Roadmaps</Link>
                <Link href="/practice">Practice</Link>
              </nav>
              <ThemeToggle />
            </div>
          </header>
          <main className="container main">{children}</main>
          <footer className="container footer muted small">
            Built for senior engineers · progress is saved locally in your browser.
          </footer>
        </ProgressProvider>
      </body>
    </html>
  );
}
