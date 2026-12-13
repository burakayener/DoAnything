export type KeySpec = { key: string; code: string; vk: number; text?: string };

const NAMED: Record<string, KeySpec> = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
};
const byLower = new Map(Object.entries(NAMED).map(([k, v]) => [k.toLowerCase(), v]));

// shortcut: no modifiers; punctuation gets no `code` and vk = char code, upgrade when a shortcut needs it.
export function keySpec(name: string): KeySpec {
  const named = byLower.get(name.toLowerCase());
  if (named) return named;
  if ([...name].length !== 1) throw new Error(`unknown key "${name}" (use Enter, Escape, Tab, Backspace, Delete, Arrow*, Home, End, PageUp, PageDown, Space or a single character)`);
  const up = name.toUpperCase();
  if (/^[a-z]$/i.test(name)) return { key: name, code: `Key${up}`, vk: up.charCodeAt(0), text: name };
  if (/^[0-9]$/.test(name)) return { key: name, code: `Digit${name}`, vk: name.charCodeAt(0), text: name };
  return { key: name, code: '', vk: name.charCodeAt(0), text: name };
}

export function keyEvents(name: string): object[] {
  const k = keySpec(name);
  const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
  return [
    { type: 'keyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) },
    { type: 'keyUp', ...base },
  ];
}
