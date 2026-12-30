// Getting a runner's files to the server: image conversion in the browser, then an upload queue that reports progress.
import { ApiError } from "../api";
import type { ApiErrorDetail } from "../api-types";
import type { RaceFile, RaceFileCategory } from "./types";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const FILE_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,.heic,.heif";
const MAX_SIDE = 2048;

/** A JPEG of HEIC or any image this browser can decode, orientation applied, white behind transparency. Throws when it cannot. */
export async function toJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { promise, resolve, reject } = Promise.withResolvers<Blob>();
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("JPEG encoding failed"))), "image/jpeg", 0.88);
    return await promise;
  } finally {
    bitmap.close();
  }
}

/** Phones often hand over HEIC with no type at all, so the name counts too. */
export const isHeic = (file: { name: string; type: string }) => /^image\/hei[cf]/.test(file.type) || /\.hei[cf]$/i.test(file.name);

export interface Prepared { file: File; copy?: Blob }

/** What to send for one file. A HEIC travels with a JPEG copy when this browser can make one. */
export async function prepare(file: File, convert: (file: File) => Promise<Blob> = toJpeg): Promise<Prepared> {
  if (file.size > MAX_FILE_BYTES) throw new ApiError(413, { code: "RACE_FILE_TOO_LARGE", message: "The file is larger than 20 MB." });
  if (!isHeic(file)) return { file };
  try {
    return { file, copy: await convert(file) };
  } catch {
    return { file };
  }
}

/** A file the runner chose, with the category that decides whether others may see it, set before anything is sent. */
export interface PickedFile { file: File; category: RaceFileCategory }

export const isPdfFile = (file: { name: string; type: string }) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
export const defaultCategory = (file: { name: string; type: string }): RaceFileCategory => (isPdfFile(file) ? "document" : "photo");

/** One multipart upload. `fetch` cannot report upload progress, so this is XHR. */
function sendEntryFile(entryId: string, { file, copy }: Prepared, category: RaceFileCategory, onProgress: (share: number) => void): Promise<RaceFile> {
  const { promise, resolve, reject } = Promise.withResolvers<RaceFile>();
  const form = new FormData();
  form.append("category", category);
  form.append("file", file, file.name);
  if (copy) form.append("copy", copy, "copy.jpg");
  const request = new XMLHttpRequest();
  const fail = (detail?: ApiErrorDetail) =>
    reject(new ApiError(request.status, detail ?? { code: "REQUEST_FAILED", message: "The request could not be completed." }));
  request.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
  request.onload = () => {
    const body = request.response as (RaceFile & { error?: ApiErrorDetail }) | null;
    if (request.status >= 200 && request.status < 300 && body) resolve(body);
    else fail(body?.error);
  };
  request.onerror = () => fail();
  request.open("POST", `/api/v2/race-entries/${encodeURIComponent(entryId)}/files`);
  request.responseType = "json";
  request.send(form);
  return promise;
}

interface Upload {
  key: number;
  name: string;
  state: "waiting" | "uploading" | "done" | "failed";
  /** 0 to 1 of the bytes sent. */
  progress: number;
  error: ApiErrorDetail | null;
  /** Set once the server has stored it. */
  fileId: string | null;
}

type Send = (picked: PickedFile, onProgress: (share: number) => void) => Promise<RaceFile>;

/** Sends files a few at a time; a failed one keeps its reason and can be retried alone. Readable with `useSyncExternalStore`. */
export class UploadQueue {
  private uploads: readonly Upload[] = [];
  private files = new Map<number, PickedFile>();
  private listeners = new Set<() => void>();
  private nextKey = 0;
  private running = 0;

  constructor(private send: Send, private limit = 2) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.uploads;

  add(files: Iterable<PickedFile>) {
    const added = Array.from(files, (picked): Upload => {
      const key = this.nextKey++;
      this.files.set(key, picked);
      return { key, name: picked.file.name, state: "waiting", progress: 0, error: null, fileId: null };
    });
    this.publish([...this.uploads, ...added]);
    this.pump();
  }

  retry(key: number) {
    if (this.uploads.find((upload) => upload.key === key)?.state !== "failed") return;
    this.update(key, { state: "waiting", progress: 0, error: null });
    this.pump();
  }

  /** Drops a failed upload from the list. */
  dismiss(key: number) {
    this.files.delete(key);
    this.publish(this.uploads.filter((upload) => upload.key !== key));
  }

  private pump() {
    while (this.running < this.limit) {
      const next = this.uploads.find((upload) => upload.state === "waiting");
      if (!next) return;
      this.running += 1;
      this.update(next.key, { state: "uploading" });
      void this.run(next.key);
    }
  }

  private async run(key: number) {
    try {
      const stored = await this.send(this.files.get(key)!, (progress) => this.update(key, { progress }));
      this.files.delete(key);
      this.update(key, { state: "done", progress: 1, fileId: stored.id });
    } catch (cause) {
      const error = cause instanceof ApiError ? { code: cause.code, message: cause.message } : { code: "REQUEST_FAILED", message: "" };
      this.update(key, { state: "failed", error });
    } finally {
      this.running -= 1;
      this.pump();
    }
  }

  private update(key: number, change: Partial<Upload>) {
    this.publish(this.uploads.map((upload) => (upload.key === key ? { ...upload, ...change } : upload)));
  }

  private publish(uploads: readonly Upload[]) {
    this.uploads = uploads;
    for (const listener of this.listeners) listener();
  }
}

const queues = new Map<string, UploadQueue>();

/** One queue per Race Entry, kept while the app is open so leaving the page does not lose what is in flight. */
export function entryUploads(entryId: string): UploadQueue {
  let queue = queues.get(entryId);
  if (!queue) {
    queue = new UploadQueue(async ({ file, category }, onProgress) => sendEntryFile(entryId, await prepare(file), category, onProgress));
    queues.set(entryId, queue);
  }
  return queue;
}
