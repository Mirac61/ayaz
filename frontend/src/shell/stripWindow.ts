// Names alone stand in the top line; where two of them are the same, each gets its folder to tell them apart.
export function tabDirs(paths: string[]) {
  const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const count = new Map<string, number>();
  for (const p of paths) {
    count.set(base(p), (count.get(base(p)) ?? 0) + 1);
  }
  const twice = paths.filter((p) => count.get(base(p))! > 1);
  return new Map(
    twice.map((p) => {
      const parts = p.split("/");
      const dir = parts[parts.length - 2];
      return [p, dir ? `${dir}/` : ""];
    }),
  );
}
