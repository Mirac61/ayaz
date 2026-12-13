package search

import (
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
// the long s, and 'ä' to 'Ä', none of which an ASCII compare sees.
func TestFoldPrefilterKeepsUnicodeFoldMatches(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{
		"kelvin.txt": "the K is a Kelvin sign\n",
		"long-s.txt": "a ſ in the word\n",
		"umlaut.txt": "ÄPFEL und äpfel\n",
		"plain.txt":  "Needle in a haystack\n",
		"none.txt":   "nothing to see\n",
	}
	paths := write(t, root, files)
	cases := map[string][]string{
		// the Kelvin sign and ASCII k both match; "Needle in a haystack" has a k
		"k":      {"kelvin.txt", "plain.txt"},
		"kelvin": {"kelvin.txt"},
		// the long s matches s and S too
		"ſ":     {"kelvin.txt", "long-s.txt", "plain.txt", "none.txt"},
		"s":     {"kelvin.txt", "long-s.txt", "plain.txt", "none.txt"},
		"äpfel": {"umlaut.txt"},
		// an upper-case query is case-sensitive
		"NEEDLE":     nil,
		"needle":     {"plain.txt"},
		"haystack":   {"plain.txt"},
		"a kelvin s": {"kelvin.txt"},
	}
	for q, want := range cases {
		re, err := Compile(Options{Query: q})
		if err != nil {
			t.Fatal(err)
		}
		var buf []byte
		pre := newPrefilter(re)
		var got []string
		for _, p := range paths {
			if len(file(filepath.Join(root, p), p, re, pre, &buf)) > 0 {
				got = append(got, p)
			}
		}
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Errorf("query %q: files %v, want %v", q, got, want)
		}
		// the prefilter alone must agree with the regexp on every file's text
		for p, text := range files {
			if re.MatchString(text) && !pre.in([]byte(text)) {
				t.Errorf("query %q: prefilter rejects %s, which the regexp matches", q, p)
			}
		}
	}
}

func TestContainsFold(t *testing.T) {
	cases := []struct {
		text, lit string
		want      bool
	}{
		{"Hello World", "hello", true},
		{"xxHELLOxx", "hello", true},
		// a false start before the real hit
		{"hexllo hello", "hello", true},
		{"HeLLo", "hello", true},
		{"hell", "hello", false},
		{"", "a", false},
		{"A", "a", true},
		{"123 ABC", "3 a", true},
		{"zzzzzzzzzzzzzz", "zy", false},
	}
	for _, c := range cases {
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
