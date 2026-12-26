import { Check, List, Play, Plus, RotateCw, Save, Square, Table2, Trash2 } from "lucide-react";
import { IconButton } from "../ui/ui";

export interface NotebookKernelOption {
  id: string;
  label: string;
  path: string;
}

export interface NotebookToolbarProps {
  kernels: NotebookKernelOption[];
  selectedKernel: string;
  kernelState: "off" | "idle" | "busy" | "error";
  showOutline: boolean;
  showVars: boolean;
  dirty: boolean;
  saving: boolean;
  onAddCode(): void;
  onAddMarkdown(): void;
  onRunAll(): void;
  onInterrupt(): void;
  onRestart(): void;
  onClearAll(): void;
  onToggleOutline(): void;
  onToggleVars(): void;
  onSave(): void;
  onSelectKernel(id: string): void;
}

export function NotebookToolbar(props: NotebookToolbarProps) {
  const {
    kernels,
    selectedKernel,
    kernelState,
    showOutline,
    showVars,
    dirty,
    saving,
    onAddCode,
    onAddMarkdown,
    onRunAll,
    onInterrupt,
    onRestart,
    onClearAll,
    onToggleOutline,
    onToggleVars,
    onSave,
    onSelectKernel,
  } = props;

  return (
    <div className="nb-toolbar">
      <div className="nb-toolbar-group">
        <button type="button" className="nb-tb-btn" title="Add code cell (b)" aria-label="Add code cell (b)" onClick={onAddCode}>
          <Plus size={13} strokeWidth={2} />
          <span>Code</span>
        </button>
        <button
          type="button"
          className="nb-tb-btn"
          title="Add markdown cell"
          aria-label="Add markdown cell"
          onClick={onAddMarkdown}
        >
          <Plus size={13} strokeWidth={2} />
          <span>Markdown</span>
        </button>
        <span className="nb-tb-sep" />
        <button
          type="button"
          className="nb-tb-btn nb-tb-primary"
          title="Run all code cells"
          aria-label="Run all code cells"
          onClick={onRunAll}
        >
          <Play size={12} fill="currentColor" strokeWidth={0} />
          <span>Run All</span>
        </button>
        <span className={kernelState === "busy" ? "nb-tb-stop-busy" : "nb-tb-stop-idle"} aria-disabled={kernelState !== "busy"}>
          <IconButton
            icon={<Square size={12} fill="currentColor" strokeWidth={0} />}
            label="Interrupt running cell"
            tip={kernelState === "busy" ? "Interrupt running cell" : "No cell running"}
            onPress={() => {
              if (kernelState === "busy") {
                onInterrupt();
              }
            }}
          />
        </span>
        <IconButton
          icon={<RotateCw size={13} strokeWidth={2} />}
          label="Restart kernel"
          tip="Restart kernel"
          onPress={onRestart}
        />
        <IconButton
          icon={<Trash2 size={13} strokeWidth={2} />}
          label="Clear all outputs"
          tip="Clear all outputs"
          onPress={onClearAll}
        />
      </div>

      <div className="nb-toolbar-group">
        <button
          type="button"
          className={`nb-tb-btn${showOutline ? " nb-tb-active" : ""}`}
          title="Toggle markdown outline"
          aria-label="Toggle markdown outline"
          onClick={onToggleOutline}
        >
          <List size={13} strokeWidth={2} />
          <span>Outline</span>
        </button>
        <button
          type="button"
          className={`nb-tb-btn${showVars ? " nb-tb-active" : ""}`}
          title="Toggle kernel variables inspector"
          aria-label="Toggle kernel variables inspector"
          onClick={onToggleVars}
        >
          <Table2 size={13} strokeWidth={2} />
          <span>Variables</span>
        </button>
        <button
          type="button"
          className={`nb-tb-btn${dirty ? " nb-tb-dirty" : ""}`}
          title="Save notebook (Cmd/Ctrl+S)"
          aria-label="Save notebook (Cmd/Ctrl+S)"
          disabled={saving || !dirty}
          onClick={onSave}
        >
          {dirty ? <Save size={13} strokeWidth={2} /> : <Check size={13} strokeWidth={2} />}
          <span>{saving ? "Saving…" : dirty ? "Save" : "Saved"}</span>
        </button>
        <span className="nb-tb-sep" />
        <span className={`nb-dot nb-dot-${kernelState}`} />
        <select
          className="nb-kernel-select label"
          aria-label="Select Python kernel"
          value={selectedKernel}
          disabled={kernels.length === 0}
          onChange={(e) => onSelectKernel(e.target.value)}
        >
          {kernels.length === 0 ? (
            <option value="">No Python kernel</option>
          ) : (
            kernels.map((k) => (
              <option key={k.id} value={k.id} title={k.path}>
                {k.label}
              </option>
            ))
          )}
        </select>
      </div>
    </div>
  );
}
