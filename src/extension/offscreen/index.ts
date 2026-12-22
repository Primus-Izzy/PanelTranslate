import {
  ExtensionMessage,
  ImageSource,
  OcrRegionResult,
  RenderOptions,
  TextRegion,
  Translation,
} from '@core/types';
import { TesseractOCREngine, DEFAULT_TESSDATA_URL } from '@core/ocr';
import { drawTranslationsOnCanvas } from '@core/render-utils';
import { payloadRecord, isImageSource } from '@core/message-payload';

/**
 * Offscreen OCR host.
 *
 * MV3 service workers cannot spawn Web Workers, so Tesseract runs here, in an
 * offscreen document the background creates on demand. The background sends
 * OFFSCREEN_OCR messages with an image source: the picture as a data URL, or its
 * address, which this page then downloads (extension pages hold the host
 * permissions). It decodes the image, runs OCR, and replies with positioned text
 * regions. OFFSCREEN_COMPOSE draws a translation into the image, for saving.
 */

const engine = new TesseractOCREngine();
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const IDLE_SHUTDOWN_MS = 90_000;

// Auto-translate can request several images at once; a single Tesseract worker
// must process one job at a time, so OCR requests queue through this chain.
let ocrQueue: Promise<unknown> = Promise.resolve();
function enqueueOcr<T>(job: () => Promise<T>): Promise<T> {
  const next = ocrQueue.then(job, job);
  ocrQueue = next.catch(() => undefined);
  return next;
}

/**
 * Jobs in flight. The idle reclaim must never terminate a worker that is
 * still recognizing: the timer used to be armed only after a job finished and
 * cleared only by the next arming, so a timer left over from the previous job
 * could fire in the middle of the current one and pull the worker out from
 * under it. That surfaced as a random "Text detection failed" on exactly the
 * large pages that take longest.
 */
let activeJobs = 0;

function cancelIdleShutdown(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleShutdown(): void {
  cancelIdleShutdown();
  idleTimer = setTimeout(() => {
    idleTimer = null;
    // A job may have started between arming this and it firing.
    if (activeJobs > 0) return;
    engine.cleanup().catch(() => undefined);
  }, IDLE_SHUTDOWN_MS);
}

async function fetchImageData(
  source: ImageSource
): Promise<{ data: ImageData; width: number; height: number }> {
  const url = source.kind === 'url' ? source.url : source.dataUrl;
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`Failed to fetch image (${response.status})`);
  }

  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);

  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2d context');
    }
    ctx.drawImage(bitmap, 0, 0);
    return {
      data: ctx.getImageData(0, 0, bitmap.width, bitmap.height),
      width: bitmap.width,
      height: bitmap.height,
    };
  } finally {
    bitmap.close();
  }
}

type OcrRequest = Parameters<typeof runOcr>[0];
type ComposeRequest = Parameters<typeof composeImage>[0];

/** The OFFSCREEN_OCR payload, checked: any extension context can send this document messages. */
function asOcrRequest(message: ExtensionMessage): OcrRequest {
  const { source, languages, minConfidence, langPath } = payloadRecord(message);
  if (
    !isImageSource(source) ||
    typeof languages !== 'string' ||
    typeof minConfidence !== 'number'
  ) {
    throw new Error('Invalid OCR request');
  }
  return {
    source,
    languages,
    minConfidence,
    langPath: typeof langPath === 'string' ? langPath : undefined,
  };
}

/** The OFFSCREEN_COMPOSE payload, checked the same way. */
function asComposeRequest(message: ExtensionMessage): ComposeRequest {
  const { source, regions, translations, overlay } = payloadRecord(message);
  if (!isImageSource(source) || !Array.isArray(regions) || !Array.isArray(translations)) {
    throw new Error('Invalid compose request');
  }
  return {
    source,
    regions: regions as TextRegion[],
    translations: translations as Translation[],
    overlay: overlay && typeof overlay === 'object' ? (overlay as RenderOptions) : undefined,
  };
}

async function runOcr(payload: {
  source: ImageSource;
  languages: string;
  minConfidence: number;
  langPath?: string;
}): Promise<OcrRegionResult> {
  const { source, languages, minConfidence, langPath } = payload;

  activeJobs += 1;
  cancelIdleShutdown();

  try {
    // Offscreen documents only get chrome.runtime, so any storage-backed
    // overrides (test/offline tessdata hosts) arrive in the payload.
    await engine.initialize({
      workerPath: chrome.runtime.getURL('tesseract/worker.min.js'),
      corePath: chrome.runtime.getURL('tesseract/core/tesseract-core-simd.wasm.js'),
      langPath: langPath || DEFAULT_TESSDATA_URL,
      languages,
    });

    const { data, width, height } = await fetchImageData(source);
    const regions: TextRegion[] = await engine.detectText(data, { minConfidence });

    return { regions, width, height };
  } finally {
    // Arm the reclaim on the failure path too. A throw from initialize, the
    // image fetch or detectText used to skip it entirely, stranding a fully
    // loaded worker and its wasm heap for the life of the session, since
    // nothing ever closes the offscreen document.
    activeJobs -= 1;
    scheduleIdleShutdown();
  }
}

/** Compose the translated result over the original image and return a data URL
 *  (for the save-translated-pages feature). */
async function composeImage(payload: {
  source: ImageSource;
  regions: TextRegion[];
  translations: Translation[];
  overlay?: RenderOptions;
}): Promise<string> {
  const url = payload.source.kind === 'url' ? payload.source.url : payload.source.dataUrl;
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`Failed to fetch image (${response.status})`);
  }
  const bitmap = await createImageBitmap(await response.blob());

  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire 2d context');
    ctx.drawImage(bitmap, 0, 0);
    drawTranslationsOnCanvas(canvas, payload.regions, payload.translations, payload.overlay);

    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to encode result'));
      reader.readAsDataURL(blob);
    });
  } finally {
    bitmap.close();
  }
}

chrome.runtime.onMessage.addListener(
  (message: ExtensionMessage, _sender, sendResponse: (response: unknown) => void) => {
    if (message.type === 'OFFSCREEN_PING') {
      sendResponse({ pong: true });
      return false;
    }

    if (message.type === 'OFFSCREEN_OCR') {
      enqueueOcr(() => runOcr(asOcrRequest(message)))
        .then((result) => sendResponse({ success: true, result }))
        .catch((error: unknown) => {
          console.error('Offscreen OCR failed:', error);
          sendResponse({
            success: false,
            error: error instanceof Error ? error.message : 'OCR failed',
          });
        });
      return true; // async response
    }

    if (message.type === 'OFFSCREEN_COMPOSE') {
      Promise.resolve()
        .then(() => composeImage(asComposeRequest(message)))
        .then((dataUrl) => sendResponse({ success: true, dataUrl }))
        .catch((error: unknown) => {
          console.error('Offscreen compose failed:', error);
          sendResponse({
            success: false,
            error: error instanceof Error ? error.message : 'Compose failed',
          });
        });
      return true; // async response
    }

    return false;
  }
);
