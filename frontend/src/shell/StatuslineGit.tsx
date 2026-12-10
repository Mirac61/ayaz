import { ArrowDown, ArrowUp } from "lucide-react";
import { Seg } from "../ui/ui";

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;

// The statusline shows only what waits: the changed count, a push while commits are ahead and a pull while the
// branch is behind. Fetch and the other remote actions stay in the Git panel.
export function StatuslineGit({
  changes,
  ahead,
  behind,
  onChanges,
  onPush,
  onPull,
}: {
  changes: number;
  ahead: number;
  behind: number;
  onChanges(): void;
  onPush(): void;
  onPull(): void;
}) {
  const paths = `${changes} changed path${changes === 1 ? "" : "s"}`;
  return (
    <>
      {changes > 0 && (
        <Seg className="changes" label={paths} title={`${paths}, click to show them in the Git panel`} onPress={onChanges}>
          ±{changes}
        </Seg>
      )}
      {ahead > 0 && (
        <Seg className="remote" label={`Push ${commits(ahead)}`} title={`Push ${commits(ahead)} to the remote`} onPress={onPush}>
          <ArrowUp aria-hidden="true" />
          <span className="count">{ahead}</span>
        </Seg>
      )}
      {behind > 0 && (
        <Seg
          className="remote"
          label={`Pull ${commits(behind)}`}
          title={`Pull ${commits(behind)} from the remote`}
          onPress={onPull}
        >
          <ArrowDown aria-hidden="true" />
          <span className="count">{behind}</span>
        </Seg>
      )}
    </>
  );
}
