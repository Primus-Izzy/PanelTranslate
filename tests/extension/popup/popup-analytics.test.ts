import { trackEvent } from '@core/analytics';
import { logButtonClicks } from '@extension/popup/analytics';

jest.mock('@core/analytics', () => ({ trackEvent: jest.fn() }));

describe('logButtonClicks', () => {
  const click = (id: string) =>
    document.getElementById(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

  beforeAll(() => {
    logButtonClicks();
  });

  beforeEach(() => {
    jest.mocked(trackEvent).mockClear();
    document.body.innerHTML = `
      <button id="button">  Translate Page  </button>
      <button><span id="label">Settings</span> <svg id="icon"></svg></button>
      <p id="text">Not a button</p>`;
  });

  it('logs a click on a button with the text of the button', () => {
    click('button');
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('popup_interaction', 'ui', 'button_click', {
      label: 'Translate Page',
    });
  });

  it('logs a click on something inside a button', () => {
    click('label');
    click('icon');
    expect(jest.mocked(trackEvent).mock.calls.map((call) => call[3])).toEqual([
      { label: 'Settings' },
      { label: 'unknown' }, // an icon has no text
    ]);
  });

  it('leaves other clicks alone', () => {
    click('text');
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
