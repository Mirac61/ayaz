package workspace

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// newTestWS builds root/{a.txt, sub/b.go, out -> ../outside, in -> sub} next to an outside folder.
func newTestWS(t testing.TB) *Workspace {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "root")
	must(t, os.MkdirAll(filepath.Join(root, "sub"), 0o755))
	must(t, os.MkdirAll(filepath.Join(base, "outside"), 0o755))
	must(t, os.WriteFile(filepath.Join(root, "a.txt"), []byte("a"), 0o644))
	must(t, os.WriteFile(filepath.Join(root, "sub", "b.go"), []byte("package b"), 0o644))
	must(t, os.WriteFile(filepath.Join(base, "outside", "secret"), []byte("s"), 0o644))
	must(t, os.Symlink("../outside", filepath.Join(root, "out")))
	must(t, os.Symlink("sub", filepath.Join(root, "in")))
	w, err := New("1", root)
	must(t, err)
	return w
}

func must(t testing.TB, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestResolve(t *testing.T) {
	w := newTestWS(t)
	ok := []string{"", ".", "a.txt", "sub/b.go", "sub/../a.txt", "in/b.go", "new.txt", "sub/new.go"}
	for _, rel := range ok {
		if _, err := w.Resolve(rel); err != nil {
			t.Errorf("Resolve(%q) = %v, want ok", rel, err)
		}
	}
	bad := []string{"..", "../outside/secret", "/etc/passwd", "sub/../../outside", "out/secret", "out", "a\x00b"}
	for _, rel := range bad {
		if _, err := w.Resolve(rel); !errors.Is(err, ErrOutside) {
			t.Errorf("Resolve(%q) = %v, want ErrOutside", rel, err)
		}
	}
}

func FuzzResolve(f *testing.F) {
	for _, s := range []string{"a.txt", "..", "out/secret", "sub/../../x", "%2e%2e/x", "in/../out", "/x"} {
		f.Add(s)
	}
	w := newTestWS(f)
	f.Fuzz(func(t *testing.T, rel string) {
		p, err := w.Resolve(rel)
		if err != nil {
			return
		}
		if p != w.Root && !strings.HasPrefix(p, w.Root+string(filepath.Separator)) {
			t.Fatalf("Resolve(%q) = %q escapes %q", rel, p, w.Root)
		}
	})
}

func TestList(t *testing.T) {
	w := newTestWS(t)
	got, err := w.List("")
	must(t, err)
	want := []Entry{{"in", true}, {"out", true}, {"sub", true}, {"a.txt", false}}
	if len(got) != len(want) {
		t.Fatalf("List = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("List = %v, want %v", got, want)
		}
	}
	if _, err := w.List("out"); !errors.Is(err, ErrOutside) {
		t.Fatalf("List(out) = %v, want ErrOutside", err)
	}
}

func TestWriteTextLongFileName(t *testing.T) {
	w := newTestWS(t)
	// 249 bytes: a legal file name, but longer than NAME_MAX once the temp file appended a suffix to it.
	name := strings.Repeat("a", 245) + ".txt"
	if err := w.Create(name, false); err != nil {
		t.Fatal(err)
	}
	f, err := w.ReadText(name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.WriteText(name, "line\n", f.Mtime); err != nil {
		t.Fatalf("WriteText(%d-byte name) = %v", len(name), err)
	}
}

func TestWriteText(t *testing.T) {
	w := newTestWS(t)
	must(t, os.Chmod(filepath.Join(w.Root, "a.txt"), 0o600))
	f, err := w.ReadText("a.txt") // chmod changes ctime only, but read again to be safe
	must(t, err)

	m, err := w.WriteText("a.txt", "new", f.Mtime)
	must(t, err)
	got, _ := os.ReadFile(filepath.Join(w.Root, "a.txt"))
	if string(got) != "new" {
		t.Fatalf("content = %q", got)
	}
	// Windows has no Unix permission bits: files always report 0666.
	if st, _ := os.Stat(filepath.Join(w.Root, "a.txt")); runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Fatalf("perm = %v, want 0600 kept", st.Mode().Perm())
	}
	if ents, _ := os.ReadDir(w.Root); len(ents) != 4 {
		t.Fatalf("temp file left behind: %v", ents)
	}

	// Stale mtime: someone else wrote in between.
	if _, err := w.WriteText("a.txt", "lost", f.Mtime); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale write = %v, want ErrConflict", err)
	}
	if _, err := w.WriteText("a.txt", "again", m); err != nil {
		t.Fatalf("write with fresh mtime: %v", err)
	}

	// New file: expectedMtime 0, and only while it doesn't exist.
	if _, err := w.WriteText("sub/c.go", "package c", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := w.WriteText("sub/c.go", "x", 0); !errors.Is(err, ErrConflict) {
		t.Fatalf("overwrite via new-file write = %v, want ErrConflict", err)
	}
	if _, err := w.WriteText("out/secret", "x", 0); !errors.Is(err, ErrOutside) {
		t.Fatalf("write outside = %v, want ErrOutside", err)
	}

	// Deleted since it was read: the stale mtime must not recreate it.
	must(t, os.Remove(filepath.Join(w.Root, "sub", "c.go")))
	if _, err := w.WriteText("sub/c.go", "back", 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("write to a deleted file = %v, want ErrConflict", err)
	}
}

func TestNewRejectsAFile(t *testing.T) {
	w := newTestWS(t)
	if _, err := New("2", filepath.Join(w.Root, "a.txt")); err == nil || !strings.Contains(err.Error(), "not a folder") {
		t.Fatalf("New on a file = %v, want 'not a folder'", err)
	}
}

func TestRegistry(t *testing.T) {
	r := NewRegistry()
	w, err := r.Open(t.TempDir())
	must(t, err)
	if got, _ := r.Get(w.ID); got != w {
		t.Fatal("Get after Open")
	}
	if w2, _ := r.Open(t.TempDir()); w2.ID == w.ID || len(w.ID) < 20 {
		t.Fatalf("IDs must be unique and unguessable: %q %q", w.ID, w2.ID)
	}
	if _, err := r.Get("nope"); !errors.Is(err, ErrUnknown) {
		t.Fatalf("Get(nope) = %v", err)
	}
	if _, err := r.Open(filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("Open(missing) succeeded")
	}
}

func TestRenameCaseOnly(t *testing.T) {
	w := newTestWS(t)
	must(t, w.Rename("a.txt", "A.txt"))
	entries, err := os.ReadDir(w.Root)
	must(t, err)
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	if !slices.Contains(names, "A.txt") || slices.Contains(names, "a.txt") {
		t.Fatalf("entries = %v, want A.txt and not a.txt", names)
	}
	// The destination is the source itself on a case-insensitive file system; only another file may block it.
	if err := w.Rename("A.txt", "A.txt"); err != nil {
		t.Errorf("Rename to the same path = %v, want nil", err)
	}
}

func TestRenameHardLinkRejected(t *testing.T) {
	w := newTestWS(t)
	must(t, os.Link(filepath.Join(w.Root, "a.txt"), filepath.Join(w.Root, "link.txt")))
	if err := w.Rename("a.txt", "link.txt"); err == nil {
		t.Fatal("Rename over a hard-linked destination = nil, want already exists error")
	}
	if _, err := os.Stat(filepath.Join(w.Root, "a.txt")); err != nil {
		t.Fatalf("source disappeared after rejected rename: %v", err)
	}
}

func TestCreateRename(t *testing.T) {
	w := newTestWS(t)
	must(t, w.Create("new/deep/c.txt", false))
	must(t, w.Create("dir", true))
	if st, err := os.Stat(filepath.Join(w.Root, "new", "deep", "c.txt")); err != nil || st.IsDir() {
		t.Fatalf("created file: %v", err)
	}
	if err := w.Create("a.txt", false); !errors.Is(err, fs.ErrExist) {
		t.Errorf("Create over a file = %v, want ErrExist", err)
	}
	must(t, w.Rename("new/deep/c.txt", "dir/d.txt"))
	if _, err := os.Stat(filepath.Join(w.Root, "dir", "d.txt")); err != nil {
		t.Fatal(err)
	}
	if err := w.Rename("dir/d.txt", "a.txt"); err == nil {
		t.Error("Rename onto an existing file succeeded")
	}
	// A symlink is renamed as a link: its target folder stays where it is.
	must(t, w.Rename("in", "in2"))
	if _, err := os.Stat(filepath.Join(w.Root, "sub", "b.go")); err != nil {
		t.Fatalf("renaming a link moved its target: %v", err)
	}
	for _, bad := range []string{"", ".", "..", "../x", "/etc/x", "out/secret", "sub/../../x"} {
		if err := w.Create(bad, false); err == nil {
			t.Errorf("Create(%q) succeeded", bad)
		}
		if err := w.Rename("a.txt", bad); err == nil {
			t.Errorf("Rename to %q succeeded", bad)
		}
		if err := w.Trash(bad); err == nil {
			t.Errorf("Trash(%q) succeeded", bad)
		}
	}
}

func TestReadTextRefusesBinary(t *testing.T) {
	w, err := New("t", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, b := range map[string][]byte{"nul.bin": {'a', 0, 'b'}, "latin1.txt": {0xe4, 'x'}} {
		if err := os.WriteFile(filepath.Join(w.Root, name), b, 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := w.ReadText(name); !errors.Is(err, ErrBinary) {
			t.Errorf("%s: got %v, want ErrBinary", name, err)
		}
	}
}

func TestReadPreview(t *testing.T) {
	w, err := New("t", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	write := func(name string, b []byte) {
		if err := os.WriteFile(filepath.Join(w.Root, name), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("small.txt", []byte("abc"))
	write("long.txt", []byte("abcdef"))
	write("umlaut.txt", []byte("abäcd")) // ä is two bytes: a limit of 3 cuts it
	write("nul.bin", []byte{'a', 0, 'b'})
	for _, c := range []struct {
		name string
		max  int
		text string
		more bool
	}{
		{"small.txt", 10, "abc", false}, {"small.txt", 3, "abc", false}, {"long.txt", 3, "abc", true},
		{"umlaut.txt", 3, "ab", true}, {"umlaut.txt", 4, "abä", true},
	} {
		got, err := w.ReadPreview(c.name, c.max)
		if err != nil || got.Text != c.text || got.More != c.more {
			t.Errorf("%s max %d: got %+v, %v; want %q more=%v", c.name, c.max, got, err, c.text, c.more)
		}
	}
	if _, err := w.ReadPreview("nul.bin", 10); !errors.Is(err, ErrBinary) {
		t.Errorf("nul.bin: got %v, want ErrBinary", err)
	}
}

func TestWriteNew(t *testing.T) {
	w := newTestWS(t)
	must(t, w.WriteNew("notes/assets/p.png", []byte{0x89, 'P', 'N', 'G', 0}))
	got, _ := os.ReadFile(filepath.Join(w.Root, "notes/assets/p.png"))
	if !bytes.Equal(got, []byte{0x89, 'P', 'N', 'G', 0}) {
		t.Fatalf("content = %v", got)
	}
	if err := w.WriteNew("notes/assets/p.png", []byte("x")); err == nil {
		t.Fatal("an existing file must not be replaced")
	}
	if err := w.WriteNew("../out.png", []byte("x")); err == nil {
		t.Fatal("a path outside the workspace must fail")
	}
}

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) { return 0, errors.New("connection lost") }

func TestWriteNewFromLeavesNothingHalfWritten(t *testing.T) {
	w := newTestWS(t)
	if err := w.WriteNewFrom("up/p.bin", io.MultiReader(strings.NewReader("abc"), failingReader{})); err == nil {
		t.Fatal("a failed read must fail the write")
	}
	if _, err := os.Stat(filepath.Join(w.Root, "up/p.bin")); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("half-written file left behind: %v", err)
	}
	must(t, w.WriteNew("keep.bin", []byte("old")))
	if err := w.WriteNewFrom("keep.bin", failingReader{}); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("existing target = %v, want ErrExist", err)
	}
	if b, _ := os.ReadFile(filepath.Join(w.Root, "keep.bin")); string(b) != "old" {
		t.Fatalf("an existing file was changed: %q", b)
	}
}

func TestCopy(t *testing.T) {
	w := newTestWS(t)
	script := filepath.Join(w.Root, "run.sh")
	must(t, os.WriteFile(script, []byte("#!/bin/sh\n"), 0o755))
	must(t, os.Chmod(script, 0o755))

	must(t, w.Copy("run.sh", "copies/deep/run2.sh")) // a missing target folder is created
	got, err := os.ReadFile(filepath.Join(w.Root, "copies/deep/run2.sh"))
	must(t, err)
	if string(got) != "#!/bin/sh\n" {
		t.Errorf("content = %q", got)
	}
	if runtime.GOOS != "windows" {
		if st, _ := os.Stat(filepath.Join(w.Root, "copies/deep/run2.sh")); st.Mode().Perm() != 0o755 {
			t.Errorf("mode = %v, want 0755", st.Mode().Perm())
		}
	}

	// An existing target stays as it was.
	if err := w.Copy("run.sh", "a.txt"); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Errorf("Copy onto a file = %v, want already exists", err)
	}
	if b, _ := os.ReadFile(filepath.Join(w.Root, "a.txt")); string(b) != "a" {
		t.Errorf("a.txt was changed: %q", b)
	}

	// A folder or a link is no source, and nothing is left behind.
	for _, src := range []string{"sub", "in"} {
		if err := w.Copy(src, "x-"+src); err == nil || !strings.Contains(err.Error(), "only files") {
			t.Errorf("Copy(%q) = %v, want only files", src, err)
		}
		if _, err := os.Lstat(filepath.Join(w.Root, "x-"+src)); err == nil {
			t.Errorf("x-%s was created", src)
		}
	}

	for _, bad := range []string{"", ".", "..", "../x", "/etc/x", "out/secret", "sub/../../x"} {
		if err := w.Copy("a.txt", bad); err == nil {
			t.Errorf("Copy to %q succeeded", bad)
		}
		if err := w.Copy(bad, "ok.txt"); err == nil {
			t.Errorf("Copy from %q succeeded", bad)
		}
	}
	if _, err := os.Stat(filepath.Join(w.Root, "ok.txt")); err == nil {
		t.Error("a rejected source left a target")
	}
}

func TestImport(t *testing.T) {
	w := newTestWS(t)
	outside := filepath.Join(filepath.Dir(w.Root), "outside")
	read := func(rel string) string { b, _ := os.ReadFile(filepath.Join(w.Root, rel)); return string(b) }

	// A file lands in the folder under its own name, a folder with everything in it.
	if rel, err := w.Import(filepath.Join(outside, "secret"), "sub", nil); err != nil || rel != "sub/secret" || read("sub/secret") != "s" {
		t.Errorf("Import(file) = %q, %v, content %q", rel, err, read("sub/secret"))
	}
	if rel, err := w.Import(outside, "", nil); err != nil || rel != "outside" || read("outside/secret") != "s" {
		t.Errorf("Import(folder) = %q, %v", rel, err)
	}

	// Nothing is replaced or merged.
	must(t, os.WriteFile(filepath.Join(outside, "secret"), []byte("new"), 0o644))
	for _, dir := range []string{"sub", ""} {
		src := map[string]string{"sub": filepath.Join(outside, "secret"), "": outside}[dir]
		if _, err := w.Import(src, dir, nil); err == nil || !strings.Contains(err.Error(), "already exists") {
			t.Errorf("Import(%q, %q) = %v, want already exists", src, dir, err)
		}
	}
	if read("sub/secret") != "s" || read("outside/secret") != "s" {
		t.Error("an existing target was changed")
	}

	// A folder can't go into itself, and the target folder must be inside the workspace.
	if _, err := w.Import(filepath.Join(w.Root, "sub"), "sub", nil); err == nil || !strings.Contains(err.Error(), "into itself") {
		t.Errorf("Import(sub into sub) = %v, want into itself", err)
	}
	// The same folder under another case (macOS): a path compare misses it and the copy would recurse into itself.
	if _, err := os.Stat(filepath.Join(w.Root, "SUB")); err == nil {
		if _, err := w.Import(filepath.Join(w.Root, "SUB"), "sub", nil); err == nil || !strings.Contains(err.Error(), "into itself") {
			t.Errorf("Import(SUB into sub) = %v, want into itself", err)
		}
	}
	for _, bad := range []string{"..", "../x", "/etc", "out"} {
		if _, err := w.Import(outside, bad, nil); err == nil {
			t.Errorf("Import into %q succeeded", bad)
		}
	}
}

func TestCopyReadOnlySource(t *testing.T) {
	w := newTestWS(t)
	must(t, os.WriteFile(filepath.Join(w.Root, "ro.txt"), []byte("x"), 0o400))
	must(t, w.Copy("ro.txt", "ro2.txt"))
	if runtime.GOOS != "windows" {
		st, err := os.Stat(filepath.Join(w.Root, "ro2.txt"))
		must(t, err)
		if st.Mode().Perm() != 0o400 {
			t.Errorf("mode = %v, want 0400", st.Mode().Perm())
		}
	}
}

func TestBackslashPathsOnWindows(t *testing.T) {
	old := pathSep
	pathSep = '\\' // pretend to be Windows
	defer func() { pathSep = old }()
	w := newTestWS(t)
	before, _ := os.ReadDir(w.Root)
	for _, c := range [][2]string{{"a.txt", `..\outside.txt`}, {"a.txt", `new\..\..\outside.txt`}, {"a.txt", `new/sub\..\..\outside.txt`}, {`..\a.txt`, "b.txt"}} {
		if err := w.Copy(c[0], c[1]); !errors.Is(err, ErrOutside) {
			t.Errorf("Copy(%q, %q) = %v, want ErrOutside", c[0], c[1], err)
		}
	}
	if _, err := os.Lstat(filepath.Join(w.Root, "new")); err == nil { // the guard runs before any parent folder is made
		t.Error(`refused copy created the parent folder "new"`)
	}
	if es, _ := os.ReadDir(w.Root); len(es) != len(before) { // no file and no parent folder was made
		t.Errorf("workspace has %d entries after refused copies, was %d", len(es), len(before))
	}
}

func TestImportProgress(t *testing.T) {
	w := newTestWS(t)
	src := filepath.Join(t.TempDir(), "big")
	must(t, os.MkdirAll(filepath.Join(src, "deep"), 0o755))
	must(t, os.WriteFile(filepath.Join(src, "a"), make([]byte, 300_000), 0o644))
	must(t, os.WriteFile(filepath.Join(src, "deep", "b"), make([]byte, 5), 0o644))
	must(t, os.Symlink("a", filepath.Join(src, "link"))) // links are copied as links, not counted

	// The reads add up to Size, so a drop's total matches what its copies count.
	check := func(name string, rel string, want int64) {
		var calls, done int64
		add := func(n int) { calls, done = calls+1, done+int64(n) }
		if _, err := w.Import(rel, "", add); err != nil {
			t.Fatal(err)
		}
		if size := Size(rel); calls < 2 || done != want || size != want {
			t.Errorf("%s: %d calls, %d bytes read, Size %d, want %d", name, calls, done, size, want)
		}
	}
	check("folder", src, 300_005)
	check("file", filepath.Join(src, "a"), 300_000)
	if l, err := os.Readlink(filepath.Join(w.Root, "big", "link")); err != nil || l != "a" {
		t.Errorf("link = %q, %v", l, err)
	}
}
