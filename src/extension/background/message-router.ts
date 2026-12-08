import { ExtensionMessage } from '@core/types';

export type MessageHandler = (
  message: ExtensionMessage, 
  sender: chrome.runtime.MessageSender,
  sendResponse?: (response?: unknown) => void
) => unknown;

export class MessageRouter {
  private handlers: Map<string, MessageHandler[]> = new Map();

  register(messageType: string, handler: MessageHandler): void {
    if (!this.handlers.has(messageType)) {
      this.handlers.set(messageType, []);
    }
    this.handlers.get(messageType)!.push(handler);
  }

  unregister(messageType: string, handler: MessageHandler): void {
    const handlers = this.handlers.get(messageType);
    if (handlers) {
      const index = handlers.indexOf(handler);
      if (index > -1) {
        handlers.splice(index, 1);
      }
    }
  }

  async route(
    message: ExtensionMessage, 
    sender: chrome.runtime.MessageSender,
    sendResponse?: (response?: unknown) => void
  ): Promise<unknown> {
    const handlers = this.handlers.get(message.type);
    
    if (!handlers || handlers.length === 0) {
      console.warn(`No handlers registered for message type: ${message.type}`);
      if (sendResponse) {
        sendResponse({ error: `Unknown message type: ${message.type}` });
      }
      return;
    }

    try {
      // Execute all handlers in parallel
      const results = await Promise.allSettled(
        handlers.map(handler => handler(message, sender, sendResponse))
      );

      // Combine successful results
      const successfulResults = results
        .filter(result => result.status === 'fulfilled')
        .map(result => (result as PromiseFulfilledResult<unknown>).value);

      const hasSuccessfulResults = successfulResults.length > 0;
      const shouldReturnArray = handlers.length > 1;

      if (!hasSuccessfulResults) {
        const errorResponse = { error: 'Message processing failed' };
        if (sendResponse) {
          sendResponse(errorResponse);
        }
        return errorResponse;
      }

      const responsePayload = shouldReturnArray
        ? successfulResults
        : successfulResults[0];

      if (sendResponse) {
        sendResponse(responsePayload);
      }

      return responsePayload;
    } catch (error) {
      console.error('Message routing failed:', error);
      if (sendResponse) {
        sendResponse({ error: 'Message processing failed' });
      }
    }
  }

  getRegisteredTypes(): string[] {
    return Array.from(this.handlers.keys());
  }

  hasHandler(messageType: string): boolean {
    return this.handlers.has(messageType) && this.handlers.get(messageType)!.length > 0;
  }
}