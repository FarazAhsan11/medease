import "server-only";

// The generic build: SVG only, no Node or canvas code.
import { toSVG } from "bwip-js/generic";

// QR codes of our own links only, never personal data: the link opens a page
// that checks the database. Medium error correction survives a creased or
// smudged printout.
function qrOptions(url: string) {
  if (!/^https?:\/\/[^\s"<>]+$/.test(url)) throw new Error("Not a link");
  return {
    bcid: "qrcode",
    text: url,
    // A BWIPP option the typings leave out.
    eclevel: "M",
    // The quiet zone scanners need: 4 modules.
    paddingwidth: 4,
    paddingheight: 4,
  };
}

export function qrCodeSvg(url: string) {
  return toSVG({ ...qrOptions(url), backgroundcolor: "FFFFFF" });
}

// The same code as one even-odd path in a square of `size` units, quiet zone
// included, for drawing into a PDF (the lab report stamp).
export function qrCodePath(url: string) {
  const svg = toSVG(qrOptions(url));
  const size = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
  const paths = [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
  if (!size || paths.length === 0) throw new Error("Unexpected QR markup");
  return { path: paths.join(" "), size };
}
