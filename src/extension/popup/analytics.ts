import { trackEvent } from '@core/analytics';

/** Clicks on buttons go into the activity log, when the reader keeps one. */
export function logButtonClicks(): void {
  document.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target.closest('button')) {
      trackEvent('popup_interaction', 'ui', 'button_click', {
        label: target.textContent?.trim() || 'unknown',
      });
    }
  });
}
