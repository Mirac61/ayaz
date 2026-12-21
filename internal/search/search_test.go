package search

import (
	"bytes"
	"cmp"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func write(t testing.TB, root string, files map[string]string) []string {
	var paths []string
	for p, c := range files {
		abs := filepath.Join(root, p)
		os.MkdirAll(filepath.Dir(abs), 0o755)
		if err := os.WriteFile(abs, []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, p)
	}
	return paths
}

func collect(t *testing.T, root string, paths []string, o Options) []Hit {
	re, err := Compile(o)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var out []Hit
	Run(context.Background(), root, paths, re, func(h []Hit) { mu.Lock(); out = append(out, h...); mu.Unlock() })
	slices.SortFunc(out, func(a, b Hit) int {
		return cmp.Or(strings.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line), cmp.Compare(a.Col, b.Col))
	})
	return out
}

func TestRun(t *testing.T) {
	root := t.TempDir()
	paths := write(t, root, map[string]string{
		"a.go":       "package a\nfunc Foo() {}\r\nvar foo = 1 // foo\n",
		"sub/b.txt":  "äö foo\n",
		"bin.dat":    "foo\x00bar",
		"emoji.md":   "😀foo",
		"missing.go": "", // deleted below: unreadable files are skipped
	})
	os.Remove(filepath.Join(root, "missing.go"))
	h := func(p string, l, c, n int, text string) Hit { return Hit{Path: p, Line: l, Col: c, Len: n, Text: text} }
	cases := []struct {
		o    Options
		want []Hit
	}{
		// smart case: lower-case query matches Foo too; \r is trimmed
		{Options{Query: "foo"}, []Hit{h("a.go", 2, 5, 3, "func Foo() {}"), h("a.go", 3, 4, 3, "var foo = 1 // foo"), h("a.go", 3, 15, 3, "var foo = 1 // foo"), h("emoji.md", 1, 2, 3, "😀foo"), h("sub/b.txt", 1, 3, 3, "äö foo")}},
		{Options{Query: "Foo"}, []Hit{h("a.go", 2, 5, 3, "func Foo() {}")}},
		{Options{Query: "f.o"}, nil}, // literal: the dot is a dot
		{Options{Query: `f.o\(`, Regex: true}, []Hit{h("a.go", 2, 5, 4, "func Foo() {}")}},
		{Options{Query: "x*", Regex: true}, nil}, // empty matches are dropped
	}
	for _, c := range cases {
		if got := collect(t, root, paths, c.o); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%+v:\n got %v\nwant %v", c.o, got, c.want)
		}
	}
	if _, err := Compile(Options{Query: "(", Regex: true}); err == nil {
		t.Error("bad regexp should fail")
	}
}

// A regex with groups sends them along for :Replace's $1, $2; not when the match runs past the text sent along.
func TestGroups(t *testing.T) {
	root := t.TempDir()
	paths := write(t, root, map[string]string{"a.go": "var foo = 1\nx := y\n", "long.txt": strings.Repeat("x", maxText) + "y = 2\n"})
	want := []Hit{
		{Path: "a.go", Line: 1, Col: 4, Len: 7, Text: "var foo = 1", Groups: []string{"foo", "1"}},
		{Path: "a.go", Line: 2, Col: 0, Len: 5, Text: "x := y", Groups: []string{"x", ""}}, // the second group took no part
		{Path: "long.txt", Line: 1, Col: 0, Len: maxText + 5, Text: strings.Repeat("x", maxText)},
	}
	if got := collect(t, root, paths, Options{Query: `(\w+) :?= (\d)?`, Regex: true}); !reflect.DeepEqual(got, want) {
		t.Errorf("\n got %+v\nwant %+v", got, want)
	}
}

func TestMaxHitsAndCancel(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{}
	for i := range 50 {
		files[fmt.Sprintf("f%d", i)] = strings.Repeat("x\n", 500)
	}
	paths := write(t, root, files)
	if got := collect(t, root, paths, Options{Query: "x"}); len(got) != MaxHits {
		t.Fatalf("got %d hits, want %d", len(got), MaxHits)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	re, _ := Compile(Options{Query: "x"})
	var n atomic.Int64 // emit runs on several goroutines
	Run(ctx, root, paths, re, func(h []Hit) { n.Add(int64(len(h))) })
	if n.Load() >= MaxHits {
		t.Fatalf("cancelled search still found %d", n.Load())
	}
}

// Cancelling from inside emit, while other workers are still emitting, stops the feed: only the files already
// in hand are finished. The margin is wide on purpose: the feed's select picks at random once both cases are ready.
func TestCancelDuringHits(t *testing.T) {
	root := t.TempDir()
	total := 64 * runtime.GOMAXPROCS(0)
	files := map[string]string{}
	for i := range total {
		files[fmt.Sprintf("f%d", i)] = "x\n"
	}
	paths := write(t, root, files)
	re, _ := Compile(Options{Query: "x"})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var n atomic.Int64 // emit runs on several goroutines
	Run(ctx, root, paths, re, func(h []Hit) {
		n.Add(int64(len(h)))
		cancel()
	})
	if got := n.Load(); got == 0 || got > int64(total/2) {
		t.Fatalf("got %d hits from %d files; want some, but far fewer than all", got, total)
	}
}

// K15: 50,000 files, literal. Run with `go test ./internal/search -run XXX -bench K15 -benchtime 3x`.
func BenchmarkK15(b *testing.B) {
	root := b.TempDir()
	files := map[string]string{}
	body := strings.Repeat("func handler(w http.ResponseWriter, r *http.Request) { return nil }\n", 40)
	for i := range 50_000 {
		files[fmt.Sprintf("d%d/f%d.go", i%500, i)] = body
	}
	files["d7/needle.go"] = body + "theNeedleIsHere\n"
	paths := write(b, root, files)
	re, _ := Compile(Options{Query: "theNeedleIsHere"})
	b.ResetTimer()
	for range b.N {
		t0 := time.Now()
		var first time.Duration
		Run(context.Background(), root, paths, re, func([]Hit) {
			if first == 0 {
				first = time.Since(t0)
			}
		})
		b.ReportMetric(float64(first.Microseconds())/1000, "first-ms")
		b.ReportMetric(float64(time.Since(t0).Microseconds())/1000, "done-ms")
	}
}

// The case-insensitive prefilter must never skip a file the regexp matches: 'k' and 's' fold to the Kelvin sign and
// the long s, and 'ä' to 'Ä', none of which an ASCII compare sees. These files have the letter only in that form.
func TestFoldPrefilterKeepsUnicodeFoldMatches(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{
		"kelvin-only.txt": "only \u212Aelvin here\n",
		"long-s-only.txt": "the \u017Ftream flows\n",
		"umlaut.txt":      "ÄPFEL und äpfel\n",
		"plain.txt":       "Needle in a haystack\n",
		"none.txt":        "nothing to see\n",
	}
	paths := write(t, root, files)
	cases := []struct{ query, file string }{
		{"k", "kelvin-only.txt"},
		{"kelvin", "kelvin-only.txt"},
		{"stream", "long-s-only.txt"},
		{"s", "long-s-only.txt"},
		{"äpfel", "umlaut.txt"},
		{"needle", "plain.txt"},
		{"haystack", "plain.txt"},
	}
	for _, c := range cases {
		re, err := Compile(Options{Query: c.query})
		if err != nil {
			t.Fatal(err)
		}
		pre := newPrefilter(re)
		var buf []byte
		for _, p := range paths {
			want := re.MatchString(files[p])
			if got := len(file(filepath.Join(root, p), p, re, pre, &buf)) > 0; got != want {
				t.Errorf("query %q, %s: hits = %v, the regexp says %v", c.query, p, got, want)
			}
			if want && !pre.in([]byte(files[p])) {
				t.Errorf("query %q: the prefilter rejects %s, which the regexp matches", c.query, p)
			}
		}
		if re.MatchString(files[c.file]) == false {
			t.Errorf("query %q: the test file %s should match", c.query, c.file)
		}
	}
	// an upper-case query is case-sensitive: nothing here
	re, _ := Compile(Options{Query: "NEEDLE"})
	for _, p := range paths {
		if len(file(filepath.Join(root, p), p, re, newPrefilter(re), new([]byte))) > 0 {
			t.Errorf("NEEDLE found in %s", p)
		}
	}
}

// The scan passes over the text once: a big text of upper-case letters, with the lower-case one missing, must not
// take quadratic time.
func TestContainsFoldIsLinear(t *testing.T) {
	b := bytes.Repeat([]byte("N"), maxFileSize)
	start := time.Now()
	if containsFold(b, []byte("needle")) {
		t.Fatal("found a needle in a haystack of N")
	}
	b = append(b[:len(b)-6], "NeEdLe"...)
	if !containsFold(b, []byte("needle")) {
		t.Fatal("missed the needle at the end")
	}
	long := append(bytes.Repeat([]byte("a"), 4096), 'b')
	if containsFold(bytes.Repeat([]byte("A"), maxFileSize), long) {
		t.Fatal("found a^4096 b in a haystack of A")
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("took %v for 2 MiB", d)
	}
}

func TestContainsFold(t *testing.T) {
	for _, c := range []struct {
		text, lit string
		want      bool
	}{
		{"Hello World", "hello", true}, {"xxHELLOxx", "hello", true}, {"hexllo hello", "hello", true},
		{"HeLLo", "hello", true}, {"ababac", "abac", true}, {"hell", "hello", false},
		{"", "a", false}, {"A", "a", true}, {"123 ABC", "3 a", true}, {"zzzzzzzzzzzzzz", "zy", false},
	} {
		if got := containsFold([]byte(c.text), []byte(c.lit)); got != c.want {
			t.Errorf("containsFold(%q, %q) = %v, want %v", c.text, c.lit, got, c.want)
		}
	}
}

// Workers reuse one read buffer: a big file followed by a small one must not leak the big one's tail into it.
func TestReusedBufferDoesNotLeakBetweenFiles(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{
		"big.txt":   strings.Repeat("needle\n", 20000),
		"small.txt": "just one needle\n",
	})
	var buf []byte
	re, _ := Compile(Options{Query: "needle"})
	pre := newPrefilter(re)
	if n := len(file(filepath.Join(root, "big.txt"), "big.txt", re, pre, &buf)); n != 20000 {
		t.Fatalf("big file: %d hits", n)
	}
	hits := file(filepath.Join(root, "small.txt"), "small.txt", re, pre, &buf)
	if len(hits) != 1 || hits[0].Text != "just one needle" {
		t.Fatalf("small file after big: %+v", hits)
	}
}

// A file that grew after the size was read is searched as a whole, and one over the limit is skipped.
func TestReadSkipsAndAcceptsAtTheSizeLimit(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "f.txt")
	if err := os.WriteFile(path, []byte("prefix\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	var buf []byte
	if b, ok := read(path, &buf); !ok || string(b) != "prefix\n" {
		t.Fatalf("read = %q, %v", b, ok)
	}
	if err := os.WriteFile(path, bytes.Repeat([]byte("x"), maxFileSize+1), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := read(path, &buf); ok {
		t.Fatal("a file over maxFileSize must be skipped")
	}
	if err := os.WriteFile(path, bytes.Repeat([]byte("x"), maxFileSize), 0o644); err != nil {
		t.Fatal(err)
	}
	if b, ok := read(path, &buf); !ok || len(b) != maxFileSize || cap(buf) > maxFileSize+1 {
		t.Fatalf("a file of exactly maxFileSize: %d bytes, %v, cap %d", len(b), ok, cap(buf))
	}
}

// A reader that is longer than the size the file claimed at Stat: the loop must grow the buffer and stop at the limit.
func TestReadAllGrowsPastItsHintAndStopsAtTheLimit(t *testing.T) {
	for _, c := range []struct {
		name string
		size int
		ok   bool
	}{
		{"longer than the hint", 100 << 10, true},
		{"exactly the limit", maxFileSize, true},
		{"one byte over", maxFileSize + 1, false},
	} {
		b, ok := readAll(bytes.NewReader(bytes.Repeat([]byte("x"), c.size)), 10, nil)
		if ok != c.ok || ok && len(b) != c.size {
			t.Errorf("%s: %d bytes, %v", c.name, len(b), ok)
		}
	}
}

func TestFilter(t *testing.T) {
	paths := []string{"main.go", "src/shell/a.ts", "src/shell/a_test.ts", "src/shellx/b.ts", "src/core/c.go", "README.md"}
	for spec, want := range map[string][]string{
		"":                    paths,
		" , ":                 paths,
		"src/shell":           {"src/shell/a.ts", "src/shell/a_test.ts"},
		"src/shell/":          {"src/shell/a.ts", "src/shell/a_test.ts"},
		"*.go":                {"main.go", "src/core/c.go"},
		"src/shell/*_test.ts": {"src/shell/a_test.ts"},
		"README.md, src/core": {"src/core/c.go", "README.md"},
		"nothing":             nil,
	} {
		if got := Filter(paths, spec); !reflect.DeepEqual(got, want) {
			t.Errorf("Filter(%q) = %q, want %q", spec, got, want)
		}
	}
}
