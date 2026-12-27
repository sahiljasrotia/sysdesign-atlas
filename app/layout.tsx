import type { Metadata } from "next";
import { Inter, Space_Grotesk, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import "./visuals.css";
import "./playground.css";
import "./theme.css";
import "./explainers.css";
import { ProgressProvider } from "@/components/Progress";
import { NavBar } from "@/components/NavBar";
import { tracks } from "@/data/tracks";
import { Analytics } from "@vercel/analytics/next";
import Script from "next/script";
import { SITE_DESC, SITE_URL } from "@/data/site";

const inter = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const grotesk = Space_Grotesk({ subsets: ["latin"], variable: "--font-head", display: "swap", weight: ["500", "600", "700"] });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", display: "swap" });

const SITE_TITLE = "SysDesign Atlas · HLD, LLD & AI System Design for Senior Engineers";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: SITE_TITLE,
  description: SITE_DESC,
  openGraph: { type: "website", siteName: "SysDesign Atlas", title: SITE_TITLE, description: SITE_DESC },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESC },
  verification: { google: "jkYwmQSGoRd7bgeg1N_JnONsbsLPKU41S59t7T8572A" },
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
                <p className="footer-author small">
                  Built by <b>Sahil Jasrotia</b> ·{" "}
                  <a href="https://www.linkedin.com/in/jasrotiasahil/" target="_blank" rel="noopener noreferrer" className="footer-linkedin">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.42v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z" /></svg>
                    LinkedIn
                  </a>{" "}
                  <a href="https://sahiljasrotia.vercel.app/" target="_blank" rel="noopener noreferrer" className="footer-portfolio">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
                    Portfolio
                  </a>{" "}
                  <a href="https://www.youtube.com/@thejavaloom" target="_blank" rel="noopener noreferrer" className="footer-youtube">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31.4 31.4 0 0 0 0 12a31.4 31.4 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31.4 31.4 0 0 0 24 12a31.4 31.4 0 0 0-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z" /></svg>
                    YouTube
                  </a>{" "}
                  <a href="https://thejavaloom.vercel.app/" target="_blank" rel="noopener noreferrer" className="footer-javaloom">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 8h1a4 4 0 1 1 0 8h-1" /><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z" /><path d="M6 2v2M10 2v2M14 2v2" /></svg>
                    The Java Loom
                  </a>
                </p>
              </div>
              <div className="footer-links small">
                {navTracks.map((t) => <a key={t.id} href={`/${t.id}`}>{t.short}</a>)}
                <a href="/roadmaps">Roadmaps</a>
                <a href="/practice">Practice</a>
                <a href="/glossary">Glossary</a>
              </div>
            </div>
          </footer>
        </ProgressProvider>
        <Analytics />
        {/* Vercel Speed Insights: real-visitor page speed, shown in the Vercel dashboard */}
        <Script src="/_vercel/speed-insights/script.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
