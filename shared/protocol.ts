export const EVAL_RESULT_CAP = 100_000;
export const REQUEST_TIMEOUT_MS = 10_000;

export type ScriptFile = { id: string; code: string; enabled: boolean };

// da -> host -> extension
export type ExtensionRequest =
  | { id: number; op: 'tabs' }
  | { id: number; op: 'eval'; tab: number | string; code: string }
  | { id: number; op: 'shot'; tab: number | string };

// extension -> host
export type HostRequest =
  | { id: number; op: 'list' }
  | { id: number; op: 'write'; scriptId: string; code: string }
  | { id: number; op: 'setEnabled'; scriptId: string; enabled: boolean }
  | { id: number; op: 'remove'; scriptId: string };

// da -> host only (file ops, no extension needed)
export type FileRequest =
  | { id: number; op: 'ls' }
  | { id: number; op: 'cat'; scriptId: string }
  | { id: number; op: 'write'; scriptId: string; code: string }
  | { id: number; op: 'enable'; scriptId: string }
  | { id: number; op: 'disable'; scriptId: string }
  | { id: number; op: 'rm'; scriptId: string };

export type Request = ExtensionRequest | HostRequest | FileRequest;

export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

// host -> extension, no id. `partial` means more `scripts` messages follow and the
// receiver should merge by script id; the last message of a push has no `partial`.
export type Push = { op: 'scripts'; scripts: ScriptFile[]; partial?: boolean };
