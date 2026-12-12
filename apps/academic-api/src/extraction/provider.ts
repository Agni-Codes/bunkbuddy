import { createRequire } from "node:module";
import { dirname } from "node:path";
import { Buffer } from "node:buffer";
import sharp from "sharp";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { createWorker, type Worker } from "tesseract.js";
import { EXTRACTION_LIMITS, type ExtractionPage } from "@bunkbuddy/shared";
const require = createRequire(import.meta.url);
export interface ExtractionInput {
  bytes: Uint8Array;
  mime: string;
}
export interface ExtractionResult {
  pages: ExtractionPage[];
  errors: string[];
}
export interface ExtractionProvider {
  readonly id: string;
  readonly version: string;
  extract(
    input: ExtractionInput,
    onPage?: (page: ExtractionPage) => void,
    signal?: AbortSignal,
  ): Promise<ExtractionResult>;
  render(input: ExtractionInput, page: number): Promise<Uint8Array>;
}
export class LocalDocumentProvider implements ExtractionProvider {
  readonly id = "local-pdfjs-tesseract";
  readonly version =
    "1/pdfjs-" +
    require("pdfjs-dist/package.json").version +
    "/tesseract-" +
    require("tesseract.js/package.json").version;
  async pdf(bytes: Uint8Array) {
    for (const [name, value] of Object.entries({
      DOMMatrix,
      ImageData,
      Path2D,
    }))
      if (!(name in globalThis))
        Object.defineProperty(globalThis, name, {
          value,
          configurable: true,
          writable: true,
        });
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const root = dirname(require.resolve("pdfjs-dist/package.json")).replaceAll(
      "\\",
      "/",
    );
    const task = getDocument({
      data: Uint8Array.from(bytes),
      stopAtErrors: true,
      maxImageSize: EXTRACTION_LIMITS.imagePixels,
      canvasMaxAreaInBytes: EXTRACTION_LIMITS.rasterPixels * 4,
      useSystemFonts: false,
      disableFontFace: true,
      useWorkerFetch: false,
      standardFontDataUrl: root + "/standard_fonts/",
      cMapUrl: root + "/cmaps/",
      cMapPacked: true,
      wasmUrl: root + "/wasm/",
      enableXfa: false,
    });
    try {
      return { doc: await task.promise, close: () => task.destroy() };
    } catch (error) {
      await task.destroy();
      throw error;
    }
  }
  async image(bytes: Uint8Array) {
    const image = sharp(bytes, {
      limitInputPixels: EXTRACTION_LIMITS.imagePixels,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (!["png", "jpeg"].includes(metadata.format ?? ""))
      throw new Error("invalid_image");
    return image
      .rotate()
      .resize({
        width: 2000,
        height: 2000,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
  }
  async render(input: ExtractionInput, page: number): Promise<Uint8Array> {
    if (
      input.bytes.length > EXTRACTION_LIMITS.bytes ||
      input.bytes.length === 0
    )
      throw new Error("file_limit");
    if (!Number.isInteger(page) || page < 1 || page > EXTRACTION_LIMITS.pages)
      throw new Error("page_limit");
    if (input.mime !== "application/pdf") {
      if (page !== 1) throw new Error("page_limit");
      return this.image(input.bytes);
    }
    const { doc, close } = await this.pdf(input.bytes);
    try {
      if (page > doc.numPages) throw new Error("page_limit");
      const pdfPage = await doc.getPage(page),
        base = pdfPage.getViewport({ scale: 1 });
      if (
        !Number.isFinite(base.width * base.height) ||
        base.width <= 0 ||
        base.height <= 0
      )
        throw new Error("pixel_limit");
      const scale = Math.min(
        1.7,
        Math.sqrt(
          EXTRACTION_LIMITS.rasterPixels /
            (Math.ceil(base.width) * Math.ceil(base.height)),
        ),
      );
      const viewport = pdfPage.getViewport({ scale }),
        width = Math.floor(viewport.width),
        height = Math.floor(viewport.height);
      if (
        width < 1 ||
        height < 1 ||
        width * height > EXTRACTION_LIMITS.rasterPixels
      )
        throw new Error("pixel_limit");
      const canvas = createCanvas(width, height);
      await pdfPage.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise;
      return canvas.toBuffer("image/png");
    } finally {
      await close();
    }
  }
  async extract(
    input: ExtractionInput,
    onPage?: (page: ExtractionPage) => void,
  ): Promise<ExtractionResult> {
    if (
      input.bytes.length === 0 ||
      input.bytes.length > EXTRACTION_LIMITS.bytes
    )
      throw new Error("file_limit");
    if (!["application/pdf", "image/png", "image/jpeg"].includes(input.mime))
      throw new Error("unsupported_type");
    let ocr: Worker | undefined;
    const pages: ExtractionPage[] = [],
      errors: string[] = [];
    let total = 0;
    const recognize = async (bytes: Uint8Array) => {
      if (!ocr)
        ocr = await createWorker("eng", 1, {
          langPath: require("@tesseract.js-data/eng").langPath,
          cacheMethod: "none",
          gzip: true,
          workerPath:
            require.resolve("tesseract.js/src/worker-script/node/index.js"),
          logger: () => undefined,
          errorHandler: () => undefined,
        });
      const result = await ocr.recognize(Buffer.from(bytes));
      return {
        text: result.data.text,
        confidence: Math.max(0, Math.min(1, result.data.confidence / 100)),
      };
    };
    const emit = (page: ExtractionPage) => {
      if (page.text.length > EXTRACTION_LIMITS.pageText) {
        page.text = page.text.slice(0, EXTRACTION_LIMITS.pageText);
        errors.push("page_text_limit");
      }
      if (total + page.text.length > EXTRACTION_LIMITS.totalText) {
        errors.push("total_text_limit");
        return false;
      }
      total += page.text.length;
      pages.push(page);
      onPage?.(page);
      return true;
    };
    try {
      if (input.mime !== "application/pdf") {
        const result = await recognize(await this.image(input.bytes));
        emit({ page: 1, ...result, method: "ocr" });
        if (!result.text.trim()) errors.push("no_text_found");
      } else {
        const { doc, close } = await this.pdf(input.bytes);
        try {
          if (doc.numPages > EXTRACTION_LIMITS.pages)
            errors.push("page_limit_reached");
          for (
            let n = 1;
            n <= Math.min(doc.numPages, EXTRACTION_LIMITS.pages);
            n++
          ) {
            try {
              const page = await doc.getPage(n),
                content = await page.getTextContent();
              const lines = new Map<number, { x: number; text: string }[]>();
              for (const item of content.items) {
                if (!("str" in item)) continue;
                const y = Math.round(item.transform[5] / 3) * 3;
                lines.set(y, [
                  ...(lines.get(y) ?? []),
                  { x: item.transform[4], text: item.str },
                ]);
              }
              let text = [...lines.entries()]
                .sort((a, b) => b[0] - a[0])
                .map(([, items]) =>
                  items
                    .sort((a, b) => a.x - b.x)
                    .map((i) => i.text)
                    .join(" ")
                    .trim(),
                )
                .filter(Boolean)
                .join("\n");
              let method: "pdf_text" | "ocr" = "pdf_text",
                confidence: number | null = null;
              if (!text.trim()) {
                const result = await recognize(await this.render(input, n));
                text = result.text;
                confidence = result.confidence;
                method = "ocr";
              }
              if (!emit({ page: n, text, method, confidence })) break;
              if (!text.trim()) errors.push("no_text_found");
              page.cleanup();
            } catch {
              errors.push("page_extraction_failed");
            }
          }
        } finally {
          await close();
        }
      }
    } finally {
      await ocr?.terminate();
    }
    return { pages, errors: [...new Set(errors)] };
  }
}
