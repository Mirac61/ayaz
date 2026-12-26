package app

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// NotebookKernel describes a discovered Python interpreter that can run notebook cells.
type NotebookKernel struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Path  string `json:"path"`
}

type notebookOpen struct {
	WS     string `json:"ws"`
	Path   string `json:"path,omitempty"`
	Python string `json:"python,omitempty"`
}

type notebookRequest struct {
	Cmd    string `json:"cmd"`
	ID     string `json:"id,omitempty"`
	Code   string `json:"code,omitempty"`
	Cursor int    `json:"cursor,omitempty"`
	Python string `json:"python,omitempty"`
}

type notebookFrame struct {
	Type           string           `json:"type"`
	ID             string           `json:"id,omitempty"`
	Kernels        []NotebookKernel `json:"kernels,omitempty"`
	Selected       string           `json:"selected,omitempty"`
	Name           string           `json:"name,omitempty"`
	Text           string           `json:"text,omitempty"`
	ExecutionCount int              `json:"execution_count,omitempty"`
	DurationMS     int64            `json:"duration_ms,omitempty"`
	Status         string           `json:"status,omitempty"`
	Output         any              `json:"output,omitempty"`
	Ename          string           `json:"ename,omitempty"`
	Evalue         string           `json:"evalue,omitempty"`
	Traceback      []string         `json:"traceback,omitempty"`
	Vars           []notebookVar    `json:"vars,omitempty"`
	Items          []string         `json:"items,omitempty"`
	Message        string           `json:"message,omitempty"`
}

type notebookVar struct {
	Name string `json:"name"`
	Type string `json:"type"`
	Repr string `json:"repr"`
}

// Persistent stdlib-only Python driver. Protocol JSON lines go exclusively over the dup'd stdout fd
// so user print() or sys.stdout writes never corrupt framing.
const notebookPythonDriver = `
import ast
import base64
import io
import json
import os
import rlcompleter
import signal
import sys
import time
import traceback
import types

_proto_fd = os.dup(1)
_proto_out = os.fdopen(_proto_fd, "w", encoding="utf-8", buffering=1)
_in = sys.stdin

def _emit(obj):
    _proto_out.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _proto_out.flush()

class _StreamWriter(io.TextIOBase):
    def __init__(self, req_id, name):
        self.req_id = req_id
        self.name = name

    def write(self, s):
        if s:
            _emit({"type": "stream", "id": self.req_id, "name": self.name, "text": str(s)})
        return len(s)

    def flush(self):
        pass

    def isatty(self):
        return False

_ns = {"__name__": "__main__", "__doc__": None}
_count = 0

def _rich_data(val):
    data = {"text/plain": repr(val)}
    for attr, mime in [
        ("_repr_html_", "text/html"),
        ("_repr_svg_", "image/svg+xml"),
    ]:
        fn = getattr(val, attr, None)
        if callable(fn):
            try:
                out = fn()
                if isinstance(out, str) and out:
                    data[mime] = out
            except Exception:
                pass
    fn_png = getattr(val, "_repr_png_", None)
    if callable(fn_png):
        try:
            out = fn_png()
            if isinstance(out, bytes) and out:
                data["image/png"] = base64.b64encode(out).decode("ascii")
            elif isinstance(out, str) and out:
                data["image/png"] = out
        except Exception:
            pass
    return data

def _flush_matplotlib(req_id):
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    try:
        nums = list(plt.get_fignums())
        for num in nums:
            fig = plt.figure(num)
            buf = io.BytesIO()
            fig.savefig(buf, format="png", bbox_inches="tight")
            plt.close(fig)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
            _emit({
                "type": "output",
                "id": req_id,
                "output": {
                    "output_type": "display_data",
                    "data": {"image/png": b64, "text/plain": "<Figure>"},
                    "metadata": {},
                },
            })
    except Exception:
        pass

def _run_cell(req_id, code):
    global _count
    _count += 1
    _emit({"type": "started", "id": req_id, "execution_count": _count})
    t0 = time.monotonic()
    old_out, old_err = sys.stdout, sys.stderr
    sys.stdout = _StreamWriter(req_id, "stdout")
    sys.stderr = _StreamWriter(req_id, "stderr")
    status = "ok"
    try:
        tree = ast.parse(code, filename="<cell>", mode="exec")
        last_expr = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last_expr = ast.Expression(tree.body.pop().value)
        if tree.body:
            exec(compile(tree, "<cell>", "exec"), _ns)
        if last_expr is not None:
            result = eval(compile(last_expr, "<cell>", "eval"), _ns)
            if result is not None:
                _emit({
                    "type": "output",
                    "id": req_id,
                    "output": {
                        "output_type": "execute_result",
                        "execution_count": _count,
                        "data": _rich_data(result),
                        "metadata": {},
                    },
                })
        _flush_matplotlib(req_id)
    except BaseException as exc:
        if isinstance(exc, SystemExit) and exc.code in (None, 0):
            pass
        else:
            status = "error"
            tb = traceback.format_exception(type(exc), exc, exc.__traceback__)
            _emit({
                "type": "error",
                "id": req_id,
                "ename": type(exc).__name__,
                "evalue": str(exc),
                "traceback": [line.rstrip("\n") for line in tb],
            })
    finally:
        sys.stdout = old_out
        sys.stderr = old_err
    dt = int((time.monotonic() - t0) * 1000)
    _emit({"type": "done", "id": req_id, "execution_count": _count, "duration_ms": dt, "status": status})

def _list_vars(req_id):
    out = []
    for k, v in _ns.items():
        if k.startswith("_") or isinstance(v, types.ModuleType) or k in ("In", "Out"):
            continue
        try:
            r = repr(v)
        except Exception:
            r = "<unrepr>"
        if len(r) > 120:
            r = r[:117] + "..."
        out.append({"name": k, "type": type(v).__name__, "repr": r})
    out.sort(key=lambda x: x["name"])
    _emit({"type": "vars", "id": req_id, "vars": out[:100]})

def _complete(req_id, code, cursor):
    prefix = code[:cursor]
    start = len(prefix)
    while start > 0 and (prefix[start - 1].isalnum() or prefix[start - 1] in "._"):
        start -= 1
    token = prefix[start:]
    items = []
    if token:
        comp = rlcompleter.Completer(_ns)
        for i in range(64):
            cand = comp.complete(token, i)
            if cand is None:
                break
            if cand not in items:
                items.append(cand)
    _emit({"type": "completions", "id": req_id, "items": items})

def _ignore_sigint(signum, frame):
    raise KeyboardInterrupt()

signal.signal(signal.SIGINT, _ignore_sigint)
_emit({"type": "worker_ready"})

while True:
    try:
        line = _in.readline()
    except KeyboardInterrupt:
        continue
    if not line:
        break
    line = line.strip()
    if not line:
        continue
    try:
        req = json.loads(line)
    except Exception:
        continue
    cmd = req.get("cmd")
    req_id = req.get("id", "")
    if cmd == "exec":
        _run_cell(req_id, req.get("code", ""))
    elif cmd == "vars":
        _list_vars(req_id)
    elif cmd == "complete":
        _complete(req_id, req.get("code", ""), int(req.get("cursor", 0)))
`

// DiscoverNotebookKernels finds Python interpreters in the workspace and on PATH.
func DiscoverNotebookKernels(root string) []NotebookKernel {
	seen := map[string]bool{}
	var out []NotebookKernel
	add := func(label, candidate string) {
		if candidate == "" {
			return
		}
		abs, err := filepath.Abs(candidate)
		if err != nil {
			abs = candidate
		}
		resolved, err := filepath.EvalSymlinks(abs)
		if err != nil {
			resolved = abs
		}
		if seen[resolved] {
			return
		}
		info, err := os.Stat(abs)
		if err != nil || info.IsDir() {
			return
		}
		seen[resolved] = true
		out = append(out, NotebookKernel{
			ID:    abs,
			Label: label,
			Path:  abs,
		})
	}

	sub := filepath.Join("bin", "python")
	if runtime.GOOS == "windows" {
		sub = filepath.Join("Scripts", "python.exe")
	}
	for _, venv := range []string{".venv", "venv", ".conda", "env"} {
		add(fmt.Sprintf("%s (Python)", venv), filepath.Join(root, venv, sub))
	}
	for _, bin := range []string{"python3", "python"} {
		if p, err := exec.LookPath(bin); err == nil {
			add(bin, p)
		}
	}
	return out
}

func resolveNotebookPython(kernels []NotebookKernel, requested string) string {
	if requested != "" {
		for _, k := range kernels {
			if k.ID == requested || k.Path == requested {
				return k.Path
			}
		}
		if info, err := os.Stat(requested); err == nil && !info.IsDir() {
			return requested
		}
	}
	if len(kernels) > 0 {
		return kernels[0].Path
	}
	return ""
}

type notebookWorker struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	mu    sync.Mutex
}

func (w *notebookWorker) send(req notebookRequest) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	b, err := json.Marshal(req)
	if err != nil {
		return err
	}
	b = append(b, '\n')
	_, err = w.stdin.Write(b)
	return err
}

func (w *notebookWorker) interrupt() {
	w.mu.Lock()
	cmd := w.cmd
	w.mu.Unlock()
	if cmd == nil || cmd.Process == nil {
		return
	}
	_ = cmd.Process.Signal(os.Interrupt)
}

func (w *notebookWorker) stop() {
	w.mu.Lock()
	cmd := w.cmd
	stdin := w.stdin
	w.cmd = nil
	w.stdin = nil
	w.mu.Unlock()
	if stdin != nil {
		_ = stdin.Close()
	}
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	}
}

func startNotebookWorker(pythonPath, workDir string, emit func(notebookFrame)) (*notebookWorker, error) {
	cmd := exec.Command(pythonPath, "-u", "-c", notebookPythonDriver)
	cmd.Dir = workDir
	cmd.Env = append(os.Environ(), "PYTHONUNBUFFERED=1", "PYTHONDONTWRITEBYTECODE=1")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w := &notebookWorker{cmd: cmd, stdin: stdin}
	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
		for sc.Scan() {
			var f notebookFrame
			if json.Unmarshal(sc.Bytes(), &f) != nil {
				continue
			}
			if f.Type == "worker_ready" {
				continue
			}
			emit(f)
		}
	}()
	go func() {
		sc := bufio.NewScanner(stderr)
		for sc.Scan() {
			line := sc.Text()
			if strings.TrimSpace(line) != "" {
				emit(notebookFrame{Type: "kernel_error", Message: line})
			}
		}
	}()
	return w, nil
}

// HandleNotebook serves one interactive Jupyter-compatible Python kernel per "notebook" stream connection.
// Nothing runs on open: the worker spawns lazily on the first exec/vars/complete request.
func (s *WorkspaceService) HandleNotebook(c *application.StreamConn) {
	serverIdleTracker.Inc()
	defer serverIdleTracker.Dec()
	defer c.Close()

	var open notebookOpen
	if err := c.ReceiveJSON(&open); err != nil {
		return
	}
	ws, err := s.reg.Get(open.WS)
	if err != nil {
		_ = c.SendJSON(notebookFrame{Type: "kernel_error", Message: "workspace not found"})
		return
	}
	workDir := ws.Root
	if open.Path != "" {
		dir := filepath.Dir(filepath.Join(ws.Root, filepath.FromSlash(open.Path)))
		if rel, err := filepath.Rel(ws.Root, dir); err == nil && !strings.HasPrefix(rel, "..") {
			if info, err := os.Stat(dir); err == nil && info.IsDir() {
				workDir = dir
			}
		}
	}

	var sendMu sync.Mutex
	emit := func(f notebookFrame) {
		sendMu.Lock()
		defer sendMu.Unlock()
		_ = c.SendJSON(f)
	}

	kernels := DiscoverNotebookKernels(ws.Root)
	selected := resolveNotebookPython(kernels, open.Python)
	emit(notebookFrame{Type: "ready", Kernels: kernels, Selected: selected})

	var worker *notebookWorker
	defer func() {
		if worker != nil {
			worker.stop()
		}
	}()

	ensureWorker := func() (*notebookWorker, error) {
		if worker != nil {
			return worker, nil
		}
		if selected == "" {
			return nil, fmt.Errorf("no Python interpreter found")
		}
		w, err := startNotebookWorker(selected, workDir, emit)
		if err != nil {
			return nil, err
		}
		worker = w
		return worker, nil
	}

	for {
		var req notebookRequest
		if err := c.ReceiveJSON(&req); err != nil {
			return
		}
		switch req.Cmd {
		case "interrupt":
			if worker != nil {
				worker.interrupt()
			}
		case "restart":
			if worker != nil {
				worker.stop()
				worker = nil
			}
			emit(notebookFrame{Type: "restarted"})
		case "select":
			next := resolveNotebookPython(kernels, req.Python)
			if next == "" {
				emit(notebookFrame{Type: "kernel_error", Message: "Python interpreter not found"})
				continue
			}
			selected = next
			if worker != nil {
				worker.stop()
				worker = nil
			}
			emit(notebookFrame{Type: "ready", Kernels: kernels, Selected: selected})
		case "exec", "vars", "complete":
			w, err := ensureWorker()
			if err != nil {
				emit(notebookFrame{Type: "kernel_error", Message: err.Error()})
				if req.Cmd == "exec" {
					emit(notebookFrame{Type: "done", ID: req.ID, Status: "error"})
				}
				continue
			}
			if err := w.send(req); err != nil {
				worker.stop()
				worker = nil
				emit(notebookFrame{Type: "kernel_error", Message: err.Error()})
				if req.Cmd == "exec" {
					emit(notebookFrame{Type: "done", ID: req.ID, Status: "error"})
				}
			}
		}
	}
}
