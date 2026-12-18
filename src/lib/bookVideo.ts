"use client";

// Recording a picture book video in the browser — free, nothing leaves the
// computer but the words sent to /api/tts: each frame's page picture with
// a slow zoom and a soft fade into the next, and the narration as the
// sound track (Web Audio → MediaRecorder). It records in real time, so a
// 16-page book takes about as long as reading it.

import { FADE_SECONDS, frameSeconds, zoomAt, type VideoFrame } from "@/utils/bookVideo";

export interface VideoInput {
  frames: VideoFrame[];
  /** Rendered page pictures (with bleed), by page index. */
  images: Record<number, string>;
  /** Bleed as a fraction of the page picture's width and height — cut off before showing. */
  bleed: { x: number; y: number };
  width?: number;
  height?: number;
  background?: string;
}

const MIME = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

export function videoSupported(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement !== "undefined" && "captureStream" in HTMLCanvasElement.prototype && MIME.some((m) => MediaRecorder.isTypeSupported(m));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("unreadable"));
    img.src = src;
  });
}

async function speechBuffer(ac: AudioContext, text: string, lang: string): Promise<AudioBuffer | null> {
  const response = await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, lang }) }).catch(() => null);
  if (!response?.ok) return null;
  try {
    return await ac.decodeAudioData(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** Records the video. `onProgress` gets 0–1 (preparing counts as the first 15%). Resolves with the file and its extension. */
export async function recordBookVideo(input: VideoInput, onProgress: (p: number) => void, signal?: { stop: boolean }): Promise<{ blob: Blob; ext: "mp4" | "webm"; voiced: boolean }> {
  const W = input.width ?? 1280;
  const H = input.height ?? 720;
  const ac = new AudioContext();
  try {
    await ac.resume().catch(() => {});
    // Pictures and voices first.
    const prepared: { imgs: HTMLImageElement[]; audio: AudioBuffer | null }[] = [];
    for (const [i, frame] of input.frames.entries()) {
      const imgs = await Promise.all(frame.pages.map((p) => loadImage(input.images[p])));
      const audio = frame.speech ? await speechBuffer(ac, frame.speech.text, frame.speech.lang) : null;
      prepared.push({ imgs, audio });
      onProgress(((i + 1) / input.frames.length) * 0.15);
      if (signal?.stop) throw new Error("stopped");
    }
    const voiced = prepared.some((f) => f.audio);
    const durations = prepared.map((f) => frameSeconds(f.audio?.duration ?? 0));
    const starts = durations.map((_, i) => durations.slice(0, i).reduce((a, b) => a + b, 0));
    const total = durations.reduce((a, b) => a + b, 0);

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    const dest = ac.createMediaStreamDestination();
    // A steady (silent) signal on the sound track: with gaps of no audio at all the recorder stalls and drops nearly every picture.
    const hush = ac.createConstantSource();
    hush.offset.value = 0;
    hush.connect(dest);
    hush.start();
    // Frames are taken when asked (requestFrame), not whenever the browser feels like composing the canvas.
    const stream = canvas.captureStream(0);
    const videoTrack = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
    for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
    const mime = MIME.find((m) => MediaRecorder.isTypeSupported(m))!;
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const finished = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));

    const draw = (index: number, progress: number, alpha: number) => {
      const { imgs } = prepared[index];
      const zoom = zoomAt(index, progress);
      // The pages side by side, bleed cut off, as big as fits.
      const parts = imgs.map((img) => {
        const sx = img.naturalWidth * input.bleed.x;
        const sy = img.naturalHeight * input.bleed.y;
        return { img, sx, sy, sw: img.naturalWidth - 2 * sx, sh: img.naturalHeight - 2 * sy };
      });
      const rowW = parts.reduce((a, p) => a + p.sw / p.sh, 0);
      const scale = Math.min((W * 0.94) / rowW, H * 0.94) * zoom;
      let x = (W - rowW * scale) / 2;
      const h = scale;
      ctx.globalAlpha = alpha;
      for (const p of parts) {
        const w = (p.sw / p.sh) * scale;
        ctx.drawImage(p.img, p.sx, p.sy, p.sw, p.sh, x, (H - h) / 2, w, h);
        x += w;
      }
      ctx.globalAlpha = 1;
    };

    // One piece (no timeslice): a fragmented file doesn't know its own length in many players.
    recorder.start();
    const t0 = ac.currentTime + 0.15;
    prepared.forEach((f, i) => {
      if (!f.audio) return;
      const source = ac.createBufferSource();
      source.buffer = f.audio;
      source.connect(dest);
      source.start(t0 + starts[i] + 0.35);
    });

    await new Promise<void>((resolve) => {
      // A timer, not requestAnimationFrame: it keeps going (slower) if the tab is hidden, and the audio clock keeps the timing right.
      const frame = () => {
        const t = ac.currentTime - t0;
        if (t >= total || signal?.stop) return resolve();
        let i = starts.findIndex((s, k) => t >= s && t < s + durations[k]);
        if (i < 0) i = 0;
        const local = (t - starts[i]) / durations[i];
        ctx.fillStyle = input.background ?? "#f4efe6";
        ctx.fillRect(0, 0, W, H);
        draw(i, local, 1);
        const left = starts[i] + durations[i] - t;
        if (left < FADE_SECONDS && i + 1 < prepared.length) draw(i + 1, 0, 1 - left / FADE_SECONDS);
        videoTrack.requestFrame?.();
        onProgress(0.15 + 0.85 * Math.max(0, t / total));
        setTimeout(frame, 1000 / 30);
      };
      frame();
    });
    recorder.stop();
    await finished;
    if (signal?.stop) throw new Error("stopped");
    return { blob: new Blob(chunks, { type: mime.split(";")[0] }), ext: mime.startsWith("video/mp4") ? "mp4" : "webm", voiced };
  } finally {
    void ac.close();
  }
}
