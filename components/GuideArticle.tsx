import { Guide } from "@/lib/types";
import { Inline } from "./Inline";

const SECTIONS = [
  ["intro", "Introduction"],
  ["analogy", "Analogy"],
  ["how", "How it works"],
  ["example", "Worked example"],
  ["terms", "Key terms"],
  ["mistakes", "Common mistakes"],
  ["practice", "In the real world"],
  ["takeaways", "Key takeaways"],
] as const;

/** Long-form, readable article that sits below the interactive lesson. */
export function GuideArticle({ guide, title }: { guide: Guide; title: string }) {
  return (
    <section className="guide" id="guide" aria-labelledby="guide-title">
      <div className="guide-head">
        <span className="eyebrow">📖 Full guide</span>
        <h2 id="guide-title">{title}: explained from the ground up</h2>
        <nav className="guide-toc" aria-label="Guide sections">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#g-${id}`}>{label}</a>
          ))}
        </nav>
      </div>

      <div className="guide-body">
        <section id="g-intro" className="guide-sec">
          <h3>Introduction</h3>
          {guide.intro.map((p, i) => (
            <p key={i}><Inline text={p} /></p>
          ))}
        </section>

        <section id="g-analogy" className="guide-sec guide-analogy">
          <h3>💡 Think of it like this</h3>
          <p><Inline text={guide.analogy} /></p>
        </section>

        <section id="g-how" className="guide-sec">
          <h3>How it works</h3>
          <ol className="guide-steps">
            {guide.how.map((s, i) => (
              <li key={i}><Inline text={s} /></li>
            ))}
          </ol>
        </section>

        <section id="g-example" className="guide-sec guide-example">
          <h3>🧮 Worked example: {guide.example.title}</h3>
          {guide.example.lines.map((l, i) => (
            <p key={i}><Inline text={l} /></p>
          ))}
        </section>

        <section id="g-terms" className="guide-sec">
          <h3>Key terms</h3>
          <dl className="guide-terms">
            {guide.terms.map(([t, d]) => (
              <div key={t}>
                <dt>{t}</dt>
                <dd><Inline text={d} /></dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="g-mistakes" className="guide-sec guide-mistakes">
          <h3>⚠️ Common mistakes</h3>
          <ul>
            {guide.mistakes.map((m, i) => (
              <li key={i}><Inline text={m} /></li>
            ))}
          </ul>
        </section>

        <section id="g-practice" className="guide-sec">
          <h3>🌍 In the real world</h3>
          <ul className="bullets">
            {guide.inPractice.map((m, i) => (
              <li key={i}><Inline text={m} /></li>
            ))}
          </ul>
        </section>

        <section id="g-takeaways" className="guide-sec guide-takeaways">
          <h3>✅ Key takeaways</h3>
          <ul>
            {guide.takeaways.map((m, i) => (
              <li key={i}><Inline text={m} /></li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
