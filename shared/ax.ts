// Accessibility.getFullAXTree node (the parts we read).
export type AXNode = {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  ignored?: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
};

export function formatAx(nodes: AXNode[], opts: { rootId?: string; maxDepth?: number; maxLines?: number } = {}): string {
  const { maxDepth = 12, maxLines = 500 } = opts;
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = opts.rootId ? byId.get(opts.rootId) : nodes.find((n) => !n.parentId || !byId.has(n.parentId));
  if (!root) return '';
  const lines: string[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  const stack: [AXNode, number][] = [[root, 0]];
  while (stack.length) {
    const [n, depth] = stack.pop()!;
    if (seen.has(n.nodeId)) continue;
    seen.add(n.nodeId);
    let childDepth = depth;
    if (!n.ignored) {
      if (depth > maxDepth || lines.length >= maxLines) dropped++;
      else {
        const name = String(n.name?.value ?? '').replace(/\s+/g, ' ').trim();
        lines.push(`${'  '.repeat(depth)}${String(n.role?.value ?? 'unknown')}${name ? ` "${name}"` : ''}`);
      }
      childDepth = depth + 1;
    }
    const kids = (n.childIds ?? []).map((id) => byId.get(id)).filter((c): c is AXNode => !!c);
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i]!, childDepth]);
  }
  if (dropped) lines.push(`… ${dropped} more nodes (depth/size cap)`);
  return lines.join('\n');
}
