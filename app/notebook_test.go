package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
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
	select {
	case <-compCh:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for completions")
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
