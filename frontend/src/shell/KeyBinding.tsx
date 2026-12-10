import { Space } from "lucide-react";

// One binding as quiet text, no keycaps (as in Zed): a gap between the keys of a sequence, Space as its symbol.
export function KeyBinding({ keys }: { keys: string }) {
  return (
    <kbd className="key-binding">
      {keys.split(" ").map((k, i) => (k === "␣" ? <Space key={i} role="img" aria-label="Space" /> : <span key={i}>{k}</span>))}
    </kbd>
  );
}
