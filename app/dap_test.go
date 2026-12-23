package app

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestGdbProgramOK(t *testing.T) {
	for _, path := range []string{"riscv64-elf-gdb", "/opt/x/arm-none-eabi-gdb", "gdb-multiarch", "gdb.exe", "my-gdb"} {
		if !gdbProgramOK(path) {
			t.Errorf("gdbProgramOK(%q) = false", path)
		}
	}
	for _, path := range []string{"", "bash", "gdb; rm -rf x", "gdb$(id)", "/usr/bin/python3", `C:\%X%\gdb.exe`, `/a"b/gdb`} {
		if gdbProgramOK(path) {
			t.Errorf("gdbProgramOK(%q) = true", path)
		}
	}
}

func TestServerProgramOK(t *testing.T) {
	for _, path := range []string{"openocd", "/opt/homebrew/bin/openocd", "qemu-system-riscv32", "JLinkGDBServer", "pyocd"} {
		if !serverProgramOK(path) {
			t.Errorf("serverProgramOK(%q) = false", path)
		}
	}
	for _, path := range []string{"", "sh", "python3", "openocd; rm -rf x", "qemu-system"} {
		if serverProgramOK(path) {
			t.Errorf("serverProgramOK(%q) = true", path)
		}
	}
}

func TestQuoteProgram(t *testing.T) {
	want := "'/opt/my gdb/gdb'"
	if runtime.GOOS == "windows" {
		want = `"/opt/my gdb/gdb"`
	}
	if got := quoteProgram("/opt/my gdb/gdb"); got != want {
		t.Fatalf("quoteProgram = %q; want %q", got, want)
	}
}

func TestGdbDapOK(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake GDB is a POSIX sh script")
	}
	dir := t.TempDir()
	write := func(name, body string) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
		return path
	}
	if !gdbDapOK("/bin/sh", write("gdb-python", "#!/bin/sh\nprintf '1\\n'\n")) {
		t.Error("GDB with Python was rejected")
	}
	if gdbDapOK("/bin/sh", write("gdb-no-python", "#!/bin/sh\nexit 1\n")) {
		t.Error("GDB without Python was accepted")
	}
	if gdbDapOK("/bin/sh", filepath.Join(dir, "missing-gdb")) {
		t.Error("a missing GDB was accepted")
	}
	// A path with a space stays one word for the shell.
	if err := os.Mkdir(filepath.Join(dir, "my gdb"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !gdbDapOK("/bin/sh", write("my gdb/gdb-python", "#!/bin/sh\nprintf '1\\n'\n")) {
		t.Error("a GDB below a path with a space was rejected")
	}
}

func TestGdbAvailableWithASpaceInThePath(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake GDB is a POSIX sh script")
	}
	dir := filepath.Join(t.TempDir(), "my gdb's")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	gdb := filepath.Join(dir, "gdb")
	if err := os.WriteFile(gdb, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !gdbAvailable("/bin/sh", gdb) {
		t.Fatal("a GDB below a path with a space was not found")
	}
}

func TestGdbDapOKKillsAProbeThatIgnoresSIGTERM(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake GDB is a POSIX sh script")
	}
	old := gdbProbeTimeout
	// The first run of a new script takes about 150 ms on macOS, more under load; it must write its PID in time.
	gdbProbeTimeout = 2 * time.Second
	defer func() { gdbProbeTimeout = old }()
	gdb := filepath.Join(t.TempDir(), "gdb")
	pidFile := gdb + ".pid"
	if err := os.WriteFile(gdb, fmt.Appendf(nil, "#!/bin/sh\ntrap '' TERM\nsleep 30 &\necho $! > %q\nwait\n", pidFile), 0o755); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	if gdbDapOK("/bin/sh", gdb) {
		t.Fatal("a hanging probe was accepted")
	}
	if took := time.Since(start); took > 10*time.Second {
		t.Fatalf("the probe took %s", took)
	}
	pid, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(pid)) == "" {
		t.Fatal("the fake GDB wrote no PID")
	}
	for deadline := time.Now().Add(3 * time.Second); exec.Command("kill", "-0", strings.TrimSpace(string(pid))).Run() == nil; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the probe's child is still running")
		}
	}
}

func TestResolveGdb(t *testing.T) {
	root := t.TempDir()
	abs := filepath.Join(t.TempDir(), "gdb")
	for in, want := range map[string]string{
		"arm-none-eabi-gdb": "arm-none-eabi-gdb",
		"tools/gdb":         filepath.Join(root, "tools", "gdb"),
		"./gdb":             filepath.Join(root, "gdb"),
		abs:                 abs,
	} {
		if got := resolveGdb(root, in); got != want {
			t.Errorf("resolveGdb(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestServerProgramOKJLinkCommandLine(t *testing.T) {
	for _, path := range []string{"JLinkGDBServerCLExe", "/opt/SEGGER/JLink/JLinkGDBServerCLExe", "JLinkGDBServerCL.exe"} {
		if !serverProgramOK(path) {
			t.Errorf("serverProgramOK(%q) = false", path)
		}
	}
}
