import { UIController } from '@extension/content/ui-controller';

function makeImg(rect = { top: 100, left: 50, width: 200, height: 80 }): HTMLImageElement {
  const img = document.createElement('img');
  img.getBoundingClientRect = () =>
    ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }) as DOMRect;
  document.body.appendChild(img);
  return img;
}

const q = (selector: string) => document.querySelector(selector) as HTMLElement | null;
const container = () => q('.paneltranslate-notifications') as HTMLElement;

describe('UIController', () => {
  let ui: UIController;

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    ui = new UIController();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('construction and destroy', () => {
    it('creates a fixed notification container and injects the stylesheet once', () => {
      expect(container()).not.toBeNull();
      expect(container().style.position).toBe('fixed');
      expect(document.querySelectorAll('#paneltranslate-ui-styles')).toHaveLength(1);

      new UIController();
      expect(document.querySelectorAll('#paneltranslate-ui-styles')).toHaveLength(1);
    });

    it('destroy removes containers, indicators and styles', () => {
      ui.showTranslationIndicator(makeImg());
      ui.showProgress('Working', 10);
      ui.destroy();

      expect(q('.paneltranslate-notifications')).toBeNull();
      expect(q('.paneltranslate-indicator')).toBeNull();
      expect(q('.paneltranslate-progress-container')).toBeNull();
      expect(q('#paneltranslate-ui-styles')).toBeNull();
    });
  });

  describe('translation indicator', () => {
    it('places a spinner indicator at the image centre, adjusted for scroll', () => {
      Object.defineProperty(window, 'pageYOffset', { value: 30, configurable: true });
      Object.defineProperty(window, 'pageXOffset', { value: 5, configurable: true });
      try {
        ui.showTranslationIndicator(makeImg({ top: 100, left: 50, width: 200, height: 80 }));
      } finally {
        Object.defineProperty(window, 'pageYOffset', { value: 0, configurable: true });
        Object.defineProperty(window, 'pageXOffset', { value: 0, configurable: true });
      }

      const indicator = q('.paneltranslate-indicator')!;
      expect(indicator.textContent).toContain('Translating...');
      expect(indicator.querySelector('.paneltranslate-spinner')).not.toBeNull();
      // top = 100 + 30 + 80/2, left = 50 + 5 + 200/2
      expect(indicator.style.top).toBe('170px');
      expect(indicator.style.left).toBe('155px');
    });

    it('replaces an existing indicator for the same image', () => {
      const img = makeImg();
      ui.showTranslationIndicator(img);
      ui.showTranslationIndicator(img);
      expect(document.querySelectorAll('.paneltranslate-indicator')).toHaveLength(1);
    });

    it('hideTranslationIndicator removes it, and is harmless for unknown images', () => {
      const img = makeImg();
      ui.showTranslationIndicator(img);
      ui.hideTranslationIndicator(img);
      expect(q('.paneltranslate-indicator')).toBeNull();
      expect(() => ui.hideTranslationIndicator(makeImg())).not.toThrow();
    });

    it('repositions on scroll when the image moves', () => {
      const rect = { top: 100, left: 50, width: 200, height: 80 };
      const img = makeImg(rect);
      ui.showTranslationIndicator(img);
      rect.top = 400;
      window.dispatchEvent(new Event('scroll'));
      expect(q('.paneltranslate-indicator')!.style.top).toBe('440px');
    });

    test('hiding the indicator detaches its scroll and resize listeners', () => {
      const add = jest.spyOn(window, 'addEventListener');
      const remove = jest.spyOn(window, 'removeEventListener');
      const img = makeImg();
      ui.showTranslationIndicator(img);
      const scrollHandler = add.mock.calls.find((c) => c[0] === 'scroll')![1];
      ui.hideTranslationIndicator(img);
      expect(remove).toHaveBeenCalledWith('scroll', scrollHandler);
    });

    test('destroy() detaches the listeners of indicators still showing', () => {
      const add = jest.spyOn(window, 'addEventListener');
      const remove = jest.spyOn(window, 'removeEventListener');
      ui.showTranslationIndicator(makeImg());
      const resizeHandler = add.mock.calls.find((c) => c[0] === 'resize')![1];
      ui.destroy();
      expect(remove).toHaveBeenCalledWith('resize', resizeHandler);
    });
  });

  describe('on an image that is not all on screen', () => {
    const [spinner, badge] = ['.paneltranslate-indicator', '.paneltranslate-complete'];

    it('keeps to the visible part of a strip taller than the window', () => {
      const strip = makeImg({ top: -1000, left: 0, width: 200, height: 5000 });
      ui.showTranslationIndicator(strip);
      expect(q(spinner)!.style.top).toBe(`${window.innerHeight / 2}px`);
      ui.showTranslationComplete(strip, 2);
      expect(q(badge)!.style.top).toBe(`${window.innerHeight - 12}px`);
    });

    it.each([
      ['above', -500],
      ['below', 5000],
    ])('stays with an image %s the window', (_where, top) => {
      const img = makeImg({ top, left: 0, width: 200, height: 100 });
      ui.showTranslationIndicator(img);
      expect(q(spinner)!.style.top).toBe(`${top + 50}px`);
      ui.showTranslationComplete(img, 2);
      expect(q(badge)!.style.top).toBe(`${top + 88}px`);
    });
  });

  describe('translation complete', () => {
    it('swaps the spinner for a pluralised success badge that auto-hides after 3s', () => {
      jest.useFakeTimers();
      const img = makeImg();
      ui.showTranslationIndicator(img);

      ui.showTranslationComplete(img, 3);

      expect(q('.paneltranslate-indicator')).toBeNull();
      const done = q('.paneltranslate-complete')!;
      expect(done.textContent).toContain('3 texts translated');
      expect(done.querySelector('.paneltranslate-check')!.textContent).toBe('✓');
      expect(done.querySelector('button')).toBeNull();

      jest.advanceTimersByTime(2999);
      expect(q('.paneltranslate-complete')).not.toBeNull();
      jest.advanceTimersByTime(1);
      expect(q('.paneltranslate-complete')).toBeNull();
    });

    it('sits along the bottom edge of the image, clear of the translation', () => {
      ui.showTranslationComplete(makeImg({ top: 100, left: 50, width: 200, height: 400 }), 2);
      const badge = q('.paneltranslate-complete')!;
      expect(badge.style.top).toBe('488px'); // 100 + 400 - 12
      expect(badge.style.left).toBe('150px');
      expect(badge.style.transform).toBe('translate(-50%, -100%)');
    });

    it('uses the singular for exactly one text', () => {
      ui.showTranslationComplete(makeImg(), 1);
      expect(q('.paneltranslate-complete')!.textContent).toContain('1 text translated');
      expect(q('.paneltranslate-complete')!.textContent).not.toContain('texts');
    });

    it('offers a Save button that calls back once, disables itself and then dismisses the badge', () => {
      jest.useFakeTimers();
      const onSave = jest.fn();
      const stopped = jest.fn();
      ui.showTranslationComplete(makeImg(), 2, onSave);

      const badge = q('.paneltranslate-complete')!;
      expect(badge.classList.contains('pt-has-save')).toBe(true);
      const button = badge.querySelector('button') as HTMLButtonElement;
      expect(button.textContent).toBe('Save');

      badge.addEventListener('click', stopped);
      button.click();

      expect(onSave).toHaveBeenCalledTimes(1);
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe('Saving…');
      // click must not bubble to the page
      expect(stopped).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1200);
      expect(q('.paneltranslate-complete')).toBeNull();
    });

    it('keeps the badge for 6s when a Save button is present', () => {
      jest.useFakeTimers();
      ui.showTranslationComplete(makeImg(), 2, jest.fn());
      jest.advanceTimersByTime(5999);
      expect(q('.paneltranslate-complete')).not.toBeNull();
      jest.advanceTimersByTime(1);
      expect(q('.paneltranslate-complete')).toBeNull();
    });
  });

  describe('showError', () => {
    it('renders the message as inert text, never as HTML', () => {
      ui.showError('<img src=x onerror=alert(1)> bad');

      const message = q('.paneltranslate-error-message')!;
      expect(message.textContent).toBe('<img src=x onerror=alert(1)> bad');
      expect(message.querySelector('img')).toBeNull();
      expect(q('.paneltranslate-error-title')!.textContent).toBe('Translation Failed');
    });

    it('shows the error code only when one is given', () => {
      ui.showError('plain');
      expect(q('.paneltranslate-error-code')).toBeNull();
      ui.showError('with code', 'E_QUOTA');
      expect(q('.paneltranslate-error-code')!.textContent).toBe('Error: E_QUOTA');
    });

    it('closes via the × button', () => {
      ui.showError('x');
      (q('.paneltranslate-error-close') as HTMLButtonElement).click();
      expect(q('.paneltranslate-error')).toBeNull();
    });

    it('runs the action callback and dismisses when the action button is clicked', () => {
      const onClick = jest.fn();
      ui.showError('x', undefined, { label: 'Open settings', onClick });

      const btn = q('.paneltranslate-action-btn') as HTMLButtonElement;
      expect(btn.textContent).toBe('Open settings');
      btn.click();

      expect(onClick).toHaveBeenCalledTimes(1);
      expect(q('.paneltranslate-error')).toBeNull();
    });

    it('does not auto-hide; errors stay until closed', () => {
      jest.useFakeTimers();
      ui.showError('x');
      jest.advanceTimersByTime(60_000);
      expect(q('.paneltranslate-error')).not.toBeNull();
    });
  });

  describe('showMessage', () => {
    it.each([
      ['info', 'ℹ'],
      ['success', '✓'],
      ['warning', '⚠'],
    ] as const)('renders a %s message with its icon', (type, icon) => {
      ui.showMessage('Hello', type);
      const el = q(`.paneltranslate-message-${type}`)!;
      expect(el.querySelector('.paneltranslate-message-icon')!.textContent).toBe(icon);
      expect(el.querySelector('.paneltranslate-message-text')!.textContent).toBe('Hello');
    });

    it('defaults to info', () => {
      ui.showMessage('Hi');
      expect(q('.paneltranslate-message-info')).not.toBeNull();
    });

    it('auto-hides info and success after 5s but keeps warnings', () => {
      jest.useFakeTimers();
      ui.showMessage('i', 'info');
      ui.showMessage('s', 'success');
      ui.showMessage('w', 'warning');
      jest.advanceTimersByTime(5000);
      expect(q('.paneltranslate-message-info')).toBeNull();
      expect(q('.paneltranslate-message-success')).toBeNull();
      expect(q('.paneltranslate-message-warning')).not.toBeNull();
    });

    it('enables pointer events on the toast inside the click-through container', () => {
      ui.showMessage('x');
      expect((q('.paneltranslate-message') as HTMLElement).style.pointerEvents).toBe('auto');
      expect(container().style.pointerEvents).toBe('none');
    });

    test('renders message text as inert text, not HTML', () => {
      ui.showMessage('<b id="injected">bold</b>');
      expect(document.querySelector('#injected')).toBeNull();
    });

    test('renders progress text as inert text, not HTML', () => {
      ui.showProgress('<b id="injected">bold</b>', 10);
      expect(document.querySelector('#injected')).toBeNull();
      expect(q('.paneltranslate-progress-message')!.textContent).toBe('<b id="injected">bold</b>');
    });

    test('renders the hostname in the auto-translate prompt as inert text', () => {
      ui.showAutoTranslateNotification('<b id="injected">x</b>', jest.fn());
      expect(document.querySelector('#injected')).toBeNull();
      expect(q('.paneltranslate-auto-message')!.textContent).toContain('<b id="injected">x</b>');
    });
  });

  describe('progress', () => {
    it('shows a centred panel with message, bar width and rounded percentage', () => {
      ui.showProgress('Scanning page', 42.6);

      const panel = q('.paneltranslate-progress-container')!;
      expect(panel.style.display).toBe('block');
      expect(panel.querySelector('.paneltranslate-progress-message')!.textContent).toBe(
        'Scanning page'
      );
      expect(
        (panel.querySelector('.paneltranslate-progress-fill') as HTMLElement).style.width
      ).toBe('42.6%');
      expect(panel.querySelector('.paneltranslate-progress-text')!.textContent).toBe('43%');
    });

    it('reuses a single container across calls', () => {
      ui.showProgress('a', 1);
      ui.showProgress('b', 2);
      expect(document.querySelectorAll('.paneltranslate-progress-container')).toHaveLength(1);
      expect(q('.paneltranslate-progress-message')!.textContent).toBe('b');
    });

    it('updateProgress changes bar, percentage and optionally the message', () => {
      ui.showProgress('Start', 0);
      ui.updateProgress(75.2);
      expect((q('.paneltranslate-progress-fill') as HTMLElement).style.width).toBe('75.2%');
      expect(q('.paneltranslate-progress-text')!.textContent).toBe('75%');
      expect(q('.paneltranslate-progress-message')!.textContent).toBe('Start');

      ui.updateProgress(90, 'Almost');
      expect(q('.paneltranslate-progress-message')!.textContent).toBe('Almost');
    });

    it('updateProgress before any progress is shown does nothing', () => {
      expect(() => ui.updateProgress(50, 'x')).not.toThrow();
      expect(q('.paneltranslate-progress-container')).toBeNull();
    });

    it('hideProgress hides the panel; hiding with none shown is harmless', () => {
      expect(() => ui.hideProgress()).not.toThrow();
      ui.showProgress('x', 10);
      ui.hideProgress();
      expect(q('.paneltranslate-progress-container')!.style.display).toBe('none');
    });
  });

  describe('auto-translate prompt', () => {
    it('names the host and runs the enable callback, then removes itself', () => {
      const onEnable = jest.fn();
      ui.showAutoTranslateNotification('manga.example.org', onEnable);

      const note = q('.paneltranslate-auto-notification')!;
      expect(note.querySelector('.paneltranslate-auto-message')!.textContent).toContain(
        'manga.example.org'
      );
      (note.querySelector('.paneltranslate-auto-enable') as HTMLElement).click();

      expect(onEnable).toHaveBeenCalledTimes(1);
      expect(q('.paneltranslate-auto-notification')).toBeNull();
    });

    it('"Not now" dismisses without enabling', () => {
      const onEnable = jest.fn();
      ui.showAutoTranslateNotification('x.test', onEnable);
      (q('.paneltranslate-auto-dismiss') as HTMLElement).click();
      expect(onEnable).not.toHaveBeenCalled();
      expect(q('.paneltranslate-auto-notification')).toBeNull();
    });

    it('does not auto-hide', () => {
      jest.useFakeTimers();
      ui.showAutoTranslateNotification('x.test', jest.fn());
      jest.advanceTimersByTime(60_000);
      expect(q('.paneltranslate-auto-notification')).not.toBeNull();
    });
  });

  describe('language selector', () => {
    it('lists the supported languages and passes the chosen code to the callback', () => {
      const onSelect = jest.fn();
      ui.showLanguageSelector(onSelect);

      const select = q('.paneltranslate-language-select') as HTMLSelectElement;
      const options = Array.from(select.options).map((o) => [o.value, o.textContent]);
      expect(options).toEqual([
        ['en', 'English'],
        ['es', 'Spanish'],
        ['fr', 'French'],
        ['de', 'German'],
        ['ja', 'Japanese'],
        ['ko', 'Korean'],
        ['zh', 'Chinese'],
        ['ru', 'Russian'],
      ]);

      select.value = 'ja';
      (q('.paneltranslate-selector-ok') as HTMLElement).click();

      expect(onSelect).toHaveBeenCalledWith('ja');
      expect(q('.paneltranslate-language-selector')).toBeNull();
    });

    it('Cancel removes the selector without a callback', () => {
      const onSelect = jest.fn();
      ui.showLanguageSelector(onSelect);
      (q('.paneltranslate-selector-cancel') as HTMLElement).click();
      expect(onSelect).not.toHaveBeenCalled();
      expect(q('.paneltranslate-language-selector')).toBeNull();
    });
  });

  it('shows nothing and does not throw if the notification container was removed', () => {
    ui.destroy();
    expect(() => ui.showMessage('x')).not.toThrow();
    expect(() => ui.showError('x')).not.toThrow();
    expect(q('.paneltranslate-message')).toBeNull();
  });
});
