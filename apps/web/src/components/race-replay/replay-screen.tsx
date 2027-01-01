import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapFailure } from "../../lib/real-map/failure";
import type { RaceReplayData } from "../../lib/race-replay/api";
import { atArch, createCourse } from "../../lib/race-replay/course";
import { loadHudFonts, paintHud } from "../../lib/race-replay/hud";
import { loadLook, saveLook, type RunnerLook } from "../../lib/race-replay/look";
import { mixRig, smooth } from "../../lib/race-replay/numbers";
import { loadChoices, saveChoices, type ReplayChoices } from "../../lib/race-replay/options";
import type { RaceScene, Rig } from "../../lib/race-replay/scenes/scene";
import type { Stage } from "../../lib/race-replay/stage";
import { createStory, type CameraId } from "../../lib/race-replay/story";
import { renderReplayVideo, VIDEO_STAGE } from "../../lib/race-replay/video";
import { clockText } from "../../lib/race-replay/words";
import { STORY_SIZE } from "../../lib/year-wrap/cards/contract";
import { ShareModal } from "../share/share-modal";
import { useRenderedVideo } from "../share/use-share-video";
import { Sheet } from "../sheet";
import { useReducedMotion } from "../year-wrap/wrap-shared";
import { RunnerLookSheet } from "./runner-look-sheet";
import "../../share.css";
import "../../race-replay.css";

type Data = Extract<RaceReplayData, { status: "available" }>;
type Panel = "look" | "options" | "video" | null;

const CAMERAS: readonly (readonly [CameraId, string])[] = [["auto", "อัตโนมัติ"], ["high", "โดรนสูง"], ["low", "โดรนต่ำ"], ["close", "ตามหลัง"]];
const HAND_OVER_SECONDS = 0.6;
/** Canvas pixels to one of the picture's: a phone's third adds 80 MB and no visible detail. The words keep the screen's own. */
const pictureRatio = () => Math.min(2, window.devicePixelRatio);
/** Said on top of the scene's own credits. */
const CREDITS = ["Runner: Microsoft Rocketbox (MIT)", "Stars: d3-celestial (BSD)"];
const ABOUT = [
  "ตำแหน่งนักวิ่งคือพิกัด GPS จากนาฬิกาของคุณ ไม่ได้ปรับหรือดูดเข้าถนน มุมกล้องใช้เส้นทางที่เกลี่ยให้นิ่ง",
  "เพซเฉลี่ยวิ่งความเร็วคงที่ จึงเข้าเส้นชัยพร้อมคุณเสมอ PB วิ่งตามความเร็วจริงของวันที่ทำ PB โดยเทียบระยะทั้งงานให้เท่ากัน",
  "“ขยายความต่าง” ทำให้ช่วงเร็วดูเร็วขึ้น ช่วงช้าดูช้าลง ตัวเลขทุกตัวเป็นค่าจริงเสมอ",
  "สีเส้น: ส้มคือเร็วกว่าเฉลี่ย น้ำเงินคือช้ากว่า",
  "แสงและดวงอาทิตย์คำนวณจากวัน เวลา และพิกัดจริง โดยถือว่าฟ้าใส ดวงอาทิตย์วาดใหญ่กว่าจริง",
  "ถนน ทะเล และชื่อสถานที่มาจาก OpenStreetMap ความสูงพื้นดินเป็นแบบจำลองจริง อัตราส่วน 1:1",
  "นักวิ่งสูงราว 1.75 ม. ในมุมใกล้ และขยายขึ้นเมื่อมองจากโดรนให้ยังมองเห็น",
];

function Choice<T extends string | number>({ label, choices, value, onPick }: { label: string; choices: readonly (readonly [T, string])[]; value: T; onPick: (value: T) => void }) {
  return <div className="replay-choice">
    <span className="replay-choice-label" aria-hidden="true">{label}</span>
    <div className="segmented" role="radiogroup" aria-label={label}>
      {choices.map(([each, name]) => <button key={each} type="button" role="radio" aria-checked={each === value} onClick={() => onPick(each)}>{name}</button>)}
    </div>
  </div>;
}

interface Props { data: Data; scene: RaceScene; back: object }

/** The Race Replay: the stage, its words, and everything the viewer can change. */
export function ReplayScreen({ data, scene, back }: Props) {
  const reduced = useReducedMotion();
  const [choices, setChoices] = useState<ReplayChoices>(() => { const stored = loadChoices(); return data.best ? stored : { ...stored, rival: "average" }; });
  const [camera, setCamera] = useState<CameraId>("auto");
  const [look, setLook] = useState<RunnerLook>(loadLook);
  const [panel, setPanel] = useState<Panel>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  /** 0..1 while the way is fetched ahead; null before and after. */
  const [preparing, setPreparing] = useState<number | null>(null);
  const [failure, setFailure] = useState<MapFailure | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [note, setNote] = useState<{ text: string; alert: boolean } | null>(null);

  const { course, shift } = useMemo(() => {
    const { track, shift } = atArch(data.track, scene.arch);
    return { course: createCourse(track, data.track.time[0]!), shift };
  }, [data, scene]);
  const story = useMemo(() => createStory(course, scene, { camera, rival: choices.rival, seconds: choices.seconds, contrast: choices.contrast }, data.elapsedSeconds, data.best), [course, scene, camera, choices.rival, choices.seconds, choices.contrast, data]);
  const credits = useMemo(() => [...scene.credits, ...CREDITS], [scene]);

  const box = useRef<HTMLDivElement>(null), picture = useRef<HTMLDivElement>(null), words = useRef<HTMLCanvasElement>(null);
  const scrub = useRef<HTMLInputElement>(null), clock = useRef<HTMLSpanElement>(null);
  /** The second of the clip on screen. It lives outside React state: a frame draws without rendering. */
  const second = useRef(0);
  const handOver = useRef<{ from: Rig; done: number } | null>(null);
  const storyNow = useRef(story);
  const lookNow = useRef(look), groundNow = useRef(choices.ground);
  lookNow.current = look;
  groundNow.current = choices.ground;

  const paint = useCallback((current: Stage) => {
    const shown = storyNow.current, moment = shown.moment(second.current);
    const turn = handOver.current;
    const drawn = current.draw(shown, moment, turn ? mixRig(turn.from, shown.view(moment).rig, smooth(turn.done)) : undefined);
    const canvas = words.current!, context = canvas.getContext("2d")!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    paintHud(context, canvas, { story: shown, moment, course, drawn, elapsedSeconds: data.elapsedSeconds, credits });
    if (scrub.current) {
      scrub.current.value = String(second.current);
      scrub.current.setAttribute("aria-valuetext", `${clockText(second.current)} จาก ${clockText(shown.seconds)}`);
    }
    if (clock.current) clock.current.textContent = clockText(shown.seconds - second.current);
  }, [course, credits, data.elapsedSeconds]);

  /** Fits the picture to the screen. */
  const fit = useCallback((current: Stage) => {
    const { width, height } = box.current!.getBoundingClientRect(), ratio = Math.min(3, window.devicePixelRatio);
    if (!width || !height) return;
    picture.current!.style.transform = "";
    current.resize({ width, height, ratio: pictureRatio() });
    Object.assign(words.current!, { width: Math.round(width * ratio), height: Math.round(height * ratio) });
  }, []);

  /* The stage, and a first visit along the way so its tiles are at hand: a kilometre passes in a few seconds. */
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    let made: Stage | null = null;
    const fail = (reason: unknown) => {
      if (signal.aborted) return;
      setPlaying(false);
      setPreparing(null);
      setFailure(reason instanceof MapFailure ? reason : new MapFailure("map", "โหลดฉากไม่สำเร็จ ลองอีกครั้ง"));
    };
    void (async () => {
      const { width, height } = box.current!.getBoundingClientRect();
      const [{ createStage }] = await Promise.all([import("../../lib/race-replay/stage"), loadHudFonts()]);
      const host = document.createElement("div");
      host.className = "replay-map";
      picture.current!.prepend(host);
      try {
        const stage = await createStage({ host, size: { width, height, ratio: pictureRatio() }, tilesUrl: data.tilesUrl, course, scene, archShift: shift, look: lookNow.current, onFailure: fail });
        if (signal.aborted) { stage.dispose(); host.remove(); return; }
        made = stage;
        stage.paintGround(groundNow.current);
        const visit = createStory(course, scene, { camera: "low", rival: "average", seconds: 60, contrast: 1 }, data.elapsedSeconds, null);
        const stops = Math.ceil(course.metres / 1000);
        for (let stop = stops; stop >= 1; stop--) {
          await stage.drawWhole(visit, visit.moment((stop / stops) * 55), signal);
          setPreparing(1 - (stop - 1) / stops);
        }
        fit(stage);
        await stage.drawWhole(storyNow.current, storyNow.current.moment(second.current), signal);
        setPreparing(null);
        setStage(stage);
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(true);
      } catch (reason) {
        fail(reason);
        if (!made) host.remove();
      }
    })().catch(fail);
    return () => {
      controller.abort();
      made?.dispose();
      picture.current?.querySelector(".replay-map")?.remove();
      setStage(null);
    };
  }, [course, scene, shift, data, attempt, fit]);

  /* ---------- the video ---------- */
  const video = useRenderedVideo({
    ...STORY_SIZE, subject: story, filename: `${scene.id}-replay.mp4`, disabled: !stage || failure !== null,
    onNote: useCallback((text: string | null, alert: boolean) => setNote(text === null ? null : { text, alert }), []),
    async make(codec, onProgress, signal) {
      if (!stage) throw new Error("no stage");
      setPlaying(false);
      stage.resize(VIDEO_STAGE);
      const room = box.current!.getBoundingClientRect();
      const scale = Math.min(room.width / VIDEO_STAGE.width, room.height / VIDEO_STAGE.height);
      picture.current!.style.transform = `translate(${(room.width - VIDEO_STAGE.width * scale) / 2}px, ${(room.height - VIDEO_STAGE.height * scale) / 2}px) scale(${scale})`;
      try {
        return await renderReplayVideo({ stage, story, course, elapsedSeconds: data.elapsedSeconds, credits, codec, onProgress, signal });
      } finally {
        fit(stage);
        try { paint(stage); } catch { /* The stage has already said what stopped it. */ }
      }
    },
  });
  const rendering = video.busy;

  /* ---------- drawing ---------- */
  // Another way of telling keeps the place in the race.
  useEffect(() => {
    const before = storyNow.current;
    if (before === story) return;
    const at = before.moment(second.current);
    second.current = at.card ? story.seconds : story.secondOf(at.unixSeconds);
    storyNow.current = story;
    const from = stage?.rig();
    if (from && before.options.camera !== story.options.camera) handOver.current = { from, done: 0 };
  }, [story, stage]);

  useEffect(() => {
    if (!stage || failure || rendering) return;
    let frame = 0, last: number | null = null;
    const tick = (now: number) => {
      // A long gap (a hidden tab) counts as one short frame.
      const passed = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      if (playing) second.current = Math.min(storyNow.current.seconds, second.current + passed);
      const turn = handOver.current;
      if (turn) turn.done = Math.min(1, turn.done + passed / HAND_OVER_SECONDS);
      try { paint(stage); } catch (reason) {
        if (reason instanceof MapFailure) { setPlaying(false); setFailure(reason); return; }
        throw reason;
      }
      if (turn?.done === 1) handOver.current = null;
      if (playing && second.current >= storyNow.current.seconds) setPlaying(false);
      // Standing still: drawn until every tile is in, then left alone.
      if (playing || handOver.current || !stage.whole()) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [stage, failure, rendering, playing, paint, story, choices.ground, look]);

  useEffect(() => {
    if (!stage || rendering) return;
    const observer = new ResizeObserver(() => { fit(stage); try { paint(stage); } catch { /* Said by the stage. */ } });
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [stage, rendering, fit, paint]);

  const change = (next: Partial<ReplayChoices>) => {
    const changed = { ...choices, ...next };
    setChoices(changed);
    saveChoices(changed);
    if (next.ground) stage?.paintGround(next.ground);
  };
  const dress = (next: RunnerLook) => {
    setLook(next);
    saveLook(next);
    // Shown at once when it is ready; a figure that cannot be fetched leaves the one that is there.
    void stage?.wear(next).then(() => setLook((current) => ({ ...current })), () => {});
  };
  const go = (to: number) => {
    second.current = to;
    handOver.current = null;
    if (stage) try { paint(stage); } catch { /* Said by the stage. */ }
  };
  const toggle = () => {
    if (!playing && second.current >= story.seconds) second.current = 0;
    setPlaying(!playing);
  };

  const ready = stage !== null && !failure;
  const open = (which: Panel) => { setPlaying(false); setPanel(which); };
  const status: ReactNode = failure
    ? <p role="alert">{failure.message} {failure.kind === "unsupported" ? null : <button type="button" className="quiet" onClick={() => { setFailure(null); setAttempt((count) => count + 1); }}>ลองอีกครั้ง</button>}</p>
    : !stage ? <p role="status">{preparing === null ? "กำลังสร้างฉาก…" : `กำลังเตรียมเส้นทาง ${Math.round(preparing * 100)}%`}</p>
      : null;

  return <ShareModal search={back} testId="race-replay" label="ย้อนเส้นทางงานวิ่ง" closeLabel="ปิด"
    center={<span className="replay-title">{scene.name}</span>}
    trailing={<button type="button" className="share-save-trigger" disabled={!ready || rendering} onClick={() => open("video")}>วิดีโอ</button>}>
    <div ref={box} className="replay-stage" data-testid="replay-stage" data-state={failure ? "failed" : !stage ? "loading" : rendering ? "rendering" : playing ? "playing" : "paused"} aria-busy={!ready}>
      <div ref={picture} className="replay-picture" hidden={!stage || failure !== null}>
        <canvas ref={words} className="replay-words" role="img" aria-label={`ย้อนเส้นทางงานวิ่ง ${scene.name} เวลา ${clockText(data.elapsedSeconds)} ${story.summary.join(" ")}`} hidden={rendering} />
      </div>
      {status ? <div className="replay-status">{status}</div> : null}
      {rendering ? <div className="replay-status" data-testid="replay-rendering">
        <p role="status">{note?.text ?? "กำลังสร้างวิดีโอ"}</p>
        <progress max={1} value={video.progress ?? 0} aria-label="ความคืบหน้าของวิดีโอ" />
        <p className="replay-hint">เปิดหน้านี้ค้างไว้จนเสร็จ</p>
        <button type="button" className="secondary" onClick={video.cancel}>ยกเลิก</button>
      </div> : note && panel !== "video" ? <div className="replay-note"><p role={note.alert ? "alert" : "status"}>{note.text}</p>{video.retry ? <button type="button" className="quiet" onClick={video.retry}>ลองอีกครั้ง</button> : null}</div> : null}
    </div>
    <div className="replay-controls" inert={rendering}>
      <div className="replay-row">
        <button type="button" className="quiet replay-play" aria-label={playing ? "หยุดชั่วคราว" : "เล่น"} disabled={!ready} onClick={toggle}>
          <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d={playing ? "M7 5h4v14H7zM13 5h4v14h-4z" : "M8 5l11 7-11 7z"} /></svg>
        </button>
        <input ref={scrub} type="range" min={0} max={story.seconds} step={0.05} defaultValue={0} disabled={!ready} aria-label="เลื่อนเวลา"
          onInput={(event) => { setPlaying(false); go(Number(event.currentTarget.value)); }} />
        <span ref={clock} className="replay-left" aria-hidden="true">{clockText(story.seconds)}</span>
      </div>
      <div className="segmented" role="radiogroup" aria-label="กล้อง">
        {CAMERAS.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={id === camera} disabled={!ready} onClick={() => setCamera(id)}>{name}</button>)}
      </div>
      <div className="replay-row">
        <button type="button" className="secondary" disabled={!ready} onClick={() => open("look")}>ชุดนักวิ่ง</button>
        <button type="button" className="secondary" disabled={!ready} onClick={() => open("options")}>ตัวเลือก</button>
      </div>
    </div>

    {panel === "look" ? <RunnerLookSheet look={look} onChange={dress} onClose={() => setPanel(null)} /> : null}
    {panel === "options" ? <Sheet title="ตัวเลือก" testId="replay-options" closeLabel="เสร็จ" onClose={() => setPanel(null)}>
      <div className="replay-options">
        {data.best ? <Choice label="วิ่งเทียบกับ" choices={[["average", "เพซเฉลี่ย"], ["best", `PB ${clockText(data.best.elapsedSeconds)}`]]} value={choices.rival} onPick={(rival) => change({ rival })} /> : null}
        <Choice label="ความยาว" choices={[[30, "30 วิ"], [60, "60 วิ"], [120, "120 วิ"]]} value={choices.seconds} onPick={(seconds) => change({ seconds })} />
        <Choice label="ขยายความต่างของช่วงช้ากับเร็ว" choices={[[1, "ตามจริง"], [2, "2 เท่า"], [3, "3 เท่า"]]} value={choices.contrast} onPick={(contrast) => change({ contrast })} />
        <Choice label="พื้น" choices={[["satellite", "ดาวเทียม"], ["street", "แผนที่ถนน"]]} value={choices.ground} onPick={(ground) => change({ ground })} />
        <details className="replay-about">
          <summary>ข้อมูลในภาพมาจากไหน</summary>
          {[...ABOUT, ...scene.notes].map((text) => <p key={text}>{text}</p>)}
          <p>{credits.join(" · ")}</p>
        </details>
      </div>
    </Sheet> : null}
    {panel === "video" ? <Sheet title="วิดีโอ" testId="replay-video" onClose={() => setPanel(null)}>
      {(close) => <div className="replay-options">
        <Choice label="ความยาว" choices={[[30, "30 วิ"], [60, "60 วิ"], [120, "120 วิ"]]} value={choices.seconds} onPick={(seconds) => change({ seconds })} />
        <p className="replay-hint">วิดีโอแนวตั้ง 1080 × 1920 ใช้กล้อง ชุด และตัวเลือกที่เลือกไว้ สร้างในเครื่องนี้ อาจใช้เวลาหลายนาที</p>
        {video.title ? <p role="status">{video.title}</p> : null}
        <div className="share-actions">
          <button type="button" className="quiet" disabled={video.disabled} onClick={() => { close(); video.start(); }}>ดาวน์โหลดวิดีโอ</button>
          {video.share ? <button type="button" className="quiet" disabled={video.disabled} onClick={() => { close(); video.share?.(); }}>แชร์วิดีโอ</button> : null}
        </div>
        <p className="replay-hint">ไม่ได้จัดทำโดยผู้จัดงาน วิดีโอแสดงเส้นทางของคุณทั้งหมด</p>
      </div>}
    </Sheet> : null}
  </ShareModal>;
}
