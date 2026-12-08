import { ExtensionMessage, ImageSource } from './types';

/**
 * A message payload as a plain object, or an empty object when it is missing or is not an object.
 * Handlers read fields from this and check each one's type before using it: messages can come from
 * any extension context, including content scripts running on arbitrary pages.
 */
export function payloadRecord(message: ExtensionMessage): Record<string, unknown> {
  const { payload } = message;
  return payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    ? (payload as Record<string, unknown>)
    : {};
}

/** True when the value is an ImageSource: { kind: 'url', url } or { kind: 'dataUrl', dataUrl }. */
export function isImageSource(value: unknown): value is ImageSource {
  if (value === null || typeof value !== 'object') return false;
  const source = value as Record<string, unknown>;
  return (
    (source.kind === 'url' && typeof source.url === 'string') ||
    (source.kind === 'dataUrl' && typeof source.dataUrl === 'string')
  );
}
