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
