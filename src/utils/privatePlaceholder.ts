// What a private picture looks like to anyone but its owner (Pagewright 2.0,
// phase 1B validation): a shared link, a class, a collaborator. The picture
// itself is never fetched or made public (utils/privateAssets.ts) — in its
// place, at its exact size, a calm card that says why it isn't shown,
// instead of an empty gap that looks like a broken book. Browser only.

const cache = new Map<string, string>();

/** A PNG data URL of the card, in the shape of the picture it stands for. */
export function privatePlaceholderSrc(label: string, width: number, height: number): string {
  const ratio = width > 0 && height > 0 ? width / height : 1;
  const w = Math.round(ratio >= 1 ? 800 : 800 * ratio);
  const h = Math.round(ratio >= 1 ? 800 / ratio : 800);
  const key = `${label}|${w}x${h}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (typeof document === "undefined") return "";
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#f1f3f6";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#9aa4b2";
  ctx.lineWidth = Math.max(3, Math.min(w, h) * 0.008);
  ctx.setLineDash([18, 12]);
  const m = ctx.lineWidth * 3;
  ctx.strokeRect(m, m, w - 2 * m, h - 2 * m);
  ctx.setLineDash([]);
  // A padlock, drawn (no font or icon needed).
  const s = Math.min(w, h) * 0.12;
  const cx = w / 2;
  const cy = h / 2 - s * 0.6;
  ctx.fillStyle = "#6b7685";
  ctx.strokeStyle = "#6b7685";
  ctx.lineWidth = s * 0.14;
  ctx.beginPath();
  ctx.arc(cx, cy - s * 0.15, s * 0.32, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(cx - s * 0.5, cy - s * 0.15, s, s * 0.75);
  // The words, wrapped to the card.
  const size = Math.max(16, Math.min(w, h) * 0.05);
  ctx.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillStyle = "#3d4652";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const words = label.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > w * 0.8 && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  lines.forEach((l, i) => ctx.fillText(l, cx, cy + s * 0.8 + i * size * 1.3));
  const src = canvas.toDataURL("image/png");
  cache.set(key, src);
  return src;
}
