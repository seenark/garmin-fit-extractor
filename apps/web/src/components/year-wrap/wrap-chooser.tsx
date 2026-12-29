import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadShareFonts } from "../../lib/share-card/fonts";
import { STORY_SIZE, type StoryCard } from "../../lib/year-wrap/cards/contract";
import type { WrapCardId } from "../../lib/year-wrap/cards/registry";
import type { Clip } from "../../lib/year-wrap/clips";
import { loadLinesFonts } from "../../lib/year-wrap/lines-fonts";
import type { WrapFormat, WrapOptions } from "../../lib/year-wrap/options";
import { renderWrapSvg } from "../../lib/year-wrap/render";

interface Props {
  year: number;
  upToToday: boolean;
  /** The story's last card: the opening is nearly empty, so it says little about the format. */
  summary: StoryCard<WrapCardId>;
  clips: readonly Clip[];
  options: WrapOptions;
}

const NEWEST: ReadonlySet<WrapFormat> = new Set(["grid", "cover", "art", "provinces"]);

/** The first thing Year Wrap asks: which format to play. Each choice shows the runner's own year in it. */
export function WrapChooser({ year, upToToday, summary, clips, options }: Props) {
  const [svg, setSvg] = useState("");

  // A preview that cannot be drawn stays blank; the choice works without it.
  useEffect(() => {
    let active = true;
    void loadShareFonts().then(({ measure }) => {
      if (!active) return;
      // A chosen photo lives only in the player, so the preview shows the theme behind it.
      const shown: WrapOptions = options.background === "photo" ? { ...options, background: "theme" } : options;
      setSvg(renderWrapSvg(summary, { progress: 1, step: summary.steps }, { options: shown, measure, year, upToToday, maps: { separate: new Map(), overlay: null } }));
    }).catch(() => {});
    return () => { active = false; };
  }, [year, upToToday, summary, options]);

  const choice = (format: WrapFormat, name: string, about: string, preview: ReactNode) =>
    <Link key={format} to="/wrap/$year" params={{ year: String(year) }} search={{ format }} className="wrap-choice" aria-label={`${name}${NEWEST.has(format) ? " (ใหม่)" : ""}: ${about}`}>
      <span className="wrap-choice-preview" aria-hidden="true">{preview}</span>
      <strong>{name}{NEWEST.has(format) ? <span className="wrap-choice-new">ใหม่</span> : null}</strong>
      <span className="wrap-choice-about">{about}</span>
    </Link>;

  return <div className="wrap-chooser" data-testid="wrap-chooser">
    <h1>สรุปปี {year}</h1>
    <p>เลือกแบบที่อยากดู</p>
    <div className="wrap-choices">
      {choice("story", "สตอรี่", "เล่าทั้งปีทีละการ์ด", <span className="wrap-svg" dangerouslySetInnerHTML={{ __html: svg }} />)}
      {clips.map((clip) => choice(clip.id, clip.name, clip.about, <ClipPreview clip={clip} options={options} />))}
    </div>
  </div>;
}

/** A clip's final picture, drawn once it scrolls into view: each painter holds full-size layers. */
function ClipPreview({ clip, options }: { clip: Clip; options: WrapOptions }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void loadLinesFonts().then(() => {
        if (active) clip.createPainter(canvas.current!).draw(options, options[clip.id].seconds, null);
      }).catch(() => {});
    });
    observer.observe(canvas.current!);
    return () => { active = false; observer.disconnect(); };
  }, [clip, options]);
  return <canvas ref={canvas} className="wrap-lines" width={STORY_SIZE.width} height={STORY_SIZE.height} />;
}
