export type MenuContext = `${chrome.contextMenus.ContextType}`;

export interface ContextMenuItem {
  id: string;
  title: string;
  contexts: [MenuContext, ...MenuContext[]];
  onclick: (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void;
  parentId?: string;
  enabled?: boolean;
  visible?: boolean;
}

export class ContextMenuManager {
  private menuItems: Map<string, ContextMenuItem> = new Map();
  private installPromise: Promise<void> | null = null;

  constructor() {
    // MV3 wants event listeners attached while the worker script is still
    // evaluating. One attached later, from an async init, does not wake a
    // sleeping worker, so the click would land on nothing.
    chrome.contextMenus.onClicked.addListener(this.handleMenuClick.bind(this));
  }

  /** Record a definition. Nothing reaches the browser until install() runs. */
  register(item: ContextMenuItem): void {
    this.menuItems.set(item.id, item);
  }

  /**
   * Create every registered item, once per worker lifetime.
   *
   * Context menus belong to the browser rather than to the service worker, so
   * they outlive it. Creating them as a side effect of worker startup threw
   * "Cannot create item with duplicate id" on every restart after the first.
   * Clearing first makes this idempotent whatever state we woke up into.
   */
  install(): Promise<void> {
    if (!this.installPromise) {
      this.installPromise = this.installOnce().catch((error) => {
        this.installPromise = null;
        throw error;
      });
    }
    return this.installPromise;
  }

  private async installOnce(): Promise<void> {
    await chrome.contextMenus.removeAll();

    for (const item of this.menuItems.values()) {
      this.createMenuItem(item);
    }

    console.log(`Context menus installed (${this.menuItems.size} items)`);
  }

  /**
   * create() returns without waiting, so there is nothing to await here. The
   * callback exists purely to surface failures: creation reports them through
   * runtime.lastError instead of throwing, which is why a try/catch around it
   * saw nothing and Chrome logged "Unchecked runtime.lastError" instead.
   */
  private createMenuItem(item: ContextMenuItem): void {
    chrome.contextMenus.create(
      {
        id: item.id,
        title: item.title,
        contexts: item.contexts,
        parentId: item.parentId,
        enabled: item.enabled !== false,
        visible: item.visible !== false,
      },
      () => {
        const failure = chrome.runtime.lastError;
        if (failure) {
          console.error(`Failed to add context menu item ${item.id}:`, failure.message);
        }
      }
    );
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
      const updateProps: Omit<chrome.contextMenus.CreateProperties, 'id'> = {};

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

  async updateAutoTranslateMenuState(hostname: string, isEnabled: boolean): Promise<void> {
    const title = isEnabled
      ? `Disable auto-translate for ${hostname}`
      : `Enable auto-translate for ${hostname}`;

    await this.updateMenuItem('auto-translate-site', { title });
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
