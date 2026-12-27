import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import { STORY_SIZE, type StoryCard } from "../../lib/year-wrap/cards/contract";
import type { WrapCardId } from "../../lib/year-wrap/cards/registry";
import type { LinesStory } from "../../lib/year-wrap/lines";
import { loadLinesFonts } from "../../lib/year-wrap/lines-fonts";
import { createLinesPainter } from "../../lib/year-wrap/lines-paint";
import type { WrapFormat, WrapOptions } from "../../lib/year-wrap/options";
import { renderWrapSvg } from "../../lib/year-wrap/render";

interface Props {
  year: number;
  upToToday: boolean;
  /** The story's last card: the opening is nearly empty, so it says little about the format. */
  summary: StoryCard<WrapCardId>;
  lines: LinesStory;
  options: WrapOptions;
}

/** The first thing Year Wrap asks: which format to play. Each choice shows the runner's own year in it. */
export function WrapChooser({ year, upToToday, summary, lines, options }: Props) {
  const [svg, setSvg] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);

  // A preview that cannot be drawn stays blank; the choice works without it.
  useEffect(() => {
    let active = true;
    void loadShareFonts().then(({ measure }) => {
      if (!active) return;
      // A chosen photo lives only in the player, so the preview shows the theme behind it.
      const shown: WrapOptions = options.background === "photo" ? { ...options, background: "theme" } : options;
      setSvg(renderWrapSvg(summary, { progress: 1, step: summary.steps }, { options: shown, measure, year, upToToday, maps: { separate: new Map(), overlay: null } }));
    }).catch(() => {});
    void loadLinesFonts().then(() => {
      if (active) createLinesPainter(canvas.current!, lines).draw({ lines: options.lines, brand: options.brand }, options.lines.seconds);
    }).catch(() => {});
    return () => { active = false; };
  }, [year, upToToday, summary, lines, options]);

  const choice = (format: WrapFormat, name: string, about: string, preview: ReactNode) =>
    <Link to="/wrap/$year" params={{ year: String(year) }} search={{ format }} className="wrap-choice" aria-label={`${name}: ${about}`}>
      <span className="wrap-choice-preview" aria-hidden="true">{preview}</span>
      <strong>{name}</strong>
      <span className="wrap-choice-about">{about}</span>
    </Link>;

  return <div className="wrap-chooser" data-testid="wrap-chooser">
    <h1>สรุปปี {year}</h1>
    <p>เลือกแบบที่อยากดู</p>
    <div className="wrap-choices">
      {choice("story", "สตอรี่", "เล่าทั้งปีทีละการ์ด", <span className="wrap-svg" dangerouslySetInnerHTML={{ __html: svg }} />)}
      {choice("lines", "เส้นทางทั้งปี", "ทุกเส้นทางในคลิปเดียว", <canvas ref={canvas} className="wrap-lines" width={STORY_SIZE.width} height={STORY_SIZE.height} />)}
    </div>
  </div>;
}
