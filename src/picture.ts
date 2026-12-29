// What a banner's file is: its kind, its size, and the same picture without what a camera or an editor wrote into it.
// Everything here works on bytes alone, so that a file is judged by what it is and not by its name.
import { Problem } from "./package.js";

export type Ext = "png" | "jpg" | "gif";
export interface Picture { ext: Ext; width: number; height: number; data: Buffer }

/** Discord shows a banner at 300 x 120 and up to twice that. */
export const MIN = { width: 300, height: 100 };
export const MAX_SIDE = 4096;
/** Discord takes 10 MiB from a bot, and the message itself needs a little of it. */
export const MAX_BYTES = 10_000_000;

const BROKEN = "This file is broken or cut off. Save the picture again and try once more.";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Chunks with text, the place and time of a photo, and the like. */
const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

function png(b: Buffer): Picture {
    if (b.length < 33 || b.toString("latin1", 12, 16) !== "IHDR") throw new Problem(BROKEN);
    const keep = [b.subarray(0, 8)];
    for (let at = 8; ;) {
        if (at + 12 > b.length) throw new Problem(BROKEN);
        const end = at + 12 + b.readUInt32BE(at);
        if (end > b.length) throw new Problem(BROKEN);
        const kind = b.toString("latin1", at + 4, at + 8);
        if (!PNG_DROP.has(kind)) keep.push(b.subarray(at, end));
        if (kind === "IEND") break;
        at = end;
    }
    return { ext: "png", width: b.readUInt32BE(16), height: b.readUInt32BE(20), data: Buffer.concat(keep) };
}

function jpg(b: Buffer): Picture {
    const keep = [b.subarray(0, 2)];
    let size: { width: number; height: number } | undefined;
    for (let at = 2; ;) {
        if (at + 4 > b.length || b[at] !== 0xff) throw new Problem(BROKEN);
        const kind = b[at + 1]!;
        if (kind === 0xff) {
            at++;
            continue;
        }
        const end = at + 2 + b.readUInt16BE(at + 2);
        if (end > b.length) throw new Problem(BROKEN);
        // The frame header: SOF0 to SOF15 without DHT, JPG and DAC.
        if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
            if (end < at + 9) throw new Problem(BROKEN);
            size = { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
        }
        // The picture itself: from here on everything stays, up to its end.
        if (kind === 0xda) {
            const last = b.lastIndexOf(Buffer.from([0xff, 0xd9]));
            if (!size || last < end) throw new Problem(BROKEN);
            keep.push(b.subarray(at, last + 2));
            return { ext: "jpg", ...size, data: Buffer.concat(keep) };
        }
        // APP1 (Exif with the place of a photo, XMP), APP3 to APP13, APP15 and comments go; JFIF, colours and Adobe stay.
        const drop = kind === 0xfe || (kind >= 0xe1 && kind <= 0xef && kind !== 0xe2 && kind !== 0xee);
        if (!drop) keep.push(b.subarray(at, end));
        at = end;
    }
}

export function readPicture(b: Buffer): Picture {
    if (b.length > MAX_BYTES) throw new Problem(`The file is ${(b.length / 1_000_000).toFixed(1)} MB, and ${MAX_BYTES / 1_000_000} MB is the most.`);
    let p: Picture;
    if (b.subarray(0, 8).equals(PNG)) p = png(b);
    else if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) p = jpg(b);
    else if (b.length > 13 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) p = { ext: "gif", width: b.readUInt16LE(6), height: b.readUInt16LE(8), data: b };
    else throw new Problem("Only PNG, JPG and GIF work.");
    if (p.width < MIN.width || p.height < MIN.height) throw new Problem(`The picture is ${p.width} x ${p.height}, too small. Best is 680 x 240.`);
    if (p.width > MAX_SIDE || p.height > MAX_SIDE) throw new Problem(`The picture is ${p.width} x ${p.height}, too big. Best is 680 x 240.`);
    return p;
}
