import "server-only";

// The generic build: SVG only, no Node or canvas code.
import { toSVG } from "bwip-js/generic";

// A QR code as SVG markup. Only our own links go in, never personal data:
// the link opens a page that checks the database. Medium error correction
// survives a creased or smudged printout.
export function qrCodeSvg(url: string) {
  if (!/^https?:\/\/[^\s"<>]+$/.test(url)) throw new Error("Not a link");
  const options = {
    bcid: "qrcode",
    text: url,
    // A BWIPP option the typings leave out.
    eclevel: "M",
    // The quiet zone scanners need: 4 modules.
    paddingwidth: 4,
    paddingheight: 4,
    backgroundcolor: "FFFFFF",
  };
  return toSVG(options);
}
