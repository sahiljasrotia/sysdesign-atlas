import { Fragment, type CSSProperties, type ReactNode } from 'react';
import { sample, STAGE_H, STAGE_W, type Actor, type Props, type Scene } from './engine';

/** inline markup for stage text: **bold**, `code`, and line breaks */
export function rich(text: string): ReactNode {
  return text.split('\n').map((line, li) => (
    <Fragment key={li}>
      {li > 0 && <br />}
      {line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <b key={i}>{part.slice(2, -2)}</b>
        ) : part.startsWith('`') && part.endsWith('`') ? (
          <code key={i}>{part.slice(1, -1)}</code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </Fragment>
  ));
}

const Z: Record<Actor['kind'], number> = { panel: 0, arrow: 3, box: 2, code: 2, chip: 4, text: 5, emoji: 5 };

function ActorView({ a, p, t }: { a: Actor; p: Props; t: number }) {
  if (p.o <= 0.001) return null;
  const pulse = p.glow ? 0.5 + 0.5 * Math.sin(t * 5.5) : 0;
  const style: CSSProperties = {
    left: p.x,
    top: p.y,
    width: p.w || undefined,
    height: p.h || undefined,
    opacity: p.o,
    fontSize: p.size,
    transform: `scale(${p.s}) rotate(${p.r}deg)`,
    zIndex: a.z ?? Z[a.kind],
    fontWeight: a.weight,
    textAlign: a.align,
    ...(p.glow ? { boxShadow: `0 0 0 ${3 + pulse * 5}px rgba(250, 204, 21, ${0.35 + pulse * 0.4})` } : {}),
  };
  const cls = `ex-a ex-${a.kind} tone-${p.tone}${p.strike ? ' is-strike' : ''}${a.mono ? ' is-mono' : ''}`;
  const badge = p.badge ? <span className="ex-badge">{p.badge}</span> : null;

  switch (a.kind) {
    case 'arrow': {
      const x2 = p.x + (p.x2 - p.x) * p.draw;
      const y2 = p.y + (p.y2 - p.y) * p.draw;
      const ang = Math.atan2(p.y2 - p.y, p.x2 - p.x);
      const hx = (d: number, s: number) => x2 - 16 * Math.cos(ang + s * d);
      const hy = (d: number, s: number) => y2 - 16 * Math.sin(ang + s * d);
      return (
        <svg className={`ex-arrow tone-${p.tone}`} width={STAGE_W} height={STAGE_H} style={{ opacity: p.o, zIndex: a.z ?? Z.arrow }}>
          <line x1={p.x} y1={p.y} x2={x2} y2={y2} strokeDasharray={p.strike ? '10 8' : undefined} />
          {p.draw > 0.9 && <polygon points={`${x2},${y2} ${hx(0.45, 1)},${hy(0.45, 1)} ${hx(0.45, -1)},${hy(0.45, -1)}`} />}
          {p.text && p.draw > 0.6 && (
            <text x={(p.x + p.x2) / 2} y={(p.y + p.y2) / 2 - 12} fontSize={p.size * 0.75} textAnchor="middle">
              {p.text}
            </text>
          )}
        </svg>
      );
    }
    case 'code':
      return (
        <div className={cls} style={style}>
          {p.text.split('\n').map((line, i) => (
            <div key={i} className={`ex-line${i === p.hl ? ' is-hl' : ''}`}>
              {line || ' '}
            </div>
          ))}
          {badge}
        </div>
      );
    case 'panel':
      return (
        <div className={cls} style={style}>
          {p.text && <div className="ex-panel-title">{rich(p.text)}</div>}
          {badge}
        </div>
      );
    case 'emoji':
      return (
        <div className={cls} style={style}>
          {p.text}
          {p.sub && <div className="ex-emoji-sub">{rich(p.sub)}</div>}
        </div>
      );
    case 'text':
      return (
        <div className={cls} style={style}>
          {rich(p.text)}
        </div>
      );
    default:
      // box and chip
      return (
        <div className={cls} style={style}>
          <div className="ex-label">{rich(p.text)}</div>
          {p.sub && <div className="ex-sub">{rich(p.sub)}</div>}
          {badge}
        </div>
      );
  }
}

export function Stage({
  scene,
  local,
  sceneTime,
  sceneDur,
  index,
  caption,
  burnCaptions,
}: {
  scene: Scene;
  /** authored time to draw */
  local: number;
  /** real time into the scene and its real length (for the fade at scene edges) */
  sceneTime: number;
  sceneDur: number;
  index: number;
  caption: string;
  burnCaptions: boolean;
}) {
  // soft fade at scene edges
  const edge = 0.35;
  const fade = Math.min(1, sceneTime / edge, (sceneDur - sceneTime) / edge);
  return (
    <div className="ex-stage" style={{ width: STAGE_W, height: STAGE_H }}>
      <div className="ex-grid" aria-hidden />
      <div className="ex-chapter">
        {String(index + 1).padStart(2, '0')} · {scene.title}
      </div>
      <div className="ex-brand">
        SysDesign <b>Atlas</b>
      </div>
      <div className="ex-layer" style={{ opacity: Math.max(0, fade) }}>
        {scene.actors.map((a) => (
          <ActorView key={a.id} a={a} p={sample(a, local)} t={sceneTime} />
        ))}
      </div>
      {burnCaptions && caption && (
        <div className="ex-caption-burn">
          <span>{rich(caption)}</span>
        </div>
      )}
    </div>
  );
}
