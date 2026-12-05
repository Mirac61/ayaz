package app

import (
	"bytes"
	"errors"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

const formatTimeout = 3 * time.Second

// Format runs an external formatter command with content on stdin and returns the formatted stdout.
// The command runs in the workspace root; ${file} is replaced with the shell-quoted file path.
func (s *WorkspaceService) Format(ws, path, command, content string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	fullPath := path
	if path != "" && !filepath.IsAbs(path) {
		fullPath = filepath.Join(w.Root, filepath.FromSlash(path))
	}
	return runFormatter(w.Root, fullPath, command, content, formatTimeout)
}

func runFormatter(dir, filePath, command, content string, timeout time.Duration) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", errors.New("formatter command is empty")
	}
	expanded := expandFormatCommand(command, filePath)
	shell := proc.Shell()
	if !proc.Available(dir, shell, expanded) {
		return "", errors.New("formatter not found: " + proc.ProgramOf(expanded))
	}
	cmd := proc.Command(shell, expanded)
	cmd.Dir = dir
	cmd.Stdin = strings.NewReader(content)
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if err := cmd.Start(); err != nil {
		return "", err
	}
	timer := time.AfterFunc(timeout, func() { _ = proc.Kill(cmd) })
	err := cmd.Wait()
	if !timer.Stop() {
		return "", errors.New("formatter timed out")
	}
	if err != nil {
		msg := strings.TrimSpace(errOut.String())
		if msg == "" {
			msg = err.Error()
		}
		return "", errors.New("formatter failed: " + msg)
	}
	return out.String(), nil
}

// expandFormatCommand replaces ${file} with a shell-quoted path.
// Handles bare ${file}, "${file}", and '${file}' so callers don't double-quote.
func expandFormatCommand(command, filePath string) string {
	if !strings.Contains(command, "${file}") {
		return command
	}
	quoted := quoteFormatPath(filePath)
	s := strings.ReplaceAll(command, `"${file}"`, quoted)
	s = strings.ReplaceAll(s, `'${file}'`, quoted)
	return strings.ReplaceAll(s, `${file}`, quoted)
}

func quoteFormatPath(p string) string {
	if runtime.GOOS == "windows" {
		return `"` + strings.ReplaceAll(p, `"`, `\"`) + `"`
	}
	return "'" + strings.ReplaceAll(p, "'", `'\''`) + "'"
}
