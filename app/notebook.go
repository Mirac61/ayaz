package app

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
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
	Diagnostics    []notebookDiag   `json:"diagnostics,omitempty"`
	Hover          *notebookHover   `json:"hover,omitempty"`
	Formatted      string           `json:"formatted,omitempty"`
	Formatter      string           `json:"formatter,omitempty"`
	Message        string           `json:"message,omitempty"`
}

type notebookDiag struct {
	Line     int    `json:"line"`
	Col      int    `json:"col"`
	EndLine  int    `json:"end_line"`
	EndCol   int    `json:"end_col"`
	Severity string `json:"severity"`
	Message  string `json:"message"`
}

type notebookHover struct {
	Symbol    string `json:"symbol"`
	Type      string `json:"type"`
	Signature string `json:"signature,omitempty"`
	Doc       string `json:"doc,omitempty"`
	Summary   string `json:"summary,omitempty"`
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
import builtins
import inspect
import io
import json
import os
import re
import rlcompleter
import shutil
import signal
import subprocess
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

class _StreamBuffer:
    def __init__(self, writer):
        self._writer = writer

    def write(self, b):
        if isinstance(b, (bytes, bytearray, memoryview)):
            text = bytes(b).decode("utf-8", errors="replace")
        else:
            text = str(b)
        if text:
            self._writer.write(text)
        return len(b)

    def flush(self):
        self._writer.flush()

    def isatty(self):
        return False

class _StreamWriter(io.TextIOBase):
    encoding = "utf-8"
    errors = "replace"

    def __init__(self, req_id, name):
        self.req_id = req_id
        self.name = name
        self.buffer = _StreamBuffer(self)

    def write(self, s):
        if s:
            _emit({"type": "stream", "id": self.req_id, "name": self.name, "text": str(s)})
        return len(s)

    def flush(self):
        pass

    def isatty(self):
        return False

class _DisabledStdin(io.TextIOBase):
    def read(self, size=-1):
        raise EOFError("input() is not supported in Ayaz notebooks yet")

    def readline(self, size=-1):
        raise EOFError("input() is not supported in Ayaz notebooks yet")

    def readlines(self, hint=-1):
        raise EOFError("input() is not supported in Ayaz notebooks yet")

    def isatty(self):
        return False

def _preprocess_magics(code):
    lines = code.splitlines(keepends=True)
    in_header = True
    cell_time = False
    out = []
    for line in lines:
        stripped = line.lstrip()
        leading = line[: len(line) - len(stripped)]
        if in_header:
            if not stripped or stripped.startswith("#"):
                out.append(line)
                continue
            if stripped.startswith("%%time") and (
                len(stripped) == len("%%time") or stripped[len("%%time")].isspace()
            ):
                cell_time = True
                eol = "\n" if line.endswith("\n") else ""
                out.append(f"{leading}# %%time{eol}")
                continue
            if stripped.startswith("%matplotlib") and (
                len(stripped) == len("%matplotlib") or stripped[len("%matplotlib")].isspace()
            ):
                out.append(f"{leading}# {stripped}")
                continue
            in_header = False
        if stripped.startswith("%timeit") and (
            len(stripped) == len("%timeit") or stripped[len("%timeit")].isspace()
        ):
            arg = stripped[len("%timeit"):].strip()
            eol = "\n" if line.endswith("\n") else ""
            if arg:
                out.append(f"{leading}_ayaz_timeit({arg!r}){eol}")
            else:
                out.append(f"{leading}# %timeit{eol}")
            continue
        if stripped.startswith("%time") and (
            len(stripped) == len("%time") or stripped[len("%time")].isspace()
        ):
            arg = stripped[len("%time"):].strip()
            eol = "\n" if line.endswith("\n") else ""
            if arg:
                out.append(f"{leading}_ayaz_time({arg!r}){eol}")
            else:
                out.append(f"{leading}# %time{eol}")
            continue
        if stripped.startswith("!") and not stripped.startswith("!="):
            cmd = stripped[1:].strip()
            eol = "\n" if line.endswith("\n") else ""
            if cmd:
                out.append(f"{leading}_ayaz_shell({cmd!r}){eol}")
            else:
                out.append(f"{leading}# !{eol}")
            continue
        out.append(line)
    return "".join(out), cell_time

_ns = {"__name__": "__main__", "__doc__": None}
_count = 0

def _ayaz_shell(cmd):
    proc = subprocess.run(cmd, shell=True, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    if proc.stdout:
        sys.stdout.write(proc.stdout)
    if proc.stderr:
        sys.stderr.write(proc.stderr)

def _ayaz_time(src):
    t0 = time.monotonic()
    try:
        tree = ast.parse(src, filename="<time>", mode="exec")
        last_expr = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last_expr = ast.Expression(tree.body.pop().value)
        if tree.body:
            exec(compile(tree, "<time>", "exec"), _ns)
        if last_expr is not None:
            res = eval(compile(last_expr, "<time>", "eval"), _ns)
            if res is not None:
                print(repr(res))
    finally:
        elapsed_ms = (time.monotonic() - t0) * 1000.0
        print(f"Wall time: {elapsed_ms:.2f} ms")

def _ayaz_timeit(src):
    compiled = compile(src, "<timeit>", "eval")
    max_loops = 100
    budget = 1.0
    times = []
    total = 0.0
    for _ in range(max_loops):
        t0 = time.perf_counter()
        eval(compiled, _ns)
        dt = time.perf_counter() - t0
        times.append(dt)
        total += dt
        if total >= budget:
            break
    mean_ms = (sum(times) / len(times)) * 1000.0 if times else 0.0
    print(f"{mean_ms:.4f} ms per loop (mean of {len(times)} loops)")

_ns["_ayaz_shell"] = _ayaz_shell
_ns["_ayaz_time"] = _ayaz_time
_ns["_ayaz_timeit"] = _ayaz_timeit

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
    old_in, old_out, old_err = sys.stdin, sys.stdout, sys.stderr
    sys.stdin = _DisabledStdin()
    sys.stdout = _StreamWriter(req_id, "stdout")
    sys.stderr = _StreamWriter(req_id, "stderr")
    status = "ok"
    cell_time = False
    try:
        code, cell_time = _preprocess_magics(code)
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
        if cell_time:
            elapsed_ms = (time.monotonic() - t0) * 1000.0
            try:
                sys.stdout.write(f"Wall time: {elapsed_ms:.2f} ms\n")
            except Exception:
                pass
        sys.stdin = old_in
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
        if "." not in token and len(items) < 64:
            for cand in re.findall(r"\b" + re.escape(token) + r"[A-Za-z0-9_]*", code):
                if cand != token and cand not in items:
                    items.append(cand)
                    if len(items) >= 64:
                        break
    _emit({"type": "completions", "id": req_id, "items": items})

def _check(req_id, code):
    diags = []
    try:
        ast.parse(code, filename="<cell>", mode="exec")
    except SyntaxError as exc:
        line = max(1, int(exc.lineno or 1))
        col = max(1, int(exc.offset or 1))
        end_line = max(line, int(getattr(exc, "end_lineno", None) or line))
        end_col = max(col + 1, int(getattr(exc, "end_offset", None) or (col + 1)))
        diags.append({
            "line": line,
            "col": col,
            "end_line": end_line,
            "end_col": end_col,
            "severity": "error",
            "message": exc.msg or "Syntax error",
        })
    _emit({"type": "diagnostics", "id": req_id, "diagnostics": diags})

def _resolve_symbol(expr):
    parts = [p for p in expr.split(".") if p]
    if not parts:
        return None, False
    head = parts[0]
    if head in _ns:
        obj = _ns[head]
    elif hasattr(builtins, head):
        obj = getattr(builtins, head)
    else:
        return None, False
    for part in parts[1:]:
        try:
            obj = inspect.getattr_static(obj, part)
        except AttributeError:
            return None, False
    return obj, True

def _hover(req_id, code, cursor):
    prefix = code[:cursor]
    suffix = code[cursor:]
    start = len(prefix)
    while start > 0 and (prefix[start - 1].isalnum() or prefix[start - 1] in "._"):
        start -= 1
    end = 0
    while end < len(suffix) and (suffix[end].isalnum() or suffix[end] == "_"):
        end += 1
    sym = (prefix[start:] + suffix[:end]).strip(".")
    if not sym:
        _emit({"type": "hover", "id": req_id, "hover": None})
        return
    obj, ok = _resolve_symbol(sym)
    if not ok:
        _emit({"type": "hover", "id": req_id, "hover": None})
        return
    tname = type(obj).__name__
    sig = ""
    if callable(obj):
        try:
            sig = f"{sym}{inspect.signature(obj)}"
        except Exception:
            sig = f"{sym}(...)"
    summary = ""
    if hasattr(obj, "shape") and hasattr(obj, "dtype"):
        summary = f"shape={getattr(obj, 'shape')} dtype={getattr(obj, 'dtype')}"
    elif not callable(obj) and not isinstance(obj, types.ModuleType):
        try:
            r = repr(obj)
            summary = r if len(r) <= 120 else r[:117] + "..."
        except Exception:
            pass
    doc = ""
    try:
        raw_doc = inspect.getdoc(obj) or ""
        if raw_doc:
            lines = [ln for ln in raw_doc.splitlines()[:8]]
            doc = "\n".join(lines)
    except Exception:
        pass
    _emit({
        "type": "hover",
        "id": req_id,
        "hover": {
            "symbol": sym,
            "type": tname,
            "signature": sig,
            "summary": summary,
            "doc": doc,
        },
    })

def _find_formatter(tool):
    exe_dir = os.path.dirname(sys.executable)
    candidates = [os.path.join(exe_dir, tool)]
    if sys.platform == "win32":
        candidates.append(os.path.join(exe_dir, tool + ".exe"))
    for cand in candidates:
        if os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return shutil.which(tool)

def _format_code(req_id, code):
    # Try ruff or black in the current Python environment / PATH first.
    for tool, args in [
        ("ruff", ["format", "--stdin-filename", "cell.py", "-"]),
        ("black", ["-q", "-"]),
    ]:
        exe = _find_formatter(tool)
        if exe:
            try:
                proc = subprocess.run(
                    [exe] + args,
                    input=code,
                    text=True,
                    capture_output=True,
                    timeout=3,
                )
                if proc.returncode == 0:
                    _emit({"type": "formatted", "id": req_id, "formatted": proc.stdout, "formatter": tool})
                    return
            except Exception:
                pass
    # Stdlib fallback: trim trailing whitespace and normalize trailing newline without breaking syntax.
    try:
        ast.parse(code, filename="<cell>", mode="exec")
    except SyntaxError as exc:
        _emit({"type": "formatted", "id": req_id, "formatted": "", "formatter": "", "message": f"Syntax error on line {exc.lineno}: {exc.msg}"})
        return
    cleaned_lines = [line.rstrip() for line in code.replace("\r\n", "\n").split("\n")]
    while cleaned_lines and cleaned_lines[-1] == "":
        cleaned_lines.pop()
    formatted = "\n".join(cleaned_lines)
    _emit({"type": "formatted", "id": req_id, "formatted": formatted, "formatter": "builtin"})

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
    elif cmd == "check":
        _check(req_id, req.get("code", ""))
    elif cmd == "hover":
        _hover(req_id, req.get("code", ""), int(req.get("cursor", 0)))
    elif cmd == "format":
        _format_code(req_id, req.get("code", ""))
`

// Lightweight stateless driver for check/format while the main kernel is busy or not yet started.
const notebookStatelessDriver = `
import ast
import json
import os
import shutil
import subprocess
import sys

def _check(req_id, code):
    diags = []
    try:
        ast.parse(code, filename="<cell>", mode="exec")
    except SyntaxError as exc:
        line = max(1, int(exc.lineno or 1))
        col = max(1, int(exc.offset or 1))
        end_line = max(line, int(getattr(exc, "end_lineno", None) or line))
        end_col = max(col + 1, int(getattr(exc, "end_offset", None) or (col + 1)))
        diags.append({
            "line": line,
            "col": col,
            "end_line": end_line,
            "end_col": end_col,
            "severity": "error",
            "message": exc.msg or "Syntax error",
        })
    return {"type": "diagnostics", "id": req_id, "diagnostics": diags}

def _find_formatter(tool):
    exe_dir = os.path.dirname(sys.executable)
    candidates = [os.path.join(exe_dir, tool)]
    if sys.platform == "win32":
        candidates.append(os.path.join(exe_dir, tool + ".exe"))
    for cand in candidates:
        if os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return shutil.which(tool)

def _format_code(req_id, code):
    for tool, args in [
        ("ruff", ["format", "--stdin-filename", "cell.py", "-"]),
        ("black", ["-q", "-"]),
    ]:
        exe = _find_formatter(tool)
        if exe:
            try:
                proc = subprocess.run(
                    [exe] + args,
                    input=code,
                    text=True,
                    capture_output=True,
                    timeout=3,
                )
                if proc.returncode == 0:
                    return {"type": "formatted", "id": req_id, "formatted": proc.stdout, "formatter": tool}
            except Exception:
                pass
    try:
        ast.parse(code, filename="<cell>", mode="exec")
    except SyntaxError as exc:
        return {"type": "formatted", "id": req_id, "formatted": "", "formatter": "", "message": f"Syntax error on line {exc.lineno}: {exc.msg}"}
    cleaned_lines = [line.rstrip() for line in code.replace("\r\n", "\n").split("\n")]
    while cleaned_lines and cleaned_lines[-1] == "":
        cleaned_lines.pop()
    formatted = "\n".join(cleaned_lines)
    return {"type": "formatted", "id": req_id, "formatted": formatted, "formatter": "builtin"}

req = json.loads(sys.stdin.read())
cmd = req.get("cmd")
req_id = req.get("id", "")
code = req.get("code", "")
if cmd == "check":
    out = _check(req_id, code)
elif cmd == "format":
    out = _format_code(req_id, code)
else:
    out = {"type": "kernel_error", "id": req_id, "message": f"unsupported stateless cmd: {cmd}"}
sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
sys.stdout.flush()
`

func runStatelessNotebookHelper(pythonPath, workDir string, req notebookRequest, emit func(notebookFrame)) {
	payload, err := json.Marshal(req)
	if err != nil {
		emit(notebookFrame{Type: "kernel_error", ID: req.ID, Message: err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, pythonPath, "-u", "-c", notebookStatelessDriver)
	proc.SetHideWindow(cmd)
	proc.SetGroup(cmd)
	cmd.Cancel = func() error { return proc.Kill(cmd) }
	cmd.WaitDelay = 500 * time.Millisecond
	cmd.Dir = workDir
	cmd.Env = append(os.Environ(), "PYTHONUNBUFFERED=1", "PYTHONDONTWRITEBYTECODE=1")
	cmd.Stdin = bytes.NewReader(payload)
	out, err := cmd.Output()
	if err != nil {
		emit(notebookFrame{Type: "kernel_error", ID: req.ID, Message: err.Error()})
		return
	}
	var f notebookFrame
	if err := json.Unmarshal(bytes.TrimSpace(out), &f); err != nil {
		emit(notebookFrame{Type: "kernel_error", ID: req.ID, Message: err.Error()})
		return
	}
	emit(f)
}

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
	if parent := filepath.Dir(root); parent != root {
		add("../.venv (Python)", filepath.Join(parent, ".venv", sub))
	}
	if venv := os.Getenv("VIRTUAL_ENV"); venv != "" {
		add(fmt.Sprintf("%s (VIRTUAL_ENV)", filepath.Base(venv)), filepath.Join(venv, sub))
	}
	if conda := os.Getenv("CONDA_PREFIX"); conda != "" {
		add(fmt.Sprintf("%s (CONDA_PREFIX)", filepath.Base(conda)), filepath.Join(conda, sub))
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
	}
	if len(kernels) > 0 {
		return kernels[0].Path
	}
	return ""
}

type notebookWorker struct {
	cmd   *exec.Cmd
	group *proc.Group
	stdin io.WriteCloser
	mu    sync.Mutex
}

func (w *notebookWorker) send(req notebookRequest) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.stdin == nil {
		return io.ErrClosedPipe
	}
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
	if runtime.GOOS != "windows" {
		if pg, err := os.FindProcess(-cmd.Process.Pid); err == nil {
			if err := pg.Signal(os.Interrupt); err == nil {
				return
			}
		}
	}
	_ = cmd.Process.Signal(os.Interrupt)
}

func (w *notebookWorker) stop() {
	w.mu.Lock()
	cmd := w.cmd
	group := w.group
	stdin := w.stdin
	w.cmd = nil
	w.group = nil
	w.stdin = nil
	w.mu.Unlock()
	if stdin != nil {
		_ = stdin.Close()
	}
	if cmd != nil && cmd.Process != nil {
		proc.End(cmd, 500*time.Millisecond)
		if runtime.GOOS == "windows" && group != nil {
			_ = group.Kill()
		}
	}
	if group != nil {
		group.Release()
	}
}

func startNotebookWorker(pythonPath, workDir string, emit func(notebookFrame)) (*notebookWorker, error) {
	cmd := exec.Command(pythonPath, "-u", "-c", notebookPythonDriver)
	proc.SetHideWindow(cmd)
	proc.SetGroup(cmd)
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
		_ = stdin.Close()
		_ = stdout.Close()
		_ = stderr.Close()
		return nil, err
	}
	w := &notebookWorker{cmd: cmd, group: proc.NewGroup(cmd), stdin: stdin}
	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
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
		if err := sc.Err(); err != nil {
			emit(notebookFrame{Type: "kernel_error", Message: fmt.Sprintf("kernel stdout error: %v", err)})
			emit(notebookFrame{Type: "worker_exited", Status: "error"})
			return
		}
		emit(notebookFrame{Type: "worker_exited"})
	}()
	go func() {
		sc := bufio.NewScanner(stderr)
		sc.Buffer(make([]byte, 0, 16*1024), 1*1024*1024)
		for sc.Scan() {
			line := sc.Text()
			if strings.TrimSpace(line) != "" {
				emit(notebookFrame{Type: "kernel_error", Message: line})
			}
		}
		if err := sc.Err(); err != nil {
			emit(notebookFrame{Type: "kernel_error", Message: fmt.Sprintf("kernel stderr error: %v", err)})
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
		if resolved, err := ws.Resolve(open.Path); err == nil && resolved != ws.Root {
			dir := filepath.Dir(resolved)
			if info, err := os.Stat(dir); err == nil && info.IsDir() {
				workDir = dir
			}
		}
	}

	var sendMu sync.Mutex
	var workerGen atomic.Uint64
	emit := func(f notebookFrame) {
		sendMu.Lock()
		defer sendMu.Unlock()
		_ = c.SendJSON(f)
	}
	emitForGen := func(gen uint64, f notebookFrame) {
		sendMu.Lock()
		defer sendMu.Unlock()
		if workerGen.Load() != gen {
			return
		}
		_ = c.SendJSON(f)
	}

	kernels := DiscoverNotebookKernels(ws.Root)
	selected := resolveNotebookPython(kernels, open.Python)
	emit(notebookFrame{Type: "ready", Kernels: kernels, Selected: selected})

	var workerMu sync.Mutex
	var worker *notebookWorker
	var busy atomic.Bool
	defer func() {
		workerGen.Add(1)
		busy.Store(false)
		workerMu.Lock()
		w := worker
		worker = nil
		workerMu.Unlock()
		if w != nil {
			w.stop()
		}
	}()

	getWorker := func() *notebookWorker {
		workerMu.Lock()
		defer workerMu.Unlock()
		return worker
	}
	clearWorker := func(target *notebookWorker) *notebookWorker {
		workerMu.Lock()
		defer workerMu.Unlock()
		w := worker
		if target == nil || w == target {
			worker = nil
		}
		return w
	}

	ensureWorker := func() (*notebookWorker, error) {
		workerMu.Lock()
		if worker != nil {
			w := worker
			workerMu.Unlock()
			return w, nil
		}
		workerMu.Unlock()
		if selected == "" {
			return nil, fmt.Errorf("no Python interpreter found")
		}
		gen := workerGen.Add(1)
		workerEmit := func(f notebookFrame) {
			var exited *notebookWorker
			workerMu.Lock()
			if workerGen.Load() != gen {
				workerMu.Unlock()
				return
			}
			if f.Type == "done" || f.Type == "worker_exited" {
				busy.Store(false)
			}
			if f.Type == "worker_exited" {
				exited = worker
				worker = nil
			}
			workerMu.Unlock()
			if exited != nil {
				go exited.stop()
			}
			emitForGen(gen, f)
		}
		w, err := startNotebookWorker(selected, workDir, workerEmit)
		if err != nil {
			return nil, err
		}
		workerMu.Lock()
		worker = w
		workerMu.Unlock()
		return w, nil
	}

	for {
		var req notebookRequest
		if err := c.ReceiveJSON(&req); err != nil {
			return
		}
		switch req.Cmd {
		case "interrupt":
			if w := getWorker(); w != nil {
				w.interrupt()
			}
		case "restart":
			workerGen.Add(1)
			busy.Store(false)
			if w := clearWorker(nil); w != nil {
				w.stop()
			}
			emit(notebookFrame{Type: "restarted"})
		case "select":
			next := resolveNotebookPython(kernels, req.Python)
			if next == "" {
				emit(notebookFrame{Type: "kernel_error", Message: "Python interpreter not found"})
				continue
			}
			selected = next
			workerGen.Add(1)
			busy.Store(false)
			if w := clearWorker(nil); w != nil {
				w.stop()
			}
			emit(notebookFrame{Type: "ready", Kernels: kernels, Selected: selected})
		case "check", "format":
			w := getWorker()
			if busy.Load() || w == nil {
				if selected == "" {
					emit(notebookFrame{Type: "kernel_error", Message: "no Python interpreter found"})
					continue
				}
				go runStatelessNotebookHelper(selected, workDir, req, emit)
				continue
			}
			if err := w.send(req); err != nil {
				workerGen.Add(1)
				busy.Store(false)
				clearWorker(w)
				w.stop()
				emit(notebookFrame{Type: "kernel_error", Message: err.Error()})
			}
		case "exec", "vars", "complete", "hover":
			w, err := ensureWorker()
			if err != nil {
				emit(notebookFrame{Type: "kernel_error", Message: err.Error()})
				if req.Cmd == "exec" {
					emit(notebookFrame{Type: "done", ID: req.ID, Status: "error"})
				}
				continue
			}
			if req.Cmd == "exec" {
				busy.Store(true)
			}
			if err := w.send(req); err != nil {
				workerGen.Add(1)
				busy.Store(false)
				clearWorker(w)
				w.stop()
				emit(notebookFrame{Type: "kernel_error", Message: err.Error()})
				if req.Cmd == "exec" {
					emit(notebookFrame{Type: "done", ID: req.ID, Status: "error"})
				}
			}
		}
	}
}
