import * as React from "react";

/** Multi-select state with select-all over the currently visible ids and shift-click ranges. */
export function useSelection(visibleIds: string[]) {
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set());
  const anchor = React.useRef<string | null>(null);

  // Forget ids that are no longer visible (deleted, filtered out).
  const visible = React.useMemo(() => new Set(visibleIds), [visibleIds]);
  const effective = React.useMemo(() => new Set([...selected].filter((id) => visible.has(id))), [selected, visible]);

  const toggle = React.useCallback(
    (id: string, opts: { range?: boolean } = {}) => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (opts.range && anchor.current && visible.has(anchor.current)) {
          const a = visibleIds.indexOf(anchor.current);
          const b = visibleIds.indexOf(id);
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const select = !prev.has(id);
          for (const x of visibleIds.slice(lo, hi + 1)) {
            if (select) next.add(x);
            else next.delete(x);
          }
        } else if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      anchor.current = id;
    },
    [visible, visibleIds],
  );

  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => effective.has(id));
  const toggleAll = React.useCallback(() => setSelected(allSelected ? new Set() : new Set(visibleIds)), [allSelected, visibleIds]);
  const clear = React.useCallback(() => setSelected(new Set()), []);

  return { selected: effective, count: effective.size, toggle, toggleAll, allSelected, clear, isSelected: (id: string) => effective.has(id) };
}
