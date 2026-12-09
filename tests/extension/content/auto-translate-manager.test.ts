import { AutoTranslateManager, UsageLimitError } from '@extension/content/auto-translate-manager';

const sendMessage = chrome.runtime.sendMessage as jest.Mock;

function makeImg(name: string, rect?: Partial<DOMRect>): HTMLImageElement {
  const img = document.createElement('img');
  img.setAttribute('src', `https://x.test/${name}.png`);
  if (rect) {
    img.getBoundingClientRect = () =>
      ({ top: 0, left: 0, bottom: 10, right: 10, ...rect }) as DOMRect;
  }
  return img;
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('AutoTranslateManager', () => {
  let manager: AutoTranslateManager;
  let processed: string[][];
  let errors: Array<{ image: HTMLImageElement; error: unknown }>;
  const onProcessing = (e: Event) => {
    const { image } = (e as CustomEvent).detail as { image: HTMLImageElement };
    processed[processed.length - 1]?.push(image.src);
  };
  const onError = (e: Event) => errors.push((e as CustomEvent).detail);

  /** Run timers until the queue is drained. */
  async function drain(ms = 10_000) {
    await jest.advanceTimersByTimeAsync(ms);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    sendMessage.mockReset();
    sendMessage.mockImplementation((_m, cb) => cb({ canProcess: true }));
    processed = [[]];
    errors = [];
    document.addEventListener('paneltranslate:image-processing', onProcessing);
    document.addEventListener('paneltranslate:processing-error', onError);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    manager = new AutoTranslateManager();
    manager.updateSettings({ delayBetweenBatches: 100, batchSize: 2 });
  });

  afterEach(() => {
    manager.setEnabled(false);
    document.removeEventListener('paneltranslate:image-processing', onProcessing);
    document.removeEventListener('paneltranslate:processing-error', onError);
    jest.useRealTimers();
  });

  describe('enabling and queueing', () => {
    it('ignores images while disabled', () => {
      manager.addImageToQueue(makeImg('a'));
      expect(manager.getQueueStatus().queueLength).toBe(0);
    });

    it('reports enabled state', () => {
      expect(manager.isAutoTranslateEnabled()).toBe(false);
      manager.setEnabled(true);
      expect(manager.isAutoTranslateEnabled()).toBe(true);
    });

    it('disabling clears the queue', () => {
      manager.setEnabled(true);
      sendMessage.mockImplementation(() => undefined); // loop stays busy on the first image
      manager.addImageToQueue(makeImg('a'));
      manager.addImageToQueue(makeImg('b'));
      expect(manager.getQueueStatus().queueLength).toBe(1);
      manager.setEnabled(false);
      expect(manager.getQueueStatus().queueLength).toBe(0);
      expect(manager.getQueueStatus().isEnabled).toBe(false);
    });

    it('does not queue the same image twice', () => {
      manager.setEnabled(true);
      const hold = makeImg('hold');
      sendMessage.mockImplementation(() => undefined); // never answers: loop stays busy
      manager.addImageToQueue(hold);
      const a = makeImg('a');
      manager.addImageToQueue(makeImg('b'));
      manager.addImageToQueue(makeImg('c'));
      manager.addImageToQueue(a);
      manager.addImageToQueue(a);
      expect(manager.getQueueStatus().queueLength).toBe(3);
    });

    it('puts high priority images first and removeImageFromQueue takes images out', async () => {
      manager.setEnabled(true);
      sendMessage.mockImplementation(() => undefined);
      manager.addImageToQueue(makeImg('first'));
      manager.addImageToQueue(makeImg('n1'));
      manager.addImageToQueue(makeImg('n2'));
      const urgent = makeImg('urgent');
      const n3 = makeImg('n3');
      manager.addImageToQueue(n3);
      manager.addImageToQueue(urgent, 'high');

      expect(manager.getImagePriority(urgent)).toBeGreaterThan(manager.getImagePriority(n3));
      manager.removeImageFromQueue(n3);
      expect(manager.getImagePriority(n3)).toBe(-1);
      // removing something not queued is harmless
      expect(() => manager.removeImageFromQueue(makeImg('ghost'))).not.toThrow();
    });
  });

  describe('batch processing', () => {
    it('dispatches an event per image, in batches of the configured size', async () => {
      manager.setEnabled(true);
      const batches: number[] = [];
      for (const n of ['a', 'b', 'c', 'd', 'e']) manager.addImageToQueue(makeImg(n));

      // The first image starts the loop on its own (batch of 1); the rest are
      // taken two at a time with a 100ms gap between batches.
      await jest.advanceTimersByTimeAsync(0);
      batches.push(processed[0].length);
      await jest.advanceTimersByTimeAsync(100);
      batches.push(processed[0].length);
      await jest.advanceTimersByTimeAsync(100);
      batches.push(processed[0].length);

      expect(batches).toEqual([1, 3, 5]);
      expect(processed[0].map((s) => s.split('/').pop())).toEqual([
        'a.png',
        'b.png',
        'c.png',
        'd.png',
        'e.png',
      ]);
      expect(manager.getQueueStatus().isProcessing).toBe(false);
      expect(manager.getQueueStatus().queueLength).toBe(0);
    });

    it('asks the background for the rate limit before each image', async () => {
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain();
      expect(sendMessage).toHaveBeenCalledWith({ type: 'CHECK_RATE_LIMIT' }, expect.any(Function));
    });

    it('skips the rate-limit check when respectRateLimit is off', async () => {
      manager.updateSettings({ respectRateLimit: false });
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain();
      expect(sendMessage).not.toHaveBeenCalled();
      expect(processed[0]).toHaveLength(1);
    });

    /** Hold the first image in its rate-limit check so later images queue up into one batch. */
    async function queueTogetherBehindHeldImage(images: HTMLImageElement[]) {
      let release: () => void = () => undefined;
      sendMessage.mockImplementationOnce((_m, cb) => {
        release = () => cb({ canProcess: true });
      });
      manager.addImageToQueue(makeImg('lead'));
      images.forEach((img) => manager.addImageToQueue(img));
      release();
      await drain();
    }

    it('puts viewport images ahead of off-screen ones inside a batch', async () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      manager.setEnabled(true);
      const off = makeImg('off', { top: 5000, bottom: 5100 });
      const on = makeImg('on', { top: 10, bottom: 100 });

      await queueTogetherBehindHeldImage([off, on]);

      expect(processed[0].map((s) => s.split('/').pop())).toEqual([
        'lead.png',
        'on.png',
        'off.png',
      ]);
    });

    it('keeps queue order when prioritizeViewport is off', async () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      manager.updateSettings({ prioritizeViewport: false });
      manager.setEnabled(true);
      const off = makeImg('off', { top: 5000, bottom: 5100 });
      const on = makeImg('on', { top: 10, bottom: 100 });

      await queueTogetherBehindHeldImage([off, on]);

      expect(processed[0].map((s) => s.split('/').pop())).toEqual([
        'lead.png',
        'off.png',
        'on.png',
      ]);
    });
  });

  describe('rate limit replies', () => {
    it('lets images through when the background answers canProcess true', async () => {
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain();
      expect(processed[0]).toHaveLength(1);
    });

    it('lets images through when the background answers with something unusable', async () => {
      sendMessage.mockImplementation((_m, cb) => cb({ nonsense: true }));
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain();
      expect(processed[0]).toHaveLength(1);
    });

    it('lets images through when the message itself throws', async () => {
      sendMessage.mockImplementation(() => {
        throw new Error('context invalidated');
      });
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain();
      expect(processed[0]).toHaveLength(1);
      expect(console.warn).toHaveBeenCalledWith('Failed to check rate limit:', expect.any(Error));
    });

    it('a usage-limit reply emits one error event, empties the queue and blocks new images until it passes', async () => {
      sendMessage.mockImplementation((_m, cb) =>
        cb({ canProcess: false, reason: 'Daily limit reached', retryAfterMs: 5000 })
      );
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      manager.addImageToQueue(makeImg('b'));
      manager.addImageToQueue(makeImg('c'));
      await drain(500);

      expect(processed[0]).toHaveLength(0);
      expect(errors.length).toBeGreaterThanOrEqual(1);
      expect(errors[0].error).toBeInstanceOf(UsageLimitError);
      expect((errors[0].error as UsageLimitError).message).toBe('Daily limit reached');
      expect(manager.getQueueStatus().queueLength).toBe(0);

      // blocked
      manager.addImageToQueue(makeImg('d'));
      expect(manager.getQueueStatus().queueLength).toBe(0);

      // limit window passes
      sendMessage.mockImplementation((_m, cb) => cb({ canProcess: true }));
      jest.setSystemTime(Date.now() + 6000);
      manager.addImageToQueue(makeImg('e'));
      await drain();
      expect(processed[0]).toHaveLength(1);
    });

    it('defaults the retry delay to a minute when the reply gives none', async () => {
      sendMessage.mockImplementation((_m, cb) => cb({ canProcess: false }));
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain(100);
      expect((errors[0].error as UsageLimitError).retryAfterMs).toBe(60_000);
      expect((errors[0].error as UsageLimitError).message).toBe('Usage limit reached');
    });
  });

  describe('failure handling', () => {
    it('retries an ordinary failure twice at low priority, then reports it', () => {
      const internals = manager as unknown as {
        handleProcessingError(i: HTMLImageElement, e: unknown): void;
        retryAttempts: Map<HTMLImageElement, number>;
      };
      manager.setEnabled(true);
      sendMessage.mockImplementation(() => undefined); // keep the loop busy on the first image
      manager.addImageToQueue(makeImg('busy'));
      const img = makeImg('flaky');

      internals.handleProcessingError(img, new Error('boom'));
      expect(internals.retryAttempts.get(img)).toBe(1);
      expect(manager.getImagePriority(img)).toBe(1); // queued, at the back
      manager.removeImageFromQueue(img);

      internals.handleProcessingError(img, new Error('boom'));
      expect(internals.retryAttempts.get(img)).toBe(2);
      manager.removeImageFromQueue(img);

      // third failure: retries exhausted
      internals.handleProcessingError(img, new Error('boom'));
      expect(internals.retryAttempts.has(img)).toBe(false);
      expect(manager.getImagePriority(img)).toBe(-1);
      expect(errors).toHaveLength(1);
      expect(errors[0].image).toBe(img);
      expect((errors[0].error as Error).message).toBe('boom');
    });
  });

  describe('visibility', () => {
    it('pauses while the page is hidden and resumes when it becomes visible', async () => {
      manager.updateSettings({ respectRateLimit: false });
      setHidden(true);
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain(2000);
      expect(processed[0]).toHaveLength(0);
      expect(manager.getQueueStatus().queueLength).toBe(1);

      setHidden(false);
      await drain(500);
      expect(processed[0]).toHaveLength(1);
      expect(manager.getQueueStatus().queueLength).toBe(0);
    });

    it('keeps processing in a hidden tab when pauseOnHidden is off', async () => {
      manager.updateSettings({ respectRateLimit: false, pauseOnHidden: false });
      setHidden(true);
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      await drain(500);
      expect(processed[0]).toHaveLength(1);
    });
  });

  describe('queue controls and stats', () => {
    beforeEach(() => {
      manager.setEnabled(true);
      sendMessage.mockImplementation(() => undefined); // loop blocked on first image
      manager.addImageToQueue(makeImg('blocker'));
    });

    it('clearQueue empties the queue', async () => {
      await jest.advanceTimersByTimeAsync(0);
      manager.addImageToQueue(makeImg('a'));
      manager.clearQueue();
      expect(manager.getQueueStatus().queueLength).toBe(0);
    });

    it('prioritizeImages and deprioritizeImages move images to the front and back', async () => {
      await jest.advanceTimersByTimeAsync(0);
      const [a, b, c] = ['a', 'b', 'c'].map((n) => makeImg(n));
      [a, b, c].forEach((i) => manager.addImageToQueue(i));
      manager.prioritizeImages([c]);
      expect(manager.getImagePriority(c)).toBe(3);
      manager.deprioritizeImages([c]);
      expect(manager.getImagePriority(c)).toBe(1);
      expect(manager.getImagePriority(a)).toBe(3);
    });

    it('getQueueStatus and getProcessingStats reflect settings and queue', async () => {
      await jest.advanceTimersByTimeAsync(0);
      manager.updateSettings({ batchSize: 4, delayBetweenBatches: 250 });
      manager.addImageToQueue(makeImg('a'));
      manager.addImageToQueue(makeImg('b'));

      const status = manager.getQueueStatus();
      expect(status).toMatchObject({
        isEnabled: true,
        isProcessing: true,
        queueLength: 2,
        currentBatchSize: 4,
      });
      expect(status.settings.delayBetweenBatches).toBe(250);

      const stats = manager.getProcessingStats();
      expect(stats.batchSize).toBe(4);
      expect(stats.queueLength).toBe(2);
      // 2 images, 3s each, one batch of 4 => 1500ms, no inter-batch delay
      expect(stats.estimatedTimeRemaining).toBe(1500);
    });

    it('estimates extra delay for every batch after the first', async () => {
      await jest.advanceTimersByTimeAsync(0);
      manager.updateSettings({ batchSize: 2, delayBetweenBatches: 1000 });
      for (const n of ['a', 'b', 'c', 'd', 'e']) manager.addImageToQueue(makeImg(n));
      // 5 images: 5*3000/2 + (3-1)*1000
      expect(manager.estimateProcessingTime()).toBe(9500);
    });

    test('estimates zero remaining time for an empty queue', () => {
      manager.clearQueue();
      expect(manager.estimateProcessingTime()).toBe(0);
    });
  });
  describe('pausing', () => {
    test('pauseProcessing stops further batches from running', async () => {
      manager.updateSettings({ batchSize: 1, delayBetweenBatches: 100 });
      manager.setEnabled(true);
      for (const n of ['a', 'b', 'c', 'd']) manager.addImageToQueue(makeImg(n));
      manager.pauseProcessing();
      await jest.advanceTimersByTimeAsync(1000);
      expect(manager.getQueueStatus().queueLength).toBeGreaterThan(0);
    });

    test('stays paused when new images arrive, and resumeProcessing picks them up', async () => {
      manager.updateSettings({ batchSize: 1, delayBetweenBatches: 100 });
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      manager.pauseProcessing();
      await drain(1000);

      manager.addImageToQueue(makeImg('b'));
      await drain(1000);
      expect(processed.flat()).toEqual(['https://x.test/a.png']);
      expect(manager.getQueueStatus().queueLength).toBe(1);

      manager.resumeProcessing();
      await drain(1000);
      expect(processed.flat()).toEqual(['https://x.test/a.png', 'https://x.test/b.png']);
      expect(manager.getQueueStatus().queueLength).toBe(0);
    });

    test('a quick pause and resume carries on with one loop, not two', async () => {
      manager.updateSettings({ batchSize: 1, delayBetweenBatches: 100 });
      manager.setEnabled(true);
      for (const n of ['a', 'b', 'c', 'd']) manager.addImageToQueue(makeImg(n));
      manager.pauseProcessing();
      manager.resumeProcessing();

      // One loop handles a batch every 100 ms: a at 0, b at 100. A second loop
      // would also have taken c and d by now.
      await jest.advanceTimersByTimeAsync(150);
      expect(processed.flat()).toHaveLength(2);
      expect(manager.getQueueStatus().queueLength).toBe(2);
    });
  });

  describe('switching off and on mid-batch', () => {
    test('the old loop exits instead of running beside the new one', async () => {
      manager.updateSettings({ batchSize: 1, delayBetweenBatches: 100 });
      manager.setEnabled(true);
      manager.addImageToQueue(makeImg('a'));
      manager.setEnabled(false);
      manager.setEnabled(true);
      for (const n of ['c', 'd', 'e', 'f']) manager.addImageToQueue(makeImg(n));

      // a was already in flight. The new loop takes c at 0 and d at 100; the
      // old loop, had it survived, would have taken e at 100 as well.
      await jest.advanceTimersByTimeAsync(150);
      expect(processed.flat()).toEqual([
        'https://x.test/a.png',
        'https://x.test/c.png',
        'https://x.test/d.png',
      ]);
      expect(manager.getQueueStatus().queueLength).toBe(2);
      // The old loop must not clear the flag on its way out: the new loop is
      // still running, and a cleared flag would let the next image start a third.
      expect(manager.getQueueStatus().isProcessing).toBe(true);
    });
  });
});
