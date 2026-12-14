// Make untrusted text safe to print on a terminal: C0 (keeps \t \n), DEL and C1 (incl. CSI/OSC) become visible escapes.
// json: input is already JSON text, so only raw DEL/C1 remain and they become valid \u escapes.
export const clean = (s: string, json = false): string =>
  s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, (c) => {
    const h = c.charCodeAt(0).toString(16).padStart(2, '0');
    return json ? `\\u00${h}` : `\\x${h}`;
  });
