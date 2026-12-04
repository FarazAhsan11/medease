import "server-only";

import {
  closePath,
  degrees,
  fill,
  lineTo,
  moveTo,
  PDFDocument,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  rotateDegrees,
  scale,
  setFillingRgbColor,
  StandardFonts,
  translate,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";

import { signerLine, type LabSigner } from "@/features/lab-staff/lib/lab-staff";
import {
  formatVerificationCode,
  verifyRoutes,
} from "@/features/verification/lib/verification-code";

// The sign-off stamp (LAB-17): lines under every page, in a strip added below
// the lab's own content, so nothing the lab printed is covered or moved. A
// correction (LAB-18) adds what it replaces and why; the verification code
// (LAB-12) goes on every page, its QR code on the first. Design:
// docs/lab-reports.md ("The stamp").

// The strip's padding: with two 7pt lines it's 26pt tall.
const PADDING = 8;
// A line too long for the page wraps onto at most this many.
const MAX_WRAPPED_LINES = 3;
const MARGIN = 8;
const MAX_SIZE = 7;
const MIN_SIZE = 5;
const LINE_GAP = 2;

export class UnstampableReportError extends Error {}

// Standard PDF fonts print Windows-1252 only; the signer's details are already
// limited to it, so this only catches the date's special spaces.
const printable = (text: string) =>
  text.replace(/[ -​ ]/g, " ").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

function signedAt(at: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
    timeZoneName: "short",
  }).format(at);
}

// What a correction prints: why, and when the report it replaces was
// released, so a reader can tell the two apart (ISO 15189:2022, 7.4.1.8).
export type StampCorrection = {
  reason: string;
  replacesReleasedAt: string;
};

// Where and how to check the report (LAB-12): the site's host and the
// report's code, as printed beside the QR code.
export type StampVerification = { host: string; code: string };

export function stampLines(
  signer: LabSigner,
  at: Date,
  timeZone: string,
  correction: StampCorrection | null,
  verification: StampVerification,
) {
  return [
    ...(correction
      ? [
          `CORRECTED REPORT. It replaces the report released on ${signedAt(new Date(correction.replacesReleasedAt), timeZone)}.`,
          `Reason for correction: ${correction.reason}`,
        ]
      : []),
    `Reviewed and signed off by ${signerLine(signer)}`,
    `Released electronically in MedEase on ${signedAt(at, timeZone)}`,
    `To check this report is genuine and current, visit ${verification.host}${verifyRoutes.home} and enter ${formatVerificationCode(verification.code)}`,
  ].map(printable);
}

// The largest size, down to MIN_SIZE, at which a line fits; on a page too
// narrow even for that, wrapped at MIN_SIZE onto up to MAX_WRAPPED_LINES.
function fit(font: PDFFont, line: string, width: number) {
  for (let size = MAX_SIZE; size >= MIN_SIZE; size -= 0.5) {
    if (font.widthOfTextAtSize(line, size) <= width) return [{ line, size }];
  }
  const wrapped: string[] = [];
  let rest = line;
  while (rest && wrapped.length < MAX_WRAPPED_LINES - 1) {
    const words = rest.split(" ");
    let taken = words[0];
    let count = 1;
    while (
      count < words.length &&
      font.widthOfTextAtSize(`${taken} ${words[count]}`, MIN_SIZE) <= width
    ) {
      taken = `${taken} ${words[count]}`;
      count++;
    }
    // A single word too wide for the page is shortened below.
    if (font.widthOfTextAtSize(taken, MIN_SIZE) > width) break;
    wrapped.push(taken);
    rest = words.slice(count).join(" ");
  }
  if (!rest) return wrapped.map((part) => ({ line: part, size: MIN_SIZE }));
  if (font.widthOfTextAtSize(rest, MIN_SIZE) <= width) {
    return [...wrapped, rest].map((part) => ({ line: part, size: MIN_SIZE }));
  }
  return [
    ...wrapped.map((part) => ({ line: part, size: MIN_SIZE })),
    shorten(font, rest, width),
  ];
}

// Cut with an ellipsis to fit at MIN_SIZE.
function shorten(font: PDFFont, line: string, width: number) {
  let short = line;
  while (
    short.length > 1 &&
    font.widthOfTextAtSize(`${short}...`, MIN_SIZE) > width
  ) {
    short = short.slice(0, -1);
  }
  return { line: `${short}...`, size: MIN_SIZE };
}

// The QR code's side, quiet zone included: about 23 mm, above the 2 cm sources
// give for reliable phone scanning of a printed code.
const QR_SIDE = 64;
const QR_GAP = 6;
// Below this much room for text beside it, a page gets the lines only.
const MIN_TEXT_WIDTH = 220;

// A QR code as bwip-js draws it (qrCodePath): an even-odd SVG path of M, L and
// Z commands in a square of `size` units, quiet zone included.
export type StampQr = { path: string; size: number };

// The SVG path as PDF path operators, y flipped by the caller's transform.
function qrOperators(qr: StampQr) {
  const tokens = qr.path.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const ops = [];
  for (let i = 0; i < tokens.length;) {
    const command = tokens[i++];
    if (command === "Z") {
      ops.push(closePath());
    } else if (command === "M" || command === "L") {
      const x = Number(tokens[i++]);
      const y = Number(tokens[i++]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error("Unexpected QR path");
      }
      ops.push(command === "M" ? moveTo(x, y) : lineTo(x, y));
    } else {
      throw new Error("Unexpected QR path");
    }
  }
  return ops;
}

// Grows the visible page by the strip on whichever edge is at the bottom as the
// page is shown (pages can be rotated), and writes the lines there, reading
// left to right, with the QR code at the right end when there's room.
function stampPage(
  page: PDFPage,
  font: PDFFont,
  lines: string[],
  qr: StampQr | null,
) {
  const box = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = angle === 90 || angle === 270;
  const across = sideways ? box.height : box.width;
  const withQr =
    qr !== null && across - 2 * MARGIN - QR_SIDE - QR_GAP >= MIN_TEXT_WIDTH;
  const width = across - 2 * MARGIN - (withQr ? QR_SIDE + QR_GAP : 0);
  const { x, y, width: w, height: h } = box;
  const fitted = lines.flatMap((line) => fit(font, line, width));
  const text =
    PADDING + fitted.reduce((total, { size }) => total + size + LINE_GAP, 0);
  const strip = withQr ? Math.max(text, QR_SIDE + PADDING) : text;

  // Where a point of the strip lands on the page: u runs along the text from
  // the reader's left, v up from the strip's outer edge.
  const toPage = (u: number, v: number) =>
    angle === 90
      ? { x: x + w + strip - v, y: y + u }
      : angle === 180
        ? { x: x + w - u, y: y + h + strip - v }
        : angle === 270
          ? { x: x - strip + v, y: y + h - u }
          : { x: x + u, y: y - strip + v };

  const grown =
    angle === 90
      ? { x, y, width: w + strip, height: h }
      : angle === 180
        ? { x, y, width: w, height: h + strip }
        : angle === 270
          ? { x: x - strip, y, width: w + strip, height: h }
          : { x, y: y - strip, width: w, height: h + strip };

  const media = page.getMediaBox();
  const left = Math.min(media.x, grown.x);
  const bottom = Math.min(media.y, grown.y);
  page.setMediaBox(
    left,
    bottom,
    Math.max(media.x + media.width, grown.x + grown.width) - left,
    Math.max(media.y + media.height, grown.y + grown.height) - bottom,
  );
  for (const set of [
    page.setCropBox,
    page.setTrimBox,
    page.setBleedBox,
    page.setArtBox,
  ]) {
    set.call(page, grown.x, grown.y, grown.width, grown.height);
  }

  // Baseline offsets from the strip's outer edge, last line nearest it, the
  // block centred beside a QR code taller than it.
  let offset = 6 + (strip - text) / 2;
  for (const { line, size } of [...fitted].reverse()) {
    page.drawText(line, {
      ...toPage(MARGIN, offset),
      size,
      font,
      color: rgb(0.2, 0.2, 0.2),
      rotate: degrees(angle),
    });
    offset += size + LINE_GAP;
  }

  if (withQr) {
    // Top-left corner, then the code's own units with y running down, on a
    // white square so a tinted page can't spoil the quiet zone.
    const corner = toPage(across - MARGIN - QR_SIDE, (strip + QR_SIDE) / 2);
    const scaled = QR_SIDE / qr.size;
    page.pushOperators(
      pushGraphicsState(),
      translate(corner.x, corner.y),
      rotateDegrees(angle),
      scale(scaled, -scaled),
      setFillingRgbColor(1, 1, 1),
      moveTo(0, 0),
      lineTo(qr.size, 0),
      lineTo(qr.size, qr.size),
      lineTo(0, qr.size),
      closePath(),
      fill(),
      setFillingRgbColor(0, 0, 0),
      ...qrOperators(qr),
      PDFOperator.of(PDFOperatorNames.FillEvenOdd),
      popGraphicsState(),
    );
  }
}

// Returns a new PDF with the stamp on every page. A locked or broken file
// can't be stamped: the signer sends it back for a new copy.
// The QR code goes on the first page only, where a reader looks first; the
// lines, the code among them, go on every page.
export async function stampSignOff(
  file: Uint8Array,
  lines: string[],
  qr: StampQr | null = null,
): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(file, { updateMetadata: false });
  } catch {
    throw new UnstampableReportError();
  }
  const pages = pdf.getPages();
  if (pages.length === 0) throw new UnstampableReportError();

  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pages.forEach((page, index) =>
    stampPage(page, font, lines, index === 0 ? qr : null),
  );
  return pdf.save();
}
