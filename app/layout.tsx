import type { Metadata } from "next";
import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./visuals.css";
import "./playground.css";
import "./theme.css";
import { ProgressProvider } from "@/components/Progress";
import { NavBar } from "@/components/NavBar";
import { tracks } from "@/data/tracks";

const inter = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-head", display: "swap", weight: ["500", "600", "700"] });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  title: "SysDesign Atlas · HLD, LLD & AI System Design for Senior Engineers",
  description:
    "Interactive lessons, technology playgrounds and roadmaps for 9+ year engineers: distributed systems, HLD, LLD, AI/LLM system design.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const navTracks = tracks.map((t) => ({ id: t.id, short: t.short, icon: t.icon }));
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${inter.variable} ${grotesk.variable} ${mono.variable}`}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{document.documentElement.dataset.theme=localStorage.getItem('sda-theme')||'light'}catch(e){}`,
          }}
        />
      </head>
      <body>
        <ProgressProvider>
          <NavBar tracks={navTracks} />
          <main className="container main">{children}</main>
          <footer className="site-footer">
            <div className="container footer-inner">
              <div>
                <div className="brand footer-brand"><span className="brand-mark">◆</span><span>SysDesign <b>Atlas</b></span></div>
                <p className="small muted">Interactive system design for senior engineers. Progress is saved locally in your browser.</p>
              </div>
              <div className="footer-links small">
                {navTracks.map((t) => <a key={t.id} href={`/${t.id}`}>{t.short}</a>)}
                <a href="/roadmaps">Roadmaps</a>
                <a href="/practice">Practice</a>
              </div>
            </div>
          </footer>
        </ProgressProvider>
      </body>
    </html>
  );
}
