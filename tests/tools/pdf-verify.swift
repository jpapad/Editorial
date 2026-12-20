// An independent reader for the digital PDF checks (phase 3): Apple's PDFKit, part of macOS —
// nothing installed. It reopens a PDF the app wrote, and reports what a reader app would see.
//
//   swift tests/tools/pdf-verify.swift <file.pdf> <out-dir|-> <dpi> [search words…]
//
// Prints one JSON object: page count; each page's size in points and its extracted text; how many
// times each search word is found (PDFKit's own search, as Preview's find bar uses). With an out
// dir, renders every page to out-dir/page-NN.png at <dpi> on white (what a reader shows).
import Foundation
import PDFKit
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 4, let doc = PDFDocument(url: URL(fileURLWithPath: args[1])) else {
  print("{\"error\":\"cannot open\"}")
  exit(1)
}
let outDir = args[2]
let dpi = Double(args[3]) ?? 72
let words = Array(args.dropFirst(4))

var pages: [[String: Any]] = []
for i in 0..<doc.pageCount {
  guard let page = doc.page(at: i) else { continue }
  let box = page.bounds(for: .mediaBox)
  pages.append(["width": box.width, "height": box.height, "text": page.string ?? ""])
  if outDir != "-" {
    let k = dpi / 72
    let w = Int((box.width * k).rounded()), h = Int((box.height * k).rounded())
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.interpolationQuality = .high
    ctx.scaleBy(x: k, y: k)
    ctx.translateBy(x: -box.minX, y: -box.minY)
    if let cg = page.pageRef { ctx.drawPDFPage(cg) }
    let url = URL(fileURLWithPath: String(format: "%@/page-%02d.png", outDir, i + 1))
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
    CGImageDestinationFinalize(dest)
  }
}
var found: [String: Int] = [:]
for w in words { found[w] = doc.findString(w, withOptions: []).count }
let attrs = doc.documentAttributes ?? [:]
var meta: [String: String] = [:]
for (k, v) in attrs { meta["\(k)"] = "\(v)" }
let out: [String: Any] = ["pages": pages, "pageCount": doc.pageCount, "found": found, "meta": meta]
let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
