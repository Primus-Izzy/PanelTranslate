import { TranslationSession, SessionSettings, SessionStats, Translation } from '@core/types';

export class SessionManager {
  private activeSessions: Map<number, TranslationSession> = new Map();
  private sessionCounter = 0;
  private translationsCompleted = 0;

  /** Count completed region translations, session or not (local-file mode has no tab). */
  recordTranslations(tabId: number, count: number): void {
    this.translationsCompleted += count;
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.translations.set(`batch_${Date.now()}`, new Array(count).fill(null) as never[]);
    }
  }

  createSession(
    tabId: number,
    url: string,
    settings?: Partial<SessionSettings>
  ): TranslationSession {
    const sessionId = `session_${++this.sessionCounter}_${Date.now()}`;

    const defaultSettings: SessionSettings = {
      autoTranslate: false,
      targetLanguage: 'en',
      provider: 'google',
      renderMode: 'overlay',
      preserveOriginal: false,
    };

    const session: TranslationSession = {
      sessionId,
      tabId,
      url,
      imageElements: new Map(),
      translations: new Map(),
      status: 'active',
      startTime: new Date(),
      settings: { ...defaultSettings, ...settings },
    };

    this.activeSessions.set(tabId, session);
    console.log(`Created session ${sessionId} for tab ${tabId}`);

    return session;
  }

  getSession(tabId: number): TranslationSession | undefined {
    return this.activeSessions.get(tabId);
  }

  getActiveSessionId(tabId: number): string {
    const session = this.activeSessions.get(tabId);
    return session ? session.sessionId : '';
  }

  updateSessionSettings(tabId: number, settings: Partial<SessionSettings>): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.settings = { ...session.settings, ...settings };
      console.log(`Updated settings for session ${session.sessionId}`);
    }
  }

  addImageToSession(tabId: number, imageId: string, imageElement: HTMLImageElement): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.imageElements.set(imageId, imageElement);
    }
  }

  addTranslationToSession(tabId: number, imageId: string, translations: Translation[]): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.translations.set(imageId, translations);
    }
  }

  pauseSession(tabId: number): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.status = 'paused';
      console.log(`Paused session ${session.sessionId}`);
    }
  }

  resumeSession(tabId: number): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.status = 'active';
      console.log(`Resumed session ${session.sessionId}`);
    }
  }

  endSession(tabId: number): void {
    const session = this.activeSessions.get(tabId);
    if (session) {
      session.status = 'completed';
      this.activeSessions.delete(tabId);
      console.log(`Ended session ${session.sessionId}`);
    }
  }

  getAllActiveSessions(): TranslationSession[] {
    return Array.from(this.activeSessions.values()).filter(
      (session) => session.status === 'active'
    );
  }

  getSessionCount(): number {
    return this.activeSessions.size;
  }

  getTranslationCount(): number {
    return this.translationsCompleted;
  }

  clearInactiveSessions(): void {
    const inactiveSessions: number[] = [];

    this.activeSessions.forEach((session, tabId) => {
      if (session.status !== 'active') {
        inactiveSessions.push(tabId);
      }
    });

    inactiveSessions.forEach((tabId) => {
      this.activeSessions.delete(tabId);
    });

    console.log(`Cleared ${inactiveSessions.length} inactive sessions`);
  }

  getSessionStats(tabId: number): SessionStats | null {
    const session = this.activeSessions.get(tabId);
    if (!session) return null;

    const now = new Date();
    const duration = now.getTime() - session.startTime.getTime();

    return {
      sessionId: session.sessionId,
      duration: Math.floor(duration / 1000), // seconds
      imagesProcessed: session.imageElements.size,
      translationsCompleted: session.translations.size,
      status: session.status,
      url: session.url,
    };
  }
}
