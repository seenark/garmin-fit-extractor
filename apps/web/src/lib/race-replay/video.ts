// A Race Replay as a file: the stage and the words of the screen, frame by frame at the size of a story.
import { SHARE_VIDEO } from "../share-card/video-file";
import { STORY_SIZE } from "../year-wrap/cards/contract";
import { encodeCanvasVideo } from "../year-wrap/video";
import { paintHud, type HudInput } from "./hud";
import type { Stage } from "./stage";

/** The stage's own size while a video is made: a phone's, so names and lines are as large as on the screen. */
export const VIDEO_STAGE = { width: 405, height: 720, ratio: STORY_SIZE.width / 405 };

/** The stage must already be at VIDEO_STAGE. */
export async function renderReplayVideo({ stage, codec, onProgress, signal, ...words }: Omit<HudInput, "moment" | "drawn"> & {
  stage: Stage;
  codec: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}): Promise<Blob> {
  const { fps } = SHARE_VIDEO, { story } = words;
  // A long render outlives the screen's patience; a phone that sleeps would stop it.
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  let shown = "";
  try {
    return await encodeCanvasVideo({
      frames: story.seconds * fps, codec, onProgress, signal,
      async drawFrame(context, frame) {
        const moment = story.moment(frame / fps), key = `${moment.unixSeconds} ${moment.stride} ${moment.card}`;
        // The picture stands still at the finish.
        if (key === shown) return;
        const drawn = await stage.drawWhole(story, moment, signal);
        context.drawImage(stage.canvas, 0, 0, STORY_SIZE.width, STORY_SIZE.height);
        paintHud(context, STORY_SIZE, { ...words, moment, drawn });
        shown = key;
      },
    });
  } finally {
    void lock?.release();
  }
}
