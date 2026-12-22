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
}
