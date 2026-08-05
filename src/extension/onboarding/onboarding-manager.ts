// User onboarding system for PanelTranslate
import { UserSettings } from '@core/types';
import { trackEvent } from '@core/analytics';

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  element?: string; // CSS selector for element to highlight
  position?: 'top' | 'bottom' | 'left' | 'right';
  action?: 'click' | 'hover' | 'input';
  nextButton?: string;
  skipButton?: boolean;
  required?: boolean;
}

export interface OnboardingFlow {
  id: string;
  name: string;
  description: string;
  steps: OnboardingStep[];
  triggerConditions: {
    isFirstInstall?: boolean;
    versionUpgrade?: string;
    featureEnabled?: string;
    userRequest?: boolean;
  };
}

export class OnboardingManager {
  private flows: Map<string, OnboardingFlow> = new Map();
  private currentFlow: OnboardingFlow | null = null;
  private currentStep: number = 0;
  private overlay: HTMLElement | null = null;
  private tooltip: HTMLElement | null = null;

  constructor() {
    this.initializeFlows();
    this.checkTriggerConditions();
  }

  private initializeFlows(): void {
    // First-time user onboarding
    const firstTimeFlow: OnboardingFlow = {
      id: 'first-time',
      name: 'Welcome to PanelTranslate',
      description: 'Learn how to translate images with PanelTranslate',
      steps: [
        {
          id: 'welcome',
          title: 'Welcome to PanelTranslate! 🎉',
          description: 'PanelTranslate automatically translates text in images using OCR and translation APIs. Let\'s get you started!',
          skipButton: true
        },
        {
          id: 'extension-icon',
          title: 'Extension Icon',
          description: 'Click the PanelTranslate icon in your browser toolbar to open the control panel.',
          element: '.extension-icon',
          position: 'bottom'
        },
        {
          id: 'translate-image',
          title: 'Translate Images',
          description: 'Right-click on any image and select "Translate Image" to start translation.',
          action: 'click'
        },
        {
          id: 'auto-translate',
          title: 'Auto-Translate',
          description: 'Enable auto-translate to automatically translate images as they load on pages.',
          element: '#auto-translate-toggle',
          position: 'left'
        },
        {
          id: 'settings',
          title: 'Customize Settings',
          description: 'Access settings to configure translation providers, languages, and display options.',
          element: '#settings-button',
          position: 'top'
        },
        {
          id: 'complete',
          title: 'You\'re All Set! ✨',
          description: 'You\'re ready to start translating images. Try it on a manga, comic, or any image with text!'
        }
      ],
      triggerConditions: {
        isFirstInstall: true
      }
    };

    // Feature introduction flows
    const autoTranslateFlow: OnboardingFlow = {
      id: 'auto-translate-intro',
      name: 'Auto-Translate Feature',
      description: 'Learn about the new auto-translate functionality',
      steps: [
        {
          id: 'auto-intro',
          title: 'New: Auto-Translate Mode! 🚀',
          description: 'Auto-translate automatically detects and translates images as you browse.',
          element: '#auto-translate-section',
          position: 'right'
        },
        {
          id: 'auto-enable',
          title: 'Enable Auto-Translate',
          description: 'Toggle auto-translate on/off for specific websites.',
          element: '#auto-translate-toggle',
          action: 'click',
          position: 'bottom'
        },
        {
          id: 'auto-settings',
          title: 'Configure Auto-Translate',
          description: 'Set which sites should use auto-translate in the settings.',
          element: '#auto-translate-sites',
          position: 'top'
        }
      ],
      triggerConditions: {
        featureEnabled: 'auto-translate'
      }
    };

    this.flows.set(firstTimeFlow.id, firstTimeFlow);
    this.flows.set(autoTranslateFlow.id, autoTranslateFlow);
  }

  private async checkTriggerConditions(): Promise<void> {
    try {
      const result = await chrome.storage.sync.get(['onboarding_completed', 'install_date', 'last_version']);
      const isFirstInstall = !result.install_date;
      const currentVersion = chrome.runtime.getManifest().version;
      const isVersionUpgrade = result.last_version && result.last_version !== currentVersion;

      // Check each flow's trigger conditions
      for (const [flowId, flow] of this.flows) {
        const conditions = flow.triggerConditions;
        let shouldTrigger = false;

        if (conditions.isFirstInstall && isFirstInstall) {
          shouldTrigger = true;
        } else if (conditions.versionUpgrade && isVersionUpgrade) {
          shouldTrigger = true;
        }

        if (shouldTrigger && !result.onboarding_completed?.[flowId]) {
          await this.startFlow(flowId);
          break; // Only show one flow at a time
        }
      }

      // Update install tracking
      if (isFirstInstall) {
        await chrome.storage.sync.set({
          install_date: Date.now(),
          last_version: currentVersion
        });
      } else if (isVersionUpgrade) {
        await chrome.storage.sync.set({
          last_version: currentVersion
        });
      }

    } catch (error) {
      console.error('Error checking onboarding conditions:', error);
    }
  }

  public async startFlow(flowId: string): Promise<void> {
    const flow = this.flows.get(flowId);
    if (!flow) {
      console.error('Onboarding flow not found:', flowId);
      return;
    }

    this.currentFlow = flow;
    this.currentStep = 0;

    // Track onboarding start
    trackEvent('onboarding_start', 'ui', 'show', { label: flowId });

    // Create overlay
    this.createOverlay();
    
    // Show first step
    this.showStep();
  }

  private createOverlay(): void {
    this.overlay = document.createElement('div');
    this.overlay.className = 'paneltranslate-onboarding-overlay';
    this.overlay.innerHTML = `
      <div class="onboarding-backdrop"></div>
      <div class="onboarding-spotlight"></div>
    `;
    
    document.body.appendChild(this.overlay);
  }

  private showStep(): void {
    if (!this.currentFlow) return;

    const step = this.currentFlow.steps[this.currentStep];
    if (!step) {
      this.completeFlow();
      return;
    }

    // Create tooltip
    this.createTooltip(step);

    // Highlight target element if specified
    if (step.element) {
      this.highlightElement(step.element, step.position || 'bottom');
    }

    // Track step view
    trackEvent('onboarding_step', 'ui', 'view', {
      label: step.id,
      value: this.currentStep
    });
  }

  private createTooltip(step: OnboardingStep): void {
    // Remove existing tooltip
    if (this.tooltip) {
      this.tooltip.remove();
    }

    this.tooltip = document.createElement('div');
    this.tooltip.className = 'paneltranslate-onboarding-tooltip';
    
    const isLastStep = this.currentStep === (this.currentFlow?.steps.length || 1) - 1;
    const stepNumber = this.currentStep + 1;
    const totalSteps = this.currentFlow?.steps.length || 1;

    this.tooltip.innerHTML = `
      <div class="tooltip-header">
        <h3>${step.title}</h3>
        <button class="tooltip-close" aria-label="Close">×</button>
      </div>
      
      <div class="tooltip-content">
        <p>${step.description}</p>
      </div>
      
      <div class="tooltip-footer">
        <div class="step-indicator">
          ${stepNumber} of ${totalSteps}
        </div>
        
        <div class="tooltip-actions">
          ${step.skipButton ? '<button class="btn btn-ghost btn-sm tooltip-skip">Skip Tour</button>' : ''}
          ${this.currentStep > 0 ? '<button class="btn btn-secondary btn-sm tooltip-back">Back</button>' : ''}
          <button class="btn btn-primary btn-sm tooltip-next">
            ${isLastStep ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    `;

    // Position tooltip
    if (step.element) {
      this.positionTooltip(step.element, step.position || 'bottom');
    } else {
      // Center tooltip if no target element
      this.tooltip.style.position = 'fixed';
      this.tooltip.style.top = '50%';
      this.tooltip.style.left = '50%';
      this.tooltip.style.transform = 'translate(-50%, -50%)';
    }

    document.body.appendChild(this.tooltip);

    // Setup event listeners
    this.setupTooltipEvents();
  }

  private highlightElement(selector: string, position: string): void {
    const element = document.querySelector(selector) as HTMLElement;
    if (!element) return;

    const rect = element.getBoundingClientRect();
    const spotlight = this.overlay?.querySelector('.onboarding-spotlight') as HTMLElement;
    
    if (spotlight) {
      spotlight.style.top = `${rect.top - 8}px`;
      spotlight.style.left = `${rect.left - 8}px`;
      spotlight.style.width = `${rect.width + 16}px`;
      spotlight.style.height = `${rect.height + 16}px`;
      spotlight.style.borderRadius = '8px';
    }

    // Scroll element into view
    element.scrollIntoView({ 
      behavior: 'smooth', 
      block: 'center', 
      inline: 'center' 
    });
  }

  private positionTooltip(selector: string, position: string): void {
    if (!this.tooltip) return;

    const element = document.querySelector(selector) as HTMLElement;
    if (!element) return;

    const rect = element.getBoundingClientRect();
    const tooltipRect = this.tooltip.getBoundingClientRect();
    
    let top = 0;
    let left = 0;

    switch (position) {
      case 'top':
        top = rect.top - tooltipRect.height - 16;
        left = rect.left + (rect.width - tooltipRect.width) / 2;
        break;
      case 'bottom':
        top = rect.bottom + 16;
        left = rect.left + (rect.width - tooltipRect.width) / 2;
        break;
      case 'left':
        top = rect.top + (rect.height - tooltipRect.height) / 2;
        left = rect.left - tooltipRect.width - 16;
        break;
      case 'right':
        top = rect.top + (rect.height - tooltipRect.height) / 2;
        left = rect.right + 16;
        break;
    }

    // Keep tooltip within viewport
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    top = Math.max(16, Math.min(top, viewport.height - tooltipRect.height - 16));
    left = Math.max(16, Math.min(left, viewport.width - tooltipRect.width - 16));

    this.tooltip.style.position = 'fixed';
    this.tooltip.style.top = `${top}px`;
    this.tooltip.style.left = `${left}px`;
  }

  private setupTooltipEvents(): void {
    if (!this.tooltip) return;

    const nextBtn = this.tooltip.querySelector('.tooltip-next');
    const backBtn = this.tooltip.querySelector('.tooltip-back');
    const skipBtn = this.tooltip.querySelector('.tooltip-skip');
    const closeBtn = this.tooltip.querySelector('.tooltip-close');

    nextBtn?.addEventListener('click', () => this.nextStep());
    backBtn?.addEventListener('click', () => this.previousStep());
    skipBtn?.addEventListener('click', () => this.skipFlow());
    closeBtn?.addEventListener('click', () => this.skipFlow());
  }

  private nextStep(): void {
    if (!this.currentFlow) return;

    trackEvent('onboarding_step', 'ui', 'next', {
      label: this.currentFlow.steps[this.currentStep]?.id
    });

    this.currentStep++;
    this.showStep();
  }

  private previousStep(): void {
    if (this.currentStep > 0) {
      this.currentStep--;
      this.showStep();
    }
  }

  private skipFlow(): void {
    if (!this.currentFlow) return;

    trackEvent('onboarding_skip', 'ui', 'skip', {
      label: this.currentFlow.id,
      value: this.currentStep
    });

    this.completeFlow();
  }

  private async completeFlow(): Promise<void> {
    if (!this.currentFlow) return;

    const flowId = this.currentFlow.id;

    // Track completion
    trackEvent('onboarding_complete', 'ui', 'complete', {
      label: flowId
    });

    // Mark as completed
    try {
      const result = await chrome.storage.sync.get('onboarding_completed');
      const completed = result.onboarding_completed || {};
      completed[flowId] = Date.now();
      
      await chrome.storage.sync.set({ onboarding_completed: completed });
    } catch (error) {
      console.error('Error saving onboarding completion:', error);
    }

    // Clean up UI
    this.cleanup();

    // Reset state
    this.currentFlow = null;
    this.currentStep = 0;
  }

  private cleanup(): void {
    if (this.overlay) {
      this.overlay.remove();
      this.overlay = null;
    }

    if (this.tooltip) {
      this.tooltip.remove();
      this.tooltip = null;
    }
  }

  // Public API
  public async triggerFlow(flowId: string): Promise<void> {
    await this.startFlow(flowId);
  }

  public async resetFlow(flowId: string): Promise<void> {
    try {
      const result = await chrome.storage.sync.get('onboarding_completed');
      const completed = result.onboarding_completed || {};
      delete completed[flowId];
      
      await chrome.storage.sync.set({ onboarding_completed: completed });
      await this.startFlow(flowId);
    } catch (error) {
      console.error('Error resetting onboarding flow:', error);
    }
  }

  public isFlowCompleted(flowId: string): Promise<boolean> {
    return chrome.storage.sync.get('onboarding_completed').then(result => {
      return !!(result.onboarding_completed?.[flowId]);
    });
  }
}

// Global instance
let onboardingManager: OnboardingManager | null = null;

export function initializeOnboarding(): OnboardingManager {
  if (!onboardingManager) {
    onboardingManager = new OnboardingManager();
  }
  return onboardingManager;
}

export function getOnboardingManager(): OnboardingManager | null {
  return onboardingManager;
}