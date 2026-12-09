import { initializeAnalytics, getAnalytics } from '@core/analytics';
import {
  PopupAnalytics,
  PopupPerformanceMonitor,
  splitLanguagePair,
} from '@extension/popup/analytics';

const chromeStorage = (chrome as unknown as { storage: { local: { get: jest.Mock } } }).storage;

function translationDone(pair: [string, string], duration = 1000) {
  getAnalytics()!.trackTranslation({
    sourceLanguage: pair[0],
    targetLanguage: pair[1],
    provider: 'google',
    duration,
    textLength: 5,
    success: true,
  });
}

describe('PopupAnalytics', () => {
  let container: HTMLElement;
  const urlStatics = URL as unknown as Record<string, unknown>;

  beforeAll(() => {
    chromeStorage.local.get.mockResolvedValue({});
    initializeAnalytics({ persistData: false });
  });

  beforeEach(() => {
    getAnalytics()!.clear();
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    urlStatics.createObjectURL = jest.fn(() => 'blob:test');
    urlStatics.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  const stat = (label: string) =>
    Array.from(container.querySelectorAll('.stat-item'))
      .find((item) => item.querySelector('.stat-label')!.textContent === label)!
      .querySelector('.stat-value')!.textContent;

  it('shows today, total, average time and success rate', () => {
    translationDone(['ja', 'en'], 2000);
    translationDone(['ja', 'en'], 2000);
    getAnalytics()!.trackError(new Error('x'));

    new PopupAnalytics(container);

    expect(stat('Today')).toBe('2');
    expect(stat('Total Translations')).toBe('2');
    // error rate = 1 error / 2 translation events => 50% success
    expect(stat('Success Rate')).toBe('50%');
    expect(stat('Avg Time')).toMatch(/^\d+(\.\d)?s$/);
  });

  it('shows zeros on an empty profile and omits the "Most Used" block', () => {
    new PopupAnalytics(container);
    expect(stat('Total Translations')).toBe('0');
    expect(stat('Success Rate')).toBe('100%');
    expect(container.querySelector('.popular-languages')).toBeNull();
  });

  it('lists the three most used language pairs with readable names, busiest first', () => {
    for (let i = 0; i < 3; i++) translationDone(['ja', 'en']);
    for (let i = 0; i < 2; i++) translationDone(['ko', 'fr']);
    translationDone(['auto', 'es']);
    translationDone(['de', 'zh']);

    new PopupAnalytics(container);

    const items = Array.from(container.querySelectorAll('.language-pair-item')).map((el) => [
      el.querySelector('.language-pair')!.textContent,
      el.querySelector('.usage-count')!.textContent,
    ]);
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual(['Japanese → English', '3']);
    expect(items[1]).toEqual(['Korean → French', '2']);
    expect(items[2][1]).toBe('1');
  });

  it('falls back to the raw code for languages it has no name for', () => {
    translationDone(['pl', 'tr']);
    new PopupAnalytics(container);
    expect(container.querySelector('.language-pair')!.textContent).toBe('pl → tr');
  });

  test('renders language pairs whose codes contain a hyphen', () => {
    translationDone(['zh-cn', 'en']);
    new PopupAnalytics(container);
    expect(container.querySelector('.language-pair')!.textContent).toBe(
      'Chinese (Simplified) → English'
    );
  });

  test('renders a hyphenated target language too', () => {
    translationDone(['ja', 'zh-tw']);
    new PopupAnalytics(container);
    expect(container.querySelector('.language-pair')!.textContent).toBe(
      'Japanese → Chinese (Traditional)'
    );
  });

  test.each([
    ['zh-tw-zh-cn', ['zh-tw', 'zh-cn']],
    ['pt-br-en', ['pt-br', 'en']],
    ['en-pt-br', ['en', 'pt-br']],
    ['pl-tr', ['pl', 'tr']],
    ['auto-es', ['auto', 'es']],
    // Nothing known on either side: cut at the first hyphen, as before.
    ['xx-yy-zz', ['xx', 'yy-zz']],
  ])('splitLanguagePair(%s)', (pair, expected) => {
    expect(splitLanguagePair(pair)).toEqual(expected);
  });

  it('update() re-renders with fresh numbers', () => {
    const view = new PopupAnalytics(container);
    expect(stat('Total Translations')).toBe('0');
    translationDone(['ja', 'en']);
    view.update();
    expect(stat('Total Translations')).toBe('1');
  });

  it('renders nothing when analytics has not been initialised', () => {
    jest.isolateModules(() => {
      const fresh =
        require('@extension/popup/analytics') as typeof import('@extension/popup/analytics');
      const empty = document.createElement('div');
      new fresh.PopupAnalytics(empty);
      expect(empty.innerHTML).toBe('');
    });
  });

  describe('export', () => {
    it('downloads the analytics as dated JSON and confirms', () => {
      translationDone(['ja', 'en']);
      const click = jest
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      new PopupAnalytics(container);

      (container.querySelector('#export-analytics') as HTMLButtonElement).click();

      expect(urlStatics.createObjectURL).toHaveBeenCalledTimes(1);
      const blob = (urlStatics.createObjectURL as jest.Mock).mock.calls[0][0] as {
        type: string;
      };
      expect(blob.type).toBe('application/json');
      expect(click).toHaveBeenCalledTimes(1);
      expect(urlStatics.revokeObjectURL).toHaveBeenCalledWith('blob:test');
      expect(document.querySelector('a[download]')).toBeNull(); // temp link cleaned up
      expect(document.querySelector('.notification-success')!.textContent).toBe(
        'Analytics data exported successfully!'
      );
    });

    it('names the file with the current date', () => {
      jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement
      ) {
        expect(this.download).toBe(
          `paneltranslate-analytics-${new Date().toISOString().split('T')[0]}.json`
        );
        expect(this.href).toContain('blob:test');
      });
      new PopupAnalytics(container);
      (container.querySelector('#export-analytics') as HTMLButtonElement).click();
    });

    it('removes the toast after 3 seconds', () => {
      jest.useFakeTimers();
      jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      new PopupAnalytics(container);
      (container.querySelector('#export-analytics') as HTMLButtonElement).click();
      jest.advanceTimersByTime(2999);
      expect(document.querySelector('.notification')).not.toBeNull();
      jest.advanceTimersByTime(1);
      expect(document.querySelector('.notification')).toBeNull();
    });
  });

  describe('clear', () => {
    it('wipes the stats and re-renders only after confirmation', () => {
      translationDone(['ja', 'en']);
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValueOnce(false);
      new PopupAnalytics(container);

      (container.querySelector('#clear-analytics') as HTMLButtonElement).click();
      expect(confirmSpy).toHaveBeenCalled();
      expect(stat('Total Translations')).toBe('1');
      expect(document.querySelector('.notification')).toBeNull();

      confirmSpy.mockReturnValueOnce(true);
      (container.querySelector('#clear-analytics') as HTMLButtonElement).click();
      expect(stat('Total Translations')).toBe('0');
      expect(document.querySelector('.notification-success')!.textContent).toBe(
        'Analytics data cleared'
      );
    });
  });
});

describe('PopupPerformanceMonitor', () => {
  beforeAll(() => {
    chromeStorage.local.get.mockResolvedValue({});
    initializeAnalytics({ persistData: false });
  });

  beforeEach(() => {
    getAnalytics()!.clear();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('records memory usage every 30 seconds', () => {
    const spy = jest.spyOn(getAnalytics()!, 'recordMemoryUsage');
    new PopupPerformanceMonitor();
    jest.advanceTimersByTime(29_999);
    expect(spy).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60_000);
    expect(spy).toHaveBeenCalledTimes(3);
  });

  /** Run a click through the handler this monitor registered, ignoring monitors from other tests. */
  function clickHandlerOf(create: () => void): (event: unknown) => void {
    const add = jest.spyOn(document, 'addEventListener');
    create();
    const call = add.mock.calls.find((c) => c[0] === 'click')!;
    add.mockRestore();
    return call[1] as (event: unknown) => void;
  }

  it('tracks clicks on buttons, including clicks on their children, but not other elements', () => {
    const track = jest.spyOn(getAnalytics()!, 'trackEvent');
    const handler = clickHandlerOf(() => new PopupPerformanceMonitor());
    document.body.innerHTML =
      '<button id="b">  Translate  <span id="s">icon</span></button><p id="p">x</p>';

    handler({ target: document.getElementById('b') });
    expect(track).toHaveBeenCalledWith('popup_interaction', 'ui', 'button_click', {
      label: expect.stringContaining('Translate'),
    });

    track.mockClear();
    handler({ target: document.getElementById('s') });
    expect(track).toHaveBeenCalledTimes(1);
    expect(track.mock.calls[0][3]).toEqual({ label: 'icon' });

    track.mockClear();
    handler({ target: document.getElementById('p') });
    expect(track).not.toHaveBeenCalled();
  });

  /** The window 'load' listener a monitor registers, so other tests' monitors are not triggered. */
  function loadHandlerOf(create: () => void): () => void {
    const add = jest.spyOn(window, 'addEventListener');
    create();
    const call = add.mock.calls.find((c) => c[0] === 'load')!;
    add.mockRestore();
    return call[1] as () => void;
  }

  describe('load timing', () => {
    // Fake timers swap the global `performance` object in beforeEach, so always
    // go through the global rather than holding a reference from describe time.
    const perf = () => performance as unknown as Record<string, jest.Mock>;
    const stub = (name: string, fn: jest.Mock) =>
      Object.defineProperty(performance, name, { configurable: true, writable: true, value: fn });

    it('records popup load time once the window load event fires', () => {
      stub('mark', jest.fn());
      stub('measure', jest.fn());
      stub(
        'getEntriesByName',
        jest.fn(() => [{ duration: 123 }])
      );
      const record = jest.spyOn(getAnalytics()!, 'recordMetric');
      const onLoad = loadHandlerOf(() => new PopupPerformanceMonitor());

      expect(perf().mark).toHaveBeenCalledWith('popup-start');
      onLoad();

      expect(perf().mark).toHaveBeenCalledWith('popup-end');
      expect(perf().measure).toHaveBeenCalledWith('popup-load-time', 'popup-start', 'popup-end');
      expect(record).toHaveBeenCalledWith('popup_load_time', 123, 'ms');
    });

    it('records nothing when the measure is missing', () => {
      stub('mark', jest.fn());
      stub('measure', jest.fn());
      stub(
        'getEntriesByName',
        jest.fn(() => [])
      );
      const record = jest.spyOn(getAnalytics()!, 'recordMetric');
      const onLoad = loadHandlerOf(() => new PopupPerformanceMonitor());
      onLoad();
      expect(record).not.toHaveBeenCalledWith('popup_load_time', expect.anything(), 'ms');
    });
  });

  it('does not attach listeners or timers when analytics is not initialised', () => {
    jest.isolateModules(() => {
      const fresh =
        require('@extension/popup/analytics') as typeof import('@extension/popup/analytics');
      const addSpy = jest.spyOn(document, 'addEventListener');
      new fresh.PopupPerformanceMonitor();
      expect(addSpy).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  it('cleanup is safe to call', () => {
    expect(() => new PopupPerformanceMonitor().cleanup()).not.toThrow();
  });

  test('cleanup stops the periodic memory sampling', () => {
    const spy = jest.spyOn(getAnalytics()!, 'recordMemoryUsage');
    const monitor = new PopupPerformanceMonitor();
    monitor.cleanup();
    jest.advanceTimersByTime(90_000);
    expect(spy).not.toHaveBeenCalled();
  });

  test('cleanup removes the click and load listeners it added', () => {
    const addDoc = jest.spyOn(document, 'addEventListener');
    const addWin = jest.spyOn(window, 'addEventListener');
    const removeDoc = jest.spyOn(document, 'removeEventListener');
    const removeWin = jest.spyOn(window, 'removeEventListener');
    const monitor = new PopupPerformanceMonitor();
    const click = addDoc.mock.calls.find((c) => c[0] === 'click')![1];
    const load = addWin.mock.calls.find((c) => c[0] === 'load')![1];
    monitor.cleanup();
    expect(removeDoc).toHaveBeenCalledWith('click', click);
    expect(removeWin).toHaveBeenCalledWith('load', load);
  });
});
