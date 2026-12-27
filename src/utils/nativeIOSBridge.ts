export type HapticStyle = 'light' | 'medium' | 'heavy' | 'selection' | 'warning';

const VIBRATION_MS: Record<HapticStyle, number> = {
  light: 8,
  selection: 10,
  medium: 16,
  warning: 24,
  heavy: 28
};

export function triggerNativeHaptic(style: HapticStyle = 'light'): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(VIBRATION_MS[style]);
    } catch {
      // Ignore on unsupported platforms
    }
  }
}

export const NativeIOSBridge = {
  async copyToClipboardWithHaptic({ text }: { text: string }): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    }
    triggerNativeHaptic('selection');
  }
};
