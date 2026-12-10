export interface MergeViewDeps {
  isOpen: () => boolean;
  closeSides: () => Promise<void>;
  stage: (n: number) => Promise<{ tracked: boolean }>;
  fail: (msg: string) => void;
  // puts the file itself into the pane the sides go around
  showFile: () => Promise<void>;
  // before the file: the left side; after it: the right side
  openSide: (sidePath: string, before: boolean) => void;
}

// The file with ours on its left and theirs on its right; called again it closes them. Without a conflict it says so.
export async function toggleMergeView(path: string, d: MergeViewDeps) {
  if (d.isOpen()) {
    return d.closeSides();
  }
  // a conflict leaves stage 2 (ours) or 3 (theirs) in the index; a file that is fine has none of them
  const [ours, theirs] = await Promise.all([d.stage(2), d.stage(3)]);
  if (!ours.tracked && !theirs.tracked) {
    return d.fail(`No merge conflict in ${path}`);
  }
  await d.closeSides();
  await d.showFile();
  d.openSide(`stage://2/${path}`, true);
  d.openSide(`stage://3/${path}`, false);
}

// The pane the merge sides go around: the focused one if it shows the file, else the first pane in the layout that
// shows it, else one that only has it as a background tab, else the focused one. `order` is the layout's panes.
export function pickFilePane(order: number[], active: number, shows: (id: number) => boolean, hasTab: (id: number) => boolean) {
  if (order.includes(active) && shows(active)) {
    return active;
  }
  return order.find(shows) ?? order.find(hasTab) ?? active;
}
