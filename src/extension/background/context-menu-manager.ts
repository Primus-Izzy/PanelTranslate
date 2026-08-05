export interface ContextMenuItem {
  id: string;
  title: string;
  contexts: chrome.contextMenus.ContextType[];
  onclick: (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void;
  parentId?: string;
  enabled?: boolean;
  visible?: boolean;
}

export class ContextMenuManager {
  private menuItems: Map<string, ContextMenuItem> = new Map();
  private initialized = false;

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      // Clear existing menu items
      await this.clearAll();
      
      // Create default menu items
      await this.createDefaultMenus();
      
      // Set up click handler
      chrome.contextMenus.onClicked.addListener(this.handleMenuClick.bind(this));
      
      this.initialized = true;
      console.log('Context menu manager initialized');
    } catch (error) {
      console.error('Failed to initialize context menu manager:', error);
    }
  }

  async addMenuItem(item: ContextMenuItem): Promise<void> {
    try {
      await chrome.contextMenus.create({
        id: item.id,
        title: item.title,
        contexts: item.contexts,
        parentId: item.parentId,
        enabled: item.enabled !== false,
        visible: item.visible !== false
      });

      this.menuItems.set(item.id, item);
      console.log(`Added context menu item: ${item.id}`);
    } catch (error) {
      console.error(`Failed to add context menu item ${item.id}:`, error);
    }
  }

  async removeMenuItem(id: string): Promise<void> {
    try {
      await chrome.contextMenus.remove(id);
      this.menuItems.delete(id);
      console.log(`Removed context menu item: ${id}`);
    } catch (error) {
      console.error(`Failed to remove context menu item ${id}:`, error);
    }
  }

  async updateMenuItem(id: string, updates: Partial<ContextMenuItem>): Promise<void> {
    const item = this.menuItems.get(id);
    if (!item) {
      console.warn(`Context menu item ${id} not found`);
    }

    try {
      const updateProps: chrome.contextMenus.UpdateProperties = {};

      if ('title' in updates && updates.title !== undefined) {
        updateProps.title = updates.title;
      }

      if ('enabled' in updates && updates.enabled !== undefined) {
        updateProps.enabled = updates.enabled;
      }

      if ('visible' in updates && updates.visible !== undefined) {
        updateProps.visible = updates.visible;
      }

      if (Object.keys(updateProps).length === 0) {
        return;
      }

      await chrome.contextMenus.update(id, updateProps);

      if (item) {
        // Update local storage
        this.menuItems.set(id, { ...item, ...updates });
      }

      console.log(`Updated context menu item: ${id}`);
    } catch (error) {
      console.error(`Failed to update context menu item ${id}:`, error);
    }
  }

  async clearAll(): Promise<void> {
    try {
      await chrome.contextMenus.removeAll();
      this.menuItems.clear();
      console.log('Cleared all context menu items');
    } catch (error) {
      console.error('Failed to clear context menu items:', error);
    }
  }

  private async createDefaultMenus(): Promise<void> {
    // Main translation menu
    await this.addMenuItem({
      id: 'paneltranslate-main',
      title: 'PanelTranslate',
      contexts: ['image', 'page'],
      onclick: () => {} // Parent menu, no action
    });

    // Translate image submenu
    await this.addMenuItem({
      id: 'translate-image',
      title: 'Translate this image',
      contexts: ['image'],
      parentId: 'paneltranslate-main',
      onclick: this.handleTranslateImage.bind(this)
    });

    // Translate all images on page
    await this.addMenuItem({
      id: 'translate-all-images',
      title: 'Translate all images on page',
      contexts: ['page'],
      parentId: 'paneltranslate-main',
      onclick: this.handleTranslateAllImages.bind(this)
    });

    // Separator
    await this.addMenuItem({
      id: 'separator-1',
      title: '───────────',
      contexts: ['image', 'page'],
      parentId: 'paneltranslate-main',
      onclick: () => {},
      enabled: false
    });

    // Auto-translate toggle for site
    await this.addMenuItem({
      id: 'toggle-auto-translate',
      title: 'Enable auto-translate for this site',
      contexts: ['page'],
      parentId: 'paneltranslate-main',
      onclick: this.handleToggleAutoTranslate.bind(this)
    });

    // Settings
    await this.addMenuItem({
      id: 'open-settings',
      title: 'Settings',
      contexts: ['page'],
      parentId: 'paneltranslate-main',
      onclick: this.handleOpenSettings.bind(this)
    });

    // Language submenu
    await this.createLanguageSubmenu();
  }

  private async createLanguageSubmenu(): Promise<void> {
    // Language submenu parent
    await this.addMenuItem({
      id: 'language-menu',
      title: 'Translate to...',
      contexts: ['image'],
      parentId: 'paneltranslate-main',
      onclick: () => {} // Parent menu
    });

    // Common languages
    const commonLanguages = [
      { code: 'en', name: 'English' },
      { code: 'es', name: 'Spanish' },
      { code: 'fr', name: 'French' },
      { code: 'de', name: 'German' },
      { code: 'ja', name: 'Japanese' },
      { code: 'ko', name: 'Korean' },
      { code: 'zh', name: 'Chinese' },
      { code: 'ru', name: 'Russian' },
      { code: 'pt', name: 'Portuguese' },
      { code: 'it', name: 'Italian' }
    ];

    for (const lang of commonLanguages) {
      await this.addMenuItem({
        id: `translate-to-${lang.code}`,
        title: lang.name,
        contexts: ['image'],
        parentId: 'language-menu',
        onclick: (info, tab) => this.handleTranslateToLanguage(info, tab, lang.code)
      });
    }
  }

  private handleMenuClick(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): void {
    const item = this.menuItems.get(info.menuItemId as string);
    if (item && item.onclick) {
      try {
        item.onclick(info, tab);
      } catch (error) {
        console.error(`Context menu click handler failed for ${info.menuItemId}:`, error);
      }
    }
  }

  private async handleTranslateImage(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
    if (!tab?.id || !info.srcUrl) return;

    try {
      // Send message to content script to translate the specific image
      await chrome.tabs.sendMessage(tab.id, {
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: {
          srcUrl: info.srcUrl,
          pageUrl: info.pageUrl
        }
      });
    } catch (error) {
      console.error('Failed to send translate image message:', error);
    }
  }

  private async handleTranslateAllImages(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
    if (!tab?.id) return;

    try {
      // Send message to content script to translate all images
      await chrome.tabs.sendMessage(tab.id, {
        type: 'TRANSLATE_ALL_IMAGES',
        payload: {}
      });
    } catch (error) {
      console.error('Failed to send translate all images message:', error);
    }
  }

  private async handleToggleAutoTranslate(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
    if (!tab?.id || !tab.url) return;

    try {
      const hostname = new URL(tab.url).hostname;
      
      // Send message to background script to toggle auto-translate
      chrome.runtime.sendMessage({
        type: 'TOGGLE_SITE_AUTO_TRANSLATE',
        payload: { hostname, tabId: tab.id }
      });
    } catch (error) {
      console.error('Failed to toggle auto-translate:', error);
    }
  }

  private async handleTranslateToLanguage(
    info: chrome.contextMenus.OnClickData, 
    tab: chrome.tabs.Tab | undefined, 
    languageCode: string
  ): Promise<void> {
    if (!tab?.id || !info.srcUrl) return;

    try {
      // Send message to content script with specific target language
      await chrome.tabs.sendMessage(tab.id, {
        type: 'TRANSLATE_CONTEXT_IMAGE',
        payload: {
          srcUrl: info.srcUrl,
          pageUrl: info.pageUrl,
          targetLanguage: languageCode
        }
      });
    } catch (error) {
      console.error(`Failed to translate to ${languageCode}:`, error);
    }
  }

  private async handleOpenSettings(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab): Promise<void> {
    try {
      // Open the extension's options page
      await chrome.runtime.openOptionsPage();
    } catch (error) {
      console.error('Failed to open settings:', error);
    }
  }

  async updateAutoTranslateMenuState(hostname: string, isEnabled: boolean): Promise<void> {
    const title = isEnabled 
      ? `Disable auto-translate for ${hostname}`
      : `Enable auto-translate for ${hostname}`;
    
    await this.updateMenuItem('toggle-auto-translate', { title });
  }

  async setMenuItemsVisibility(visible: boolean): Promise<void> {
    for (const [id] of this.menuItems) {
      await this.updateMenuItem(id, { visible });
    }
  }

  getMenuItem(id: string): ContextMenuItem | undefined {
    return this.menuItems.get(id);
  }

  getAllMenuItems(): ContextMenuItem[] {
    return Array.from(this.menuItems.values());
  }
}