package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

const formatTimeout = 3 * time.Second

var defaultFormatters = map[string]string{
	"c":   "clang-format --assume-filename=${file}",
	"h":   "clang-format --assume-filename=${file}",
	"cc":  "clang-format --assume-filename=${file}",
	"cpp": "clang-format --assume-filename=${file}",
	"cxx": "clang-format --assume-filename=${file}",
	"hh":  "clang-format --assume-filename=${file}",
	"hpp": "clang-format --assume-filename=${file}",
	"hxx": "clang-format --assume-filename=${file}",
	// zsh is left out on purpose: shfmt does not parse it
	"sh":   "shfmt",
	"bash": "shfmt",
	"py":   "ruff format --stdin-filename ${file} -",
	"pyi":  "ruff format --stdin-filename ${file} -",
	"lua":  "stylua -",
}

// Format resolves the external formatter for path (settings.json, language pack or built-in default),
// runs it with content on stdin in the workspace root, and returns the formatted stdout.
func (s *WorkspaceService) Format(ws, relPath, content string) (string, error) {
	w, err := s.reg.Get(ws)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(relPath) == "" {
		return "", errors.New("path is empty")
	}
	fullPath, err := w.Resolve(relPath)
	if err != nil {
		return "", err
	}
	text, _ := readConfig("settings.json")
	command := resolveFormatter(relPath, text, languagePacks())
	return runFormatter(w.Root, fullPath, command, content, formatTimeout)
}

func resolveFormatter(relPath, settingsText string, packs []languagePack) string {
	base := path.Base(strings.ReplaceAll(relPath, "\\", "/"))
	ext := ""
	if dot := strings.LastIndex(base, "."); dot > 0 {
		ext = strings.ToLower(base[dot+1:])
	}
	cmd, builtin := defaultFormatters[ext]
	fromPack := false
	for _, p := range packs {
		if p.Formatter != nil && slices.Contains(p.Extensions, ext) {
			cmd, fromPack = p.Formatter.Command, true
			break
		}
	}
	if strings.TrimSpace(settingsText) == "" {
		return cmd
	}
	var cfg struct {
		Formatter *string `json:"formatter"`
		Languages map[string]struct {
			Formatter *string `json:"formatter"`
		} `json:"languages"`
	}
	if err := json.Unmarshal([]byte(stripJSONC(settingsText)), &cfg); err != nil {
		return cmd
	}
	// A language pack or a built-in default beats the global formatter; only extensions without either take it.
	if cfg.Formatter != nil && !fromPack && !builtin {
		cmd = *cfg.Formatter
	}
	for k, lang := range cfg.Languages {
		if strings.ToLower(k) == ext && lang.Formatter != nil {
			cmd = *lang.Formatter
		}
	}
	return cmd
}

func runFormatter(dir, filePath, command, content string, timeout time.Duration) (string, error) {
	return runFormatterWithShell(dir, filePath, proc.Shell(), command, content, timeout)
}

func runFormatterWithShell(dir, filePath, shell, command, content string, timeout time.Duration) (string, error) {
	command = strings.TrimSpace(command)
	if command == "" {
		return "", errors.New("formatter command is empty")
	}
	deadline := time.Now().Add(timeout)
	ctx, cancel := context.WithDeadline(context.Background(), deadline)
	defer cancel()

	expanded, envVar := expandFormatCommand(command)
	checkCmd := stripLeadingEnv(expanded)
	found, err := proc.AvailableContext(ctx, dir, shell, checkCmd)
	if err != nil {
		return "", errors.New("formatter timed out")
	}
	if !found {
		return "", errors.New("formatter not found: " + proc.ProgramOf(checkCmd))
	}
	remaining := time.Until(deadline)
	if remaining <= 0 {
		return "", errors.New("formatter timed out")
	}
	cmd := proc.ShellCommand(shell, expanded)
	cmd.Dir = dir
	if envVar {
		cmd.Env = append(os.Environ(), "AYAZ_FILE="+filePath)
	}
	cmd.Stdin = strings.NewReader(content)
	var out, errOut bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errOut
	if err := cmd.Start(); err != nil {
		return "", err
	}
	timer := time.AfterFunc(remaining, func() { _ = proc.Kill(cmd) })
	err = cmd.Wait()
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
	// a formatter that exits 0 without output would empty the file
	if strings.TrimSpace(out.String()) == "" && strings.TrimSpace(content) != "" {
		return "", errors.New("formatter returned nothing")
	}
	return out.String(), nil
}

// stripLeadingEnv skips leading shell VAR=value assignments so proc.Available checks the actual command binary.
func stripLeadingEnv(command string) string {
	s := strings.TrimSpace(command)
	for len(s) > 0 {
		i := 0
		var quote byte
		eq := -1
		for i < len(s) {
			c := s[i]
			if c == '\\' && quote != '\'' && i+1 < len(s) {
				i += 2
				continue
			}
			if (c == '"' || c == '\'') && (quote == 0 || quote == c) {
				if quote == 0 {
					quote = c
				} else {
					quote = 0
				}
				i++
				continue
			}
			if quote == 0 && (c == ' ' || c == '\t') {
				break
			}
			if quote == 0 && eq == -1 && c == '=' {
				eq = i
			}
			i++
		}
		if eq <= 0 || !isShellVarName(s[:eq]) {
			return s
		}
		s = strings.TrimSpace(s[i:])
	}
	return s
}

func isShellVarName(name string) bool {
	for i := 0; i < len(name); i++ {
		c := name[i]
		valid := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || (i > 0 && c >= '0' && c <= '9')
		if !valid {
			return false
		}
	}
	return len(name) > 0
}

// expandFormatCommand replaces ${file} with a shell env reference ($AYAZ_FILE / %AYAZ_FILE%)
// so special characters ($(...), quotes, spaces) in file paths cannot inject into the shell command.
func expandFormatCommand(command string) (string, bool) {
	if !strings.Contains(command, "${file}") {
		return command, false
	}
	const placeholder = "${file}"
	envName := "$AYAZ_FILE"
	if runtime.GOOS == "windows" {
		envName = "%AYAZ_FILE%"
	}
	var out strings.Builder
	out.Grow(len(command) + 8)
	var quote byte
	for i := 0; i < len(command); {
		c := command[i]
		if c == '\\' && quote != '\'' && i+1 < len(command) {
			out.WriteString(command[i : i+2])
			i += 2
			continue
		}
		if (c == '"' || c == '\'') && (quote == 0 || quote == c) {
			if quote == 0 && c == '\'' && strings.HasPrefix(command[i:], "'"+placeholder+"'") && runtime.GOOS != "windows" {
				out.WriteString(`"` + envName + `"`)
				i += len(placeholder) + 2
				continue
			}
			if quote == 0 {
				quote = c
			} else {
				quote = 0
			}
			out.WriteByte(c)
			i++
			continue
		}
		if strings.HasPrefix(command[i:], placeholder) {
			switch quote {
			case '"':
				out.WriteString(envName)
			case '\'':
				if runtime.GOOS == "windows" {
					out.WriteString(`"` + envName + `"`)
				} else {
					out.WriteString(`'"` + envName + `"'`)
				}
			default:
				out.WriteString(`"` + envName + `"`)
			}
			i += len(placeholder)
			continue
		}
		out.WriteByte(c)
		i++
	}
	return out.String(), true
}
