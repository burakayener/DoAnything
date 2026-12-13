import { keySpec } from '../shared/keys.ts';

const WD: Record<string, string> = {
  Enter: '', Escape: '', Tab: '', Backspace: '', Delete: '',
  Home: '', End: '', PageUp: '', PageDown: '',
  ArrowLeft: '', ArrowUp: '', ArrowRight: '', ArrowDown: '',
};

// keySpec validates the name (Chrome's error text); Space is ' ' and single characters map to themselves.
export const wdKey = (name: string): string => {
  const { key } = keySpec(name);
  return WD[key] ?? key;
};

export function keyActions(name: string): { type: 'keyDown' | 'keyUp'; value: string }[] {
  const value = wdKey(name);
  return [{ type: 'keyDown', value }, { type: 'keyUp', value }];
}
