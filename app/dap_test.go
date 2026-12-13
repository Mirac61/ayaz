package app

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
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
