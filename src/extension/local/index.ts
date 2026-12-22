import {
  ErrorMessage,
  ExtensionMessage,
  TextRegion,
  Translation,
  TranslationCompleteMessage,
  UserSettings,
} from '@core/types';
import {
  TesseractOCREngine,
  DEFAULT_TESSDATA_URL,
  isoToTesseractLanguages,
  isBundledLanguageSet,
} from '@core/ocr';
import { drawTranslationsOnCanvas } from '@core/render-utils';

/**
 * Local file translation page.
 *
 * Classic mode runs Tesseract right here (extension pages can host workers) and
 * sends only the detected text to the background for translation. AI mode hands
 * the image to the background, which sends it to the configured AI provider
 * (Gemini, OpenAI or Claude). The image leaves this machine only in AI mode.
 */

const dropZone = document.getElementById('dropZone') as HTMLElement;
const fileInput = document.getElementById('fileInput') as HTMLInputElement;
const workArea = document.getElementById('workArea') as HTMLElement;
const previewImage = document.getElementById('previewImage') as HTMLImageElement;
const translateBtn = document.getElementById('translateBtn') as HTMLButtonElement;
const downloadBtn = document.getElementById('downloadBtn') as HTMLButtonElement;
const resetBtn = document.getElementById('resetBtn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLElement;
const targetSelect = document.getElementById('targetLanguage') as HTMLSelectElement;
const modeBadge = document.getElementById('modeBadge') as HTMLElement;
const resultsList = document.getElementById('resultsList') as HTMLElement;
const pairsEl = document.getElementById('pairs') as HTMLElement;

let currentDataUrl = '';
let settings: UserSettings | null = null;
let lastRegions: TextRegion[] = [];
let lastTranslations: Translation[] = [];
let pendingImageId = '';
let ocrEngine: TesseractOCREngine | null = null;

function setStatus(text: string, kind: '' | 'error' | 'success' = ''): void {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`.trim();
}

function sendMessage<T = unknown>(message: ExtensionMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response as T);
      }
    });
  });
}

async function loadSettings(): Promise<void> {
  try {
    settings = await sendMessage<UserSettings>({ type: 'GET_SETTINGS' });
  } catch {
    settings = null;
  }
  const mode = settings?.engineMode === 'ai' ? 'AI mode' : 'Classic mode (Tesseract)';
  modeBadge.textContent = mode;
  if (settings?.defaultLanguage) {
    targetSelect.value = settings.defaultLanguage;
  }
}

function acceptFile(file: File | undefined | null): void {
  if (!file || !file.type.startsWith('image/')) {
    setStatus('That does not look like an image file.', 'error');
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    currentDataUrl = String(reader.result);
    previewImage.src = currentDataUrl;
    dropZone.hidden = true;
    workArea.hidden = false;
    downloadBtn.hidden = true;
    resultsList.hidden = true;
    pairsEl.innerHTML = '';
    clearOverlay();
    setStatus('Ready. Pick a language and hit Translate.');
  };
  reader.readAsDataURL(file);
}

function clearOverlay(): void {
  const holder = previewImage.parentElement;
  holder?.querySelectorAll('.pt-local-overlay').forEach((el) => el.remove());
}

function renderOverlay(regions: TextRegion[], translations: Translation[]): void {
  clearOverlay();
  const holder = previewImage.parentElement as HTMLElement;
  const naturalW = previewImage.naturalWidth || 1;
  const naturalH = previewImage.naturalHeight || 1;

  const canvas = document.createElement('canvas');
  canvas.className = 'pt-local-overlay';
  canvas.width = naturalW;
  canvas.height = naturalH;
  canvas.style.position = 'absolute';
  canvas.style.left = `${previewImage.offsetLeft}px`;
  canvas.style.top = `${previewImage.offsetTop}px`;
  canvas.style.width = `${previewImage.clientWidth}px`;
  canvas.style.height = `${previewImage.clientHeight}px`;
  canvas.style.pointerEvents = 'none';

  drawTranslations(canvas, regions, translations);
  holder.style.position = 'relative';
  holder.appendChild(canvas);
}

function drawTranslations(
  canvas: HTMLCanvasElement,
  regions: TextRegion[],
  translations: Translation[]
): void {
  drawTranslationsOnCanvas(canvas, regions, translations, settings?.overlaySettings);
}

function renderPairs(regions: TextRegion[], translations: Translation[]): void {
  const byId = new Map(translations.map((t) => [t.id, t]));
  pairsEl.innerHTML = '';
  regions.forEach((region, index) => {
    const translation = byId.get(region.id) ?? translations[index];
    if (!translation) return;
    const row = document.createElement('div');
    row.className = 'pair';
    const orig = document.createElement('div');
    orig.className = 'orig';
    orig.textContent = region.text;
    const trans = document.createElement('div');
    trans.className = 'trans';
    trans.textContent = translation.translatedText;
    row.appendChild(orig);
    row.appendChild(trans);
    pairsEl.appendChild(row);
  });
  resultsList.hidden = false;
}

function showResult(regions: TextRegion[], translations: Translation[]): void {
  lastRegions = regions;
  lastTranslations = translations;
  renderOverlay(regions, translations);
  renderPairs(regions, translations);
  downloadBtn.hidden = false;
  translateBtn.disabled = false;
  setStatus(
    `Translated ${translations.length} text region${translations.length === 1 ? '' : 's'}.`,
    'success'
  );
}

async function classicTranslate(target: string): Promise<void> {
  setStatus('Reading text (Tesseract runs on your machine)…');

  if (!ocrEngine) {
    ocrEngine = new TesseractOCREngine();
  }

  const overrides = await chrome.storage.local.get(['pt_lang_path', 'pt_ocr_languages']);
  const languages =
    typeof overrides.pt_ocr_languages === 'string' && overrides.pt_ocr_languages
      ? overrides.pt_ocr_languages
      : isoToTesseractLanguages('auto');
  // Prefer the in-extension traineddata bundle when it covers the languages;
  // the engine falls back through the remote chain otherwise.
  const langPath =
    typeof overrides.pt_lang_path === 'string' && overrides.pt_lang_path
      ? overrides.pt_lang_path
      : isBundledLanguageSet(languages)
        ? chrome.runtime.getURL('tessdata')
        : DEFAULT_TESSDATA_URL;

  await ocrEngine.initialize({
    workerPath: chrome.runtime.getURL('tesseract/worker.min.js'),
    corePath: chrome.runtime.getURL('tesseract/core/tesseract-core-simd.wasm.js'),
    langPath,
    languages,
  });

  const canvas = document.createElement('canvas');
  canvas.width = previewImage.naturalWidth;
  canvas.height = previewImage.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(previewImage, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const regions = await ocrEngine.detectText(imageData, { minConfidence: 0.6 });
  if (regions.length === 0) {
    throw new Error('No text detected in this image');
  }

  setStatus(`Found ${regions.length} region${regions.length === 1 ? '' : 's'}, translating…`);
  const response = await sendMessage<{ translations?: Translation[]; error?: string }>({
    type: 'TRANSLATE_TEXTS',
    payload: {
      texts: regions.map((r) => r.text),
      sourceLanguage: 'auto',
      targetLanguage: target,
    },
  });

  if (!response?.translations) {
    throw new Error(response?.error || 'Translation failed');
  }

  // A text that failed comes back as it was. Painting that would pass a failure off as a success.
  const translated = response.translations.flatMap((translation, i) =>
    regions[i] && !translation.failed ? [{ region: regions[i], translation }] : []
  );
  showResult(
    translated.map(({ region }) => region),
    // Align ids so overlay lookup works.
    translated.map(({ region, translation }) => ({ ...translation, id: region.id }))
  );
}

async function aiTranslate(target: string): Promise<void> {
  setStatus('Sending to your AI provider for reading and translation…');
  pendingImageId = `local_${Date.now()}`;

  const ack = await sendMessage<{ accepted?: boolean; error?: string }>({
    type: 'TRANSLATE_IMAGE',
    payload: {
      imageId: pendingImageId,
      source: { kind: 'dataUrl', dataUrl: currentDataUrl },
      naturalWidth: previewImage.naturalWidth,
      naturalHeight: previewImage.naturalHeight,
      targetLanguage: target,
      options: { sourceLanguage: 'auto', targetLanguage: target },
    },
  });

  if (!ack || ack.error) {
    throw new Error(ack?.error || 'Background rejected the request');
  }
  // Completion arrives via the runtime message listener below.
}

chrome.runtime.onMessage.addListener((message: ExtensionMessage) => {
  if (message.type === 'TRANSLATION_COMPLETE') {
    const payload = (message as TranslationCompleteMessage).payload;
    if (payload.imageId === pendingImageId) {
      showResult(payload.regions, payload.translations);
      pendingImageId = '';
    }
  }

  if (message.type === 'ERROR') {
    const { error, details } = (message as ErrorMessage).payload ?? {};
    if (pendingImageId && details?.imageId === pendingImageId) {
      translateBtn.disabled = false;
      setStatus(typeof error === 'string' && error ? error : 'Translation failed', 'error');
      pendingImageId = '';
    }
  }
});

translateBtn.addEventListener('click', async () => {
  if (!currentDataUrl) return;
  translateBtn.disabled = true;
  clearOverlay();
  downloadBtn.hidden = true;

  const target = targetSelect.value || 'en';
  await loadSettings();

  try {
    if (settings?.engineMode === 'ai') {
      await aiTranslate(target);
    } else {
      await classicTranslate(target);
    }
  } catch (error) {
    translateBtn.disabled = false;
    setStatus(error instanceof Error ? error.message : 'Translation failed', 'error');
  }
});

downloadBtn.addEventListener('click', () => {
  if (!lastRegions.length) return;
  const canvas = document.createElement('canvas');
  canvas.width = previewImage.naturalWidth;
  canvas.height = previewImage.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(previewImage, 0, 0);
  drawTranslations(canvas, lastRegions, lastTranslations);

  const link = document.createElement('a');
  link.download = 'paneltranslate-result.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
});

resetBtn.addEventListener('click', () => {
  currentDataUrl = '';
  lastRegions = [];
  lastTranslations = [];
  clearOverlay();
  workArea.hidden = true;
  dropZone.hidden = false;
  fileInput.value = '';
  setStatus('');
});

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') fileInput.click();
});
fileInput.addEventListener('change', () => acceptFile(fileInput.files?.[0]));

['dragenter', 'dragover'].forEach((eventName) => {
  dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    dropZone.classList.add('drag-over');
  });
});

['dragleave', 'drop'].forEach((eventName) => {
  dropZone.addEventListener(eventName, (e) => {
    e.preventDefault();
    dropZone.classList.remove('drag-over');
  });
});

dropZone.addEventListener('drop', (e) => {
  acceptFile((e as DragEvent).dataTransfer?.files?.[0]);
});

void loadSettings();
