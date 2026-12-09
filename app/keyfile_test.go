package app

import (
	"os"
	"runtime"
	"testing"
)

func TestKeyFile(t *testing.T) {
	t.Setenv("AYAZ_CONFIG_DIR", t.TempDir())
	if _, err := keyFileGet(); err == nil {
		t.Fatal("no file, no key")
	}
	if err := keyFileSet("sk-test_1234.abcd"); err != nil {
		t.Fatal(err)
	}
	p, _ := keyFilePath()
	if runtime.GOOS != "windows" {
		if st, err := os.Stat(p); err != nil || st.Mode().Perm() != 0o600 {
			t.Fatalf("the key file must be readable by the user only: %v %v", st, err)
		}
	}
	if got, err := keyFileGet(); err != nil || got != "sk-test_1234.abcd" {
		t.Fatalf("got %q (%v)", got, err)
	}
	// a file that was there with wider rights comes back with narrow ones
	if runtime.GOOS != "windows" {
		_ = os.Chmod(p, 0o644)
		if err := keyFileSet("sk-test_5678.efgh"); err != nil {
			t.Fatal(err)
		}
		if st, _ := os.Stat(p); st.Mode().Perm() != 0o600 {
			t.Fatalf("mode %v", st.Mode().Perm())
		}
	}
	if err := keyFileClear(); err != nil {
		t.Fatal(err)
	}
	if err := keyFileClear(); err != nil {
		t.Fatal("removing a missing file must be fine:", err)
	}
}
