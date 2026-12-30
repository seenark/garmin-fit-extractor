import { describe, expect, test } from "bun:test";

import { ApiError } from "../api";
import { MAX_FILE_BYTES, prepare, UploadQueue } from "./files";
import type { RaceFile } from "./types";

const file = (name: string, type = "image/jpeg") => new File(["x"], name, { type });
const picked = (name: string) => ({ file: file(name), category: "photo" as const });

/** A server that answers only when told to. */
function held() {
  const calls: { name: string; done: () => void; fail: (code: string) => void; progress: (share: number) => void }[] = [];
  const queue = new UploadQueue((sent, progress) => {
    const { promise, resolve, reject } = Promise.withResolvers<RaceFile>();
    calls.push({
      name: sent.file.name, progress,
      done: () => resolve({ id: `id-${sent.file.name}` } as RaceFile),
      fail: (code) => reject(new ApiError(409, { code, message: code })),
    });
    return promise;
  });
  const states = () => queue.snapshot().map((upload) => upload.state);
  /** Resolves once the queue has published these states. */
  const reaches = (...expected: string[]) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    const check = () => { if (states().join() === expected.join()) resolve(); };
    queue.subscribe(check);
    check();
    return promise;
  };
  return { queue, calls, states, reaches };
}

describe("UploadQueue", () => {
  test("sends two at a time and starts the next when one settles", async () => {
    const { queue, calls, states, reaches } = held();
    queue.add([picked("a"), picked("b"), picked("c")]);
    expect(states()).toEqual(["uploading", "uploading", "waiting"]);
    calls[0]!.progress(0.5);
    expect(queue.snapshot()[0]!.progress).toBe(0.5);
    calls[0]!.done();
    await reaches("done", "uploading", "uploading");
    expect(calls.map((call) => call.name)).toEqual(["a", "b", "c"]);
    expect(queue.snapshot()[0]!.fileId).toBe("id-a");
  });

  test("a failure keeps its reason and is retried alone", async () => {
    const { queue, calls, reaches } = held();
    queue.add([picked("a"), picked("b")]);
    calls[0]!.fail("RACE_ENTRY_FULL");
    calls[1]!.done();
    await reaches("failed", "done");
    expect(queue.snapshot()[0]!.error?.code).toBe("RACE_ENTRY_FULL");
    queue.retry(queue.snapshot()[0]!.key);
    expect(calls.map((call) => call.name)).toEqual(["a", "b", "a"]);
    calls[2]!.done();
    await reaches("done", "done");
  });
});

describe("prepare", () => {
  const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });

  test("gives a HEIC a copy, even when the phone names no type", async () => {
    expect((await prepare(file("IMG_1.HEIC", ""), async () => jpeg)).copy).toBe(jpeg);
    expect((await prepare(file("a.png", "image/png"), async () => jpeg)).copy).toBeUndefined();
  });

  test("sends the original alone when the browser cannot convert it", async () => {
    const prepared = await prepare(file("a.heic", "image/heic"), async () => { throw new Error("cannot decode"); });
    expect(prepared.copy).toBeUndefined();
    expect(prepared.file.name).toBe("a.heic");
  });

  test("refuses a file over the limit before sending it", async () => {
    const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], "big.jpg", { type: "image/jpeg" });
    await expect(prepare(big)).rejects.toMatchObject({ code: "RACE_FILE_TOO_LARGE" });
  });
});
