import { initializeAnalytics, getAnalytics } from '@core/analytics';
import { PopupPerformanceMonitor } from '@extension/popup/analytics';

describe('PopupPerformanceMonitor', () => {
  beforeAll(() => {
    initializeAnalytics({ persistData: false });
  });

  beforeEach(() => {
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
