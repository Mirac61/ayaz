// The files the top line names: the first `max` of the pane's list, the current one taking the last place if it
// would be left out. `hidden` is how many are only reachable through the buffer picker.
export function stripWindow(list: string[], current: string | undefined, max = 4) {
  const shown = list.slice(0, max);
  if (current !== undefined && !shown.includes(current) && list.includes(current)) {
    shown[shown.length - 1] = current;
  }
  return { shown, hidden: list.length - shown.length };
}

// Names alone stand in the top line; where two of them are the same, each gets its folder to tell them apart.
export function tabDirs(paths: string[]) {
  const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const twice = paths.filter((p) => paths.some((q) => q !== p && base(q) === base(p)));
  return new Map(
    twice.map((p) => {
      const parts = p.split("/");
      const dir = parts[parts.length - 2];
      return [p, dir ? `${dir}/` : ""];
    }),
  );
}
