// Kept free of imports: the shell and settings need a path's extension on the start page, and importing the language
// registry for it would pull CodeMirror into the start chunk.
export const extOf = (path: string) => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};
