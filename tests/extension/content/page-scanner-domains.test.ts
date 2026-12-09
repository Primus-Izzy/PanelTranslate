/**
 * @jest-environment-options {"url": "https://www.reddit.com/r/pics/"}
 */
import { PageScanner } from '@extension/content/page-scanner';

describe('PageScanner page type by domain', () => {
  it('classifies well-known social domains as social and exposes the hostname', () => {
    document.title = 'pics';
    const info = new PageScanner().getPageInfo();
    expect(info.pageType).toBe('social');
    expect(info.domain).toBe('www.reddit.com');
    expect(info.url).toBe('https://www.reddit.com/r/pics/');
  });
});
