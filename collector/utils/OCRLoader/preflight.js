const fs = require("fs");

/**
 * RagmyAI: checks run before OCR on a PDF that has no text layer (a scan).
 * OCR converts every page to an image and runs Tesseract on it, which can use
 * far more memory than this server has (see the 26 Nov 2026 freeze). These
 * checks only read the PDF's structure and image headers; no page image is
 * decoded. Normal PDFs with selectable text never reach this code.
 *
 * Every limit can be changed in .env:
 *   OCR_MAX_PAGES              default 30   (#1)
 *   OCR_MAX_MB_PER_PAGE        default 3    (#2)
 *   OCR_MAX_IMAGE_MEGAPIXELS   default 25   (#3)
 *   OCR_MAX_IMAGES_PER_PAGE    default 5    (#5, average over the document)
 *   OCR_MAX_PAGE_SIZE_PT       default 2000 (#6, longest side, 72 pt = 1 inch)
 */

const LIMITS = {
  maxPages: numberFromEnv("OCR_MAX_PAGES", 30),
  maxMbPerPage: numberFromEnv("OCR_MAX_MB_PER_PAGE", 3),
  maxImageMegapixels: numberFromEnv("OCR_MAX_IMAGE_MEGAPIXELS", 25),
  maxImagesPerPage: numberFromEnv("OCR_MAX_IMAGES_PER_PAGE", 5),
  maxPageSizePt: numberFromEnv("OCR_MAX_PAGE_SIZE_PT", 2000),
};

// #4: image formats that are slow and memory hungry to decode.
const HEAVY_FILTERS = ["JPXDecode", "JBIG2Decode"];

const FRIENDLY_SUFFIX =
  "Please upload a PDF with selectable text, or copy the text into Text Input.";

function numberFromEnv(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function log(text, ...args) {
  console.log(`\x1b[36m[OCRPreflight]\x1b[0m ${text}`, ...args);
}

function fail(check, reason, details = {}) {
  log(`Skipping OCR (${check}): ${reason}`, details);
  return { ok: false, check, reason: `${reason} ${FRIENDLY_SUFFIX}` };
}

/**
 * Reads the image dictionaries straight from the file. Image XObjects are
 * streams, and streams are never stored inside compressed object streams, so
 * their dictionaries are always readable as plain text in the file.
 * @param {Buffer} buffer
 * @returns {{width:number|null,height:number|null,filters:string[],data:Buffer|null}[]}
 */
function findImages(buffer) {
  const text = buffer.toString("latin1");
  const images = [];
  const pattern = /\/Subtype\s*\/Image\b/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const objStart = text.lastIndexOf(" obj", match.index);
    const endObjBefore = text.lastIndexOf("endobj", match.index);
    if (objStart === -1 || endObjBefore > objStart) continue; // inline or odd layout
    const streamKeyword = text.indexOf("stream", match.index);
    const endObjAfter = text.indexOf("endobj", match.index);
    if (streamKeyword === -1 || (endObjAfter !== -1 && endObjAfter < streamKeyword))
      continue; // not a stream object
    const dict = text.slice(objStart, streamKeyword);

    const width = intValue(dict, "Width");
    const height = intValue(dict, "Height");
    const filters = filterNames(dict);

    // Stream data starts after "stream" plus its end of line.
    let dataStart = streamKeyword + "stream".length;
    if (text[dataStart] === "\r") dataStart++;
    if (text[dataStart] === "\n") dataStart++;
    const dataEnd = text.indexOf("endstream", dataStart);
    const data = dataEnd === -1 ? null : buffer.subarray(dataStart, dataEnd);

    images.push({ width, height, filters, data });
    pattern.lastIndex = streamKeyword;
  }
  return images;
}

function intValue(dict, key) {
  // Direct numbers only; an indirect value like "/Width 12 0 R" returns null.
  const m = dict.match(new RegExp(`\\/${key}\\s+(\\d+)(?!\\s+\\d+\\s+R)`));
  return m ? Number(m[1]) : null;
}

function filterNames(dict) {
  const m = dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/);
  if (!m) return [];
  return (m[1].match(/\/[A-Za-z0-9]+/g) || []).map((f) => f.slice(1));
}

/** #7: a complete JPEG starts with FFD8 and ends with FFD9 (allowing end-of-line padding). */
function jpegLooksComplete(data) {
  if (!data || data.length < 4) return false;
  if (data[0] !== 0xff || data[1] !== 0xd8) return false;
  const tail = data.subarray(Math.max(0, data.length - 32));
  for (let i = tail.length - 2; i >= 0; i--) {
    if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
  }
  return false;
}

/**
 * Runs checks #1 to #9 before OCR.
 * @param {string} filePath
 * @returns {Promise<{ok: true} | {ok: false, check: string, reason: string}>}
 */
async function checkPdfBeforeOcr(filePath) {
  let buffer;
  try {
    buffer = fs.readFileSync(filePath);
  } catch (e) {
    return fail("#8 structure", "This PDF could not be read.", { error: e.message });
  }

  // #8: structure. A PDF starts with %PDF- and ends with %%EOF; a missing
  // marker usually means a truncated or broken file.
  const head = buffer.subarray(0, 1024).toString("latin1");
  const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString("latin1");
  if (!head.includes("%PDF-") || !tail.includes("%%EOF"))
    return fail("#8 structure", "This PDF looks damaged or incomplete.");

  const encrypted = /\/Encrypt\s/.test(tail) || /\/Encrypt\s/.test(head);

  let pdfDocument = null;
  try {
    const pdfjs = await import("pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js");
    try {
      pdfDocument = await pdfjs.getDocument({
        data: new Uint8Array(buffer),
        stopAtErrors: true,
      });
    } catch (e) {
      // #9: password protected.
      if (e?.name === "PasswordException")
        return fail("#9 password", "This PDF is password protected.");
      // #8: the PDF reader could not open it.
      return fail("#8 structure", "This PDF looks damaged and could not be opened.", {
        error: e?.message,
      });
    }

    const numPages = pdfDocument.numPages;

    // #1: page count.
    if (numPages > LIMITS.maxPages)
      return fail(
        "#1 pages",
        `This scanned PDF has ${numPages} pages, more than the ${LIMITS.maxPages} pages we can read from scans.`
      );

    // #2: file size per page.
    const mbPerPage = buffer.length / (1024 * 1024) / Math.max(numPages, 1);
    if (mbPerPage > LIMITS.maxMbPerPage)
      return fail(
        "#2 size per page",
        `This scanned PDF is too heavy to read (${mbPerPage.toFixed(1)} MB per page).`
      );

    // #6: page size (longest side of the MediaBox, in points).
    for (let p = 1; p <= numPages; p++) {
      const page = await pdfDocument.getPage(p);
      const [x0, y0, x1, y1] = page.view || [0, 0, 0, 0];
      const longest = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
      if (longest > LIMITS.maxPageSizePt)
        return fail(
          "#6 page size",
          `Page ${p} of this scanned PDF is too large to read (poster or plan size).`,
          { longestSidePt: Math.round(longest) }
        );
    }

    const images = findImages(buffer);

    // #5: images per page (average over the document).
    const imagesPerPage = images.length / Math.max(numPages, 1);
    if (imagesPerPage > LIMITS.maxImagesPerPage)
      return fail(
        "#5 images per page",
        "This scanned PDF has too many images per page to read.",
        { images: images.length, pages: numPages }
      );

    for (const img of images) {
      // #4: heavy formats.
      const heavy = img.filters.find((f) => HEAVY_FILTERS.includes(f));
      if (heavy)
        return fail(
          "#4 image format",
          `This scanned PDF uses an image format (${heavy}) that is too heavy to read.`
        );

      // #3: image size.
      if (img.width && img.height) {
        const megapixels = (img.width * img.height) / 1_000_000;
        if (megapixels > LIMITS.maxImageMegapixels)
          return fail(
            "#3 image size",
            `This scanned PDF has very large page images (${img.width} x ${img.height}).`,
            { megapixels: megapixels.toFixed(1) }
          );
      }

      // #7: JPEG integrity. Only plain DCTDecode streams in unencrypted files
      // can be checked byte by byte.
      if (
        !encrypted &&
        img.filters.length === 1 &&
        img.filters[0] === "DCTDecode" &&
        !jpegLooksComplete(img.data)
      )
        return fail("#7 damaged image", "This scanned PDF has a damaged page image.");
    }

    log("All checks passed.", {
      pages: numPages,
      mbPerPage: mbPerPage.toFixed(2),
      images: images.length,
    });
    return { ok: true };
  } catch (e) {
    return fail("#8 structure", "This PDF looks damaged and could not be checked.", {
      error: e?.message,
    });
  } finally {
    try {
      if (pdfDocument) await pdfDocument.destroy();
    } catch {}
  }
}

module.exports = { checkPdfBeforeOcr, findImages, jpegLooksComplete, LIMITS };
