package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestDiscoverNotebookKernelsFindsVenv(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join("bin", "python")
	if runtime.GOOS == "windows" {
		sub = filepath.Join("Scripts", "python.exe")
	}
	py := filepath.Join(dir, ".venv", sub)
	if err := os.MkdirAll(filepath.Dir(py), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(py, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	kernels := DiscoverNotebookKernels(dir)
	if len(kernels) == 0 {
		t.Fatal("expected at least one kernel")
	}
	if kernels[0].Path != py {
		t.Fatalf("expected venv python %q first, got %q", py, kernels[0].Path)
	}
}

func TestNotebookWorkerExecStateAndVars(t *testing.T) {
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	var mu sync.Mutex
	var frames []notebookFrame
	done := make(chan string, 4)
	varsCh := make(chan []notebookVar, 1)
	compCh := make(chan []string, 1)

	w, err := startNotebookWorker(py, t.TempDir(), func(f notebookFrame) {
		mu.Lock()
		frames = append(frames, f)
		mu.Unlock()
		switch f.Type {
		case "done":
			done <- f.ID
		case "vars":
			varsCh <- f.Vars
		case "completions":
			compCh <- f.Items
		}
	})
	if err != nil {
		t.Fatalf("startNotebookWorker: %v", err)
	}
	defer w.stop()

	if err := w.send(notebookRequest{Cmd: "exec", ID: "1", Code: "x = 21\nprint('hi')"}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cell 1")
	}

	if err := w.send(notebookRequest{Cmd: "exec", ID: "2", Code: "x * 2"}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cell 2")
	}

	if err := w.send(notebookRequest{Cmd: "vars", ID: "v1"}); err != nil {
		t.Fatal(err)
	}
	var vars []notebookVar
	select {
	case vars = <-varsCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for vars")
	}
	foundX := false
	for _, v := range vars {
		if v.Name == "x" && v.Type == "int" && v.Repr == "21" {
			foundX = true
		}
	}
	if !foundX {
		t.Fatalf("expected variable x=21 in %+v", vars)
	}

	if err := w.send(notebookRequest{Cmd: "complete", ID: "c1", Code: "my_var = 1\nmy_", Cursor: 14}); err != nil {
		t.Fatal(err)
	}
	var comps []string
	select {
	case comps = <-compCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for completions")
	}
	foundComp := false
	for _, item := range comps {
		if item == "my_var" {
			foundComp = true
		}
	}
	if !foundComp {
		t.Fatalf("expected completion %q in %+v", "my_var", comps)
	}

	mu.Lock()
	defer mu.Unlock()
	var sawStream, sawResult bool
	for _, f := range frames {
		if f.Type == "stream" && f.ID == "1" && f.Name == "stdout" && f.Text == "hi" {
			sawStream = true
		}
		if f.Type == "output" && f.ID == "2" {
			if m, ok := f.Output.(map[string]any); ok {
				if data, ok := m["data"].(map[string]any); ok && data["text/plain"] == "42" {
					sawResult = true
				}
			}
		}
	}
	if !sawStream {
		t.Fatalf("did not see stdout 'hi' in frames: %+v", frames)
	}
	if !sawResult {
		t.Fatalf("did not see execute_result '42' in frames: %+v", frames)
	}
}

func TestNotebookWorkerCheckHoverAndFormat(t *testing.T) {
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	done := make(chan string, 4)
	diagCh := make(chan []notebookDiag, 1)
	hoverCh := make(chan *notebookHover, 1)
	fmtCh := make(chan notebookFrame, 1)

	w, err := startNotebookWorker(py, t.TempDir(), func(f notebookFrame) {
		switch f.Type {
		case "done":
			done <- f.ID
		case "diagnostics":
			diagCh <- f.Diagnostics
		case "hover":
			hoverCh <- f.Hover
		case "formatted":
			fmtCh <- f
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer w.stop()

	// Seed a variable for hover inspection.
	if err := w.send(notebookRequest{Cmd: "exec", ID: "e1", Code: "answer = 42"}); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for exec")
	}

	// Syntax diagnostic check.
	if err := w.send(notebookRequest{Cmd: "check", ID: "d1", Code: "def broken(:\n  pass"}); err != nil {
		t.Fatal(err)
	}
	select {
	case diags := <-diagCh:
		if len(diags) != 1 || diags[0].Line != 1 {
			t.Fatalf("expected 1 syntax diag on line 1, got %+v", diags)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for diagnostics")
	}

	// Hover inspection.
	if err := w.send(notebookRequest{Cmd: "hover", ID: "h1", Code: "answer + 1", Cursor: 2}); err != nil {
		t.Fatal(err)
	}
	select {
	case h := <-hoverCh:
		if h == nil || h.Symbol != "answer" || h.Type != "int" || h.Summary != "42" {
			t.Fatalf("unexpected hover result: %+v", h)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for hover")
	}

	// Format check (ruff/black if installed, else builtin whitespace cleanup).
	if err := w.send(notebookRequest{Cmd: "format", ID: "f1", Code: "x = 1   \n\n\n"}); err != nil {
		t.Fatal(err)
	}
	select {
	case fm := <-fmtCh:
		if fm.Formatter == "" || fm.Formatted != "x = 1" {
			t.Fatalf("unexpected format result: %+v", fm)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for format")
	}
}

func TestResolveNotebookPythonRejectsArbitraryPath(t *testing.T) {
	dir := t.TempDir()
	evil := filepath.Join(dir, "evil-python")
	if err := os.WriteFile(evil, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	kernels := []NotebookKernel{
		{ID: "/usr/bin/python3", Label: "python3", Path: "/usr/bin/python3"},
	}
	got := resolveNotebookPython(kernels, evil)
	if got != "/usr/bin/python3" {
		t.Fatalf("expected fallback to discovered kernel, got %q", got)
	}
	if empty := resolveNotebookPython(nil, evil); empty != "" {
		t.Fatalf("expected empty string with no kernels, got %q", empty)
	}
}

func TestNotebookWorkerInputMagicsAndStaticHover(t *testing.T) {
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	var mu sync.Mutex
	var errors []notebookFrame
	done := make(chan notebookFrame, 8)
	hoverCh := make(chan *notebookHover, 1)

	w, err := startNotebookWorker(py, t.TempDir(), func(f notebookFrame) {
		switch f.Type {
		case "error":
			mu.Lock()
			errors = append(errors, f)
			mu.Unlock()
		case "done":
			done <- f
		case "hover":
			hoverCh <- f.Hover
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer w.stop()

	// input() must raise EOFError without corrupting the JSON protocol.
	if err := w.send(notebookRequest{Cmd: "exec", ID: "in1", Code: "input('name? ')"}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.ID != "in1" || f.Status != "error" {
			t.Fatalf("expected error status for input(), got %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for input() cell")
	}
	mu.Lock()
	sawEOF := false
	for _, e := range errors {
		if e.ID == "in1" && e.Ename == "EOFError" {
			sawEOF = true
		}
	}
	mu.Unlock()
	if !sawEOF {
		t.Fatalf("expected EOFError for input(), got errors: %+v", errors)
	}

	// %matplotlib inline must execute cleanly without SyntaxError and keep worker alive.
	if err := w.send(notebookRequest{Cmd: "exec", ID: "m1", Code: "%matplotlib inline\nval = 123"}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.ID != "m1" || f.Status != "ok" {
			t.Fatalf("expected ok status for %%matplotlib inline cell, got %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for matplotlib magic cell")
	}

	// Hover on a @property must NOT execute its getter.
	setup := `
called = False
class Demo:
    @property
    def boom(self):
        global called
        called = True
        raise RuntimeError("getter ran")
obj = Demo()
`
	if err := w.send(notebookRequest{Cmd: "exec", ID: "p1", Code: setup}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.Status != "ok" {
			t.Fatalf("expected ok status for setup cell, got %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for property setup cell")
	}

	if err := w.send(notebookRequest{Cmd: "hover", ID: "h1", Code: "obj.boom", Cursor: 6}); err != nil {
		t.Fatal(err)
	}
	select {
	case h := <-hoverCh:
		if h == nil || h.Symbol != "obj.boom" || h.Type != "property" {
			t.Fatalf("unexpected hover result for property: %+v", h)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for property hover")
	}

	if err := w.send(notebookRequest{Cmd: "exec", ID: "p2", Code: "assert not called"}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.Status != "ok" {
			t.Fatalf("property getter should not have executed on hover: %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for property assertion cell")
	}
}

func TestNotebookWorkerMagicsTimeAndShell(t *testing.T) {
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	var mu sync.Mutex
	var streams []notebookFrame
	done := make(chan notebookFrame, 4)

	w, err := startNotebookWorker(py, t.TempDir(), func(f notebookFrame) {
		switch f.Type {
		case "stream":
			mu.Lock()
			streams = append(streams, f)
			mu.Unlock()
		case "done":
			done <- f
		}
	})
	if err != nil {
		t.Fatalf("startNotebookWorker: %v", err)
	}
	defer w.stop()

	// %%time prints Wall time:
	if err := w.send(notebookRequest{Cmd: "exec", ID: "t1", Code: "%%time\nx = sum(range(100))"}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.ID != "t1" || f.Status != "ok" {
			t.Fatalf("expected ok status for %%%%time cell, got %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for cell-time magic")
	}

	// !echo hello streams hello
	if err := w.send(notebookRequest{Cmd: "exec", ID: "s1", Code: "!echo hello"}); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-done:
		if f.ID != "s1" || f.Status != "ok" {
			t.Fatalf("expected ok status for !echo cell, got %+v", f)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for !echo cell")
	}

	mu.Lock()
	defer mu.Unlock()
	var sawWallTime, sawHello bool
	for _, f := range streams {
		if f.ID == "t1" && f.Name == "stdout" && strings.Contains(f.Text, "Wall time:") {
			sawWallTime = true
		}
		if f.ID == "s1" && f.Name == "stdout" && strings.Contains(f.Text, "hello") {
			sawHello = true
		}
	}
	if !sawWallTime {
		t.Fatalf("expected stdout containing 'Wall time:' for %%%%time, got streams: %+v", streams)
	}
	if !sawHello {
		t.Fatalf("expected stdout containing 'hello' for !echo hello, got streams: %+v", streams)
	}
}

func TestNotebookStatelessHelperCheck(t *testing.T) {
	py, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not installed")
	}
	frameCh := make(chan notebookFrame, 1)
	go runStatelessNotebookHelper(
		py,
		t.TempDir(),
		notebookRequest{Cmd: "check", ID: "sc1", Code: "def broken(:\n  pass"},
		func(f notebookFrame) { frameCh <- f },
	)
	select {
	case f := <-frameCh:
		if f.Type != "diagnostics" || f.ID != "sc1" {
			t.Fatalf("unexpected frame from stateless check: %+v", f)
		}
		if len(f.Diagnostics) != 1 || f.Diagnostics[0].Line != 1 || f.Diagnostics[0].Severity != "error" {
			t.Fatalf("expected 1 syntax error diagnostic on line 1, got %+v", f.Diagnostics)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for stateless check")
	}
}
