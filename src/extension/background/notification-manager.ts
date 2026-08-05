export interface NotificationOptions {
  title: string;
  message: string;
  iconUrl?: string;
  type?: chrome.notifications.TemplateType;
  priority?: number;
  eventTime?: number;
  buttons?: chrome.notifications.ButtonOptions[];
  imageUrl?: string;
  items?: chrome.notifications.ItemOptions[];
  progress?: number;
  isClickable?: boolean;
  requireInteraction?: boolean;
}

export class NotificationManager {
  private notifications: Map<string, NotificationOptions> = new Map();
  private notificationQueue: NotificationOptions[] = [];
  private isProcessingQueue = false;
  private settings = {
    enabled: true,
    showSuccess: true,
    showErrors: true,
    showProgress: true,
    maxConcurrent: 3,
    autoCloseDelay: 5000
  };

  constructor() {
    this.setupNotificationHandlers();
  }

  private setupNotificationHandlers(): void {
    // Handle notification clicks
    chrome.notifications.onClicked.addListener((notificationId) => {
      this.handleNotificationClick(notificationId);
    });

    // Handle notification button clicks
    chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
      this.handleButtonClick(notificationId, buttonIndex);
    });

    // Handle notification close
    chrome.notifications.onClosed.addListener((notificationId, byUser) => {
      this.handleNotificationClose(notificationId, byUser);
    });
  }

  async showSuccess(title: string, message: string, options?: Partial<NotificationOptions>): Promise<string> {
    if (!this.settings.enabled || !this.settings.showSuccess) {
      return '';
    }

    const notificationOptions: NotificationOptions = {
      title,
      message,
      iconUrl: '/icons/icon-48.png',
      type: 'basic',
      priority: 1,
      ...options
    };

    return this.createNotification('success', notificationOptions);
  }

  async showError(title: string, message: string, options?: Partial<NotificationOptions>): Promise<string> {
    if (!this.settings.enabled || !this.settings.showErrors) {
      return '';
    }

    const notificationOptions: NotificationOptions = {
      title,
      message,
      iconUrl: '/icons/icon-48.png',
      type: 'basic',
      priority: 2,
      requireInteraction: true,
      ...options
    };

    return this.createNotification('error', notificationOptions);
  }

  async showProgress(title: string, message: string, progress: number, options?: Partial<NotificationOptions>): Promise<string> {
    if (!this.settings.enabled || !this.settings.showProgress) {
      return '';
    }

    const notificationOptions: NotificationOptions = {
      title,
      message,
      iconUrl: '/icons/icon-48.png',
      type: 'progress',
      progress: Math.max(0, Math.min(100, progress)),
      priority: 1,
      ...options
    };

    return this.createNotification('progress', notificationOptions);
  }

  async showList(title: string, message: string, items: chrome.notifications.ItemOptions[], options?: Partial<NotificationOptions>): Promise<string> {
    if (!this.settings.enabled) {
      return '';
    }

    const notificationOptions: NotificationOptions = {
      title,
      message,
      iconUrl: '/icons/icon-48.png',
      type: 'list',
      items,
      priority: 1,
      ...options
    };

    return this.createNotification('list', notificationOptions);
  }

  async showTranslationComplete(imageCount: number, translationCount: number): Promise<string> {
    const title = 'Translation Complete';
    const message = `Translated ${translationCount} text regions in ${imageCount} image${imageCount > 1 ? 's' : ''}`;
    
    return this.showSuccess(title, message, {
      buttons: [
        { title: 'View Results' },
        { title: 'Dismiss' }
      ],
      isClickable: true
    });
  }

  async showTranslationProgress(current: number, total: number, currentImage?: string): Promise<string> {
    const title = 'Translating Images...';
    const message = currentImage 
      ? `Processing: ${currentImage}`
      : `Translating image ${current} of ${total}`;
    
    const progress = Math.round((current / total) * 100);
    
    return this.showProgress(title, message, progress, {
      buttons: [{ title: 'Cancel' }]
    });
  }

  async showRateLimitWarning(remainingRequests: number, resetTime?: Date): Promise<string> {
    const title = 'Rate Limit Warning';
    let message = `You have ${remainingRequests} translation requests remaining.`;
    
    if (resetTime) {
      const resetTimeStr = resetTime.toLocaleTimeString();
      message += ` Limit resets at ${resetTimeStr}.`;
    }

    return this.showError(title, message, {
      buttons: [
        { title: 'Upgrade to Pro' },
        { title: 'View Usage' },
        { title: 'Dismiss' }
      ]
    });
  }

  async showWelcomeNotification(): Promise<string> {
    const title = 'Welcome to PanelTranslate!';
    const message = 'Right-click on any image to translate text automatically. Visit settings to configure your preferences.';
    
    return this.showSuccess(title, message, {
      buttons: [
        { title: 'Open Settings' },
        { title: 'Get Started' }
      ],
      requireInteraction: true
    });
  }

  async updateProgress(notificationId: string, progress: number, message?: string): Promise<void> {
    try {
      const updateOptions: chrome.notifications.NotificationOptions = {
        type: 'progress',
        progress: Math.max(0, Math.min(100, progress))
      };

      if (message) {
        updateOptions.message = message;
      }

      await chrome.notifications.update(notificationId, updateOptions);
    } catch (error) {
      console.error('Failed to update notification progress:', error);
    }
  }

  async clearNotification(notificationId: string): Promise<void> {
    try {
      await chrome.notifications.clear(notificationId);
      this.notifications.delete(notificationId);
    } catch (error) {
      console.error('Failed to clear notification:', error);
    }
  }

  async clearAllNotifications(): Promise<void> {
    try {
      const notificationIds = Array.from(this.notifications.keys());
      
      for (const id of notificationIds) {
        await chrome.notifications.clear(id);
      }
      
      this.notifications.clear();
      console.log('Cleared all notifications');
    } catch (error) {
      console.error('Failed to clear all notifications:', error);
    }
  }

  updateSettings(settings: Partial<typeof this.settings>): void {
    this.settings = { ...this.settings, ...settings };
  }

  private async createNotification(type: string, options: NotificationOptions): Promise<string> {
    if (this.notifications.size >= this.settings.maxConcurrent) {
      this.notificationQueue.push(options);
      this.processQueue();
      return '';
    }

    try {
      const notificationId = `paneltranslate_${type}_${Date.now()}`;
      
      const chromeOptions: any = {
        type: options.type || 'basic',
        iconUrl: options.iconUrl || '/icons/icon-48.png',
        title: options.title,
        message: options.message
      };

      // Add optional properties only if they exist
      if (options.priority !== undefined) chromeOptions.priority = options.priority;
      if (options.eventTime !== undefined) chromeOptions.eventTime = options.eventTime;
      if (options.buttons) chromeOptions.buttons = options.buttons;
      if (options.imageUrl) chromeOptions.imageUrl = options.imageUrl;
      if (options.items) chromeOptions.items = options.items;
      if (options.progress !== undefined) chromeOptions.progress = options.progress;
      if (options.isClickable !== undefined) chromeOptions.isClickable = options.isClickable;
      if (options.requireInteraction !== undefined) chromeOptions.requireInteraction = options.requireInteraction;

      await chrome.notifications.create(notificationId, chromeOptions);
      
      this.notifications.set(notificationId, options);

      // Auto-close notification if not requiring interaction
      if (!options.requireInteraction) {
        setTimeout(() => {
          this.clearNotification(notificationId);
        }, this.settings.autoCloseDelay);
      }

      return notificationId;
    } catch (error) {
      console.error('Failed to create notification:', error);
      return '';
    }
  }

  private async processQueue(): Promise<void> {
    if (this.isProcessingQueue || this.notificationQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;

    while (this.notificationQueue.length > 0 && this.notifications.size < this.settings.maxConcurrent) {
      const options = this.notificationQueue.shift()!;
      await this.createNotification('queued', options);
      
      // Small delay to prevent overwhelming the user
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    this.isProcessingQueue = false;
  }

  private handleNotificationClick(notificationId: string): void {
    const notification = this.notifications.get(notificationId);
    if (!notification) return;

    // Handle different notification types
    if (notificationId.includes('success')) {
      // Success notifications might show results
      this.handleSuccessClick(notificationId);
    } else if (notificationId.includes('error')) {
      // Error notifications might open troubleshooting
      this.handleErrorClick(notificationId);
    } else if (notificationId.includes('progress')) {
      // Progress notifications might show details
      this.handleProgressClick(notificationId);
    }

    // Clear the notification
    this.clearNotification(notificationId);
  }

  private handleButtonClick(notificationId: string, buttonIndex: number): void {
    const notification = this.notifications.get(notificationId);
    if (!notification || !notification.buttons) return;

    const button = notification.buttons[buttonIndex];
    
    switch (button.title) {
      case 'View Results':
        this.openResultsPage();
        break;
      case 'Open Settings':
        chrome.runtime.openOptionsPage();
        break;
      case 'Get Started':
        this.openGettingStartedPage();
        break;
      case 'Upgrade to Pro':
        this.openUpgradePage();
        break;
      case 'View Usage':
        this.openUsagePage();
        break;
      case 'Cancel':
        this.handleCancelAction(notificationId);
        break;
      case 'Dismiss':
        // Just close the notification
        break;
    }

    this.clearNotification(notificationId);
  }

  private handleNotificationClose(notificationId: string, byUser: boolean): void {
    this.notifications.delete(notificationId);
    
    // Process queue if there are waiting notifications
    if (this.notificationQueue.length > 0) {
      this.processQueue();
    }
  }

  private handleSuccessClick(notificationId: string): void {
    // Could open a results page or switch to the translated tab
    console.log('Success notification clicked:', notificationId);
  }

  private handleErrorClick(notificationId: string): void {
    // Could open troubleshooting page or settings
    console.log('Error notification clicked:', notificationId);
  }

  private handleProgressClick(notificationId: string): void {
    // Could show detailed progress or allow cancellation
    console.log('Progress notification clicked:', notificationId);
  }

  private openResultsPage(): void {
    // Open a page showing translation results
    chrome.tabs.create({ url: chrome.runtime.getURL('pages/results.html') });
  }

  private openGettingStartedPage(): void {
    // Open getting started guide
    chrome.tabs.create({ url: 'https://paneltranslate.com/getting-started' });
  }

  private openUpgradePage(): void {
    // Open upgrade/pricing page
    chrome.tabs.create({ url: 'https://paneltranslate.com/pricing' });
  }

  private openUsagePage(): void {
    // Open usage statistics page
    chrome.runtime.openOptionsPage();
  }

  private handleCancelAction(notificationId: string): void {
    // Send cancellation message to background script
    chrome.runtime.sendMessage({
      type: 'CANCEL_PROCESSING',
      payload: { notificationId }
    });
  }

  getActiveNotifications(): NotificationOptions[] {
    return Array.from(this.notifications.values());
  }

  getQueueSize(): number {
    return this.notificationQueue.length;
  }
}