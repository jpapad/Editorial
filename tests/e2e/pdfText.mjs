// Minimal text extraction for the PDFs this app writes (PDFKit, embedded
// Type0 fonts with ToUnicode maps, FlateDecode content streams). It reads
// the text back the way a PDF reader would: through each font's ToUnicode
// map, so it proves the PDF carries real, selectable text, not drawn glyphs.
// Not a general PDF parser: no object streams, no encryption.
import zlib from "node:zlib";

function objects(buf) {
  const src = buf.toString("latin1");
  const out = new Map();
  const re = /(\d+) 0 obj\b/g;
  let m;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const end = src.indexOf("endobj", start);
    if (end < 0) break;
    const body = src.slice(start, end);
    const si = body.indexOf("stream");
    let dict = body, data = null;
    if (si >= 0) {
      dict = body.slice(0, si);
      let ds = start + si + 6;
      if (src[ds] === "\r") ds++;
      if (src[ds] === "\n") ds++;
      const len = /\/Length (\d+)(?! \d+ R)/.exec(dict);
      const de = len ? ds + Number(len[1]) : start + body.lastIndexOf("endstream");
      data = buf.subarray(ds, de);
      if (/\/FlateDecode/.test(dict)) data = zlib.inflateSync(data);
    }
    out.set(Number(m[1]), { dict, data });
    re.lastIndex = end;
  }
  return out;
}

function parseCMap(text) {
  const map = new Map();
  const hex = (h) => String.fromCodePoint(...(h.replace(/\s+/g, "").match(/.{4}/g) ?? []).map((x) => parseInt(x, 16)));
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, s, d] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(s, 16), hex(d));
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, s, e, rest] of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g)) {
      const a = parseInt(s, 16), b = parseInt(e, 16);
      if (rest.startsWith("[")) [...rest.matchAll(/<([0-9a-fA-F\s]+)>/g)].forEach(([, d], k) => map.set(a + k, hex(d)));
      else { const base = parseInt(rest.slice(1, -1), 16); for (let c = a; c <= b; c++) map.set(c, String.fromCodePoint(base + c - a)); }
    }
  return map;
}

/** Every page's text, in order, decoded through the fonts' ToUnicode maps. */
export function pdfPagesText(buf) {
  const objs = objects(buf);
  const cmapOf = new Map();
  const fontMap = (ref) => {
    if (cmapOf.has(ref)) return cmapOf.get(ref);
    const tu = /\/ToUnicode (\d+) 0 R/.exec(objs.get(ref)?.dict ?? "");
    const map = tu && objs.get(Number(tu[1]))?.data ? parseCMap(objs.get(Number(tu[1])).data.toString("latin1")) : null;
    cmapOf.set(ref, map);
    return map;
  };
  const deref = (s) => { const r = /^\s*(\d+) 0 R/.exec(s); return r ? objs.get(Number(r[1]))?.dict ?? "" : s; };
  const pages = [...objs.values()].filter((o) => /\/Type\s*\/Page\b/.test(o.dict));
  return pages.map((pg) => {
    const res = deref((/\/Resources\s*(\d+ 0 R|<<[\s\S]*)/.exec(pg.dict) ?? [, ""])[1]);
    const fontsDict = deref((/\/Font\s*(\d+ 0 R|<<[^>]*>>)/.exec(res) ?? [, ""])[1]);
    const fonts = Object.fromEntries([...fontsDict.matchAll(/\/([\w.+-]+)\s+(\d+) 0 R/g)].map(([, n, r]) => [n, Number(r)]));
    const cont = /\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(pg.dict)?.[1] ?? "";
    let text = "", font = null;
    for (const [, r] of cont.matchAll(/(\d+) 0 R/g)) {
      const s = objs.get(Number(r))?.data?.toString("latin1") ?? "";
      for (const t of s.matchAll(/\/([\w.+-]+)\s+[\d.]+\s+Tf|\[((?:[^\]\\]|\\.)*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj|\bET\b/g)) {
        if (t[1]) { font = fontMap(fonts[t[1]]); continue; }
        if (t[0] === "ET") { text += "\n"; continue; }
        const hexes = t[2] !== undefined ? [...t[2].matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => h[1]) : [t[3]];
        for (const h of hexes) for (const c of h.match(/.{4}/g) ?? []) text += font?.get(parseInt(c, 16)) ?? "�";
      }
    }
    return text;
  });
}
