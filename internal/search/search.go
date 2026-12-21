// Package search greps the files of a workspace's index in parallel and streams the hits (ADR-0016).
package search

import (
	"bytes"
	"context"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"regexp/syntax"
	"runtime"
	"strings"
	"sync"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxFileSize = 2 << 20 // bigger files are skipped, like minified bundles and data dumps
	maxText     = 300     // bytes of a hit's line sent to the frontend
	MaxHits     = 10_000  // the search stops after this many
)

// Hit is one match. Line is 1-based; Col and Len count UTF-16 units like CodeMirror, within the line.
type Hit struct {
	Path string `json:"path"`
	Line int    `json:"line"`
	Col  int    `json:"col"`
	Len  int    `json:"len"`
	Text string `json:"text"` // the line, cut at maxText bytes
	// A regex's groups ($1, $2, … for replace; "" if one took no part), only when the match lies within Text.
	Groups []string `json:"groups,omitempty"`
}

type Options struct {
	Query string `json:"query"`
	Regex bool   `json:"regex"` // Go RE2 syntax; otherwise a literal
	In    string `json:"in"`    // which files, see Filter; "" is all of them
}

// Filter keeps the paths that match one of the comma-separated patterns in spec ("" keeps all). A pattern with a glob
// character (*?[) matches the file name, or the whole path when it has a "/" ("*.go", "src/*_test.go"); any other is
// a folder or file, so "src/shell" keeps everything under it.
func Filter(paths []string, spec string) []string {
	var pats []string
	for _, p := range strings.Split(spec, ",") {
		if p = strings.Trim(strings.TrimSpace(p), "/"); p != "" {
			pats = append(pats, p)
		}
	}
	if len(pats) == 0 {
		return paths
	}
	var out []string
	for _, p := range paths {
		for _, pat := range pats {
			if matches(p, pat) {
				out = append(out, p)
				break
			}
		}
	}
	return out
}

func matches(p, pat string) bool {
	if !strings.ContainsAny(pat, "*?[") {
		return p == pat || strings.HasPrefix(p, pat+"/")
	}
	name := p
	if !strings.Contains(pat, "/") {
		name = path.Base(p)
	}
	ok, _ := path.Match(pat, name)
	return ok
}

// Compile turns the options into a regexp. Smart case like Vim: case-insensitive unless the query has an upper-case letter.
func Compile(o Options) (*regexp.Regexp, error) {
	q := o.Query
	if !o.Regex {
		q = regexp.QuoteMeta(q)
	}
	if !hasUpper(o.Query) {
		q = "(?i)" + q
	}
	return regexp.Compile(q)
}

func hasUpper(s string) bool {
	for _, r := range s {
		if unicode.IsUpper(r) {
			return true
		}
	}
	return false
}

// Run searches paths (relative to root, with "/") on one worker per CPU and calls emit with batches of hits,
// one batch per file, from several goroutines at once. It stops at MaxHits or when ctx is done.
func Run(ctx context.Context, root string, paths []string, re *regexp.Regexp, emit func([]Hit)) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	pre := newPrefilter(re)
	ch := make(chan string)
	var mu sync.Mutex
	total := 0
	var wg sync.WaitGroup
	for range runtime.GOMAXPROCS(0) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			// One read buffer per worker; no Hit points into it, the strings are copies.
			buf := make([]byte, 0, 64<<10)
			for p := range ch {
				hits := file(filepath.Join(root, filepath.FromSlash(p)), p, re, pre, &buf)
				if len(hits) == 0 {
					continue
				}
				mu.Lock()
				hits = hits[:min(len(hits), MaxHits-total)]
				total += len(hits)
				full := total >= MaxHits
				mu.Unlock()
				if len(hits) > 0 {
					emit(hits)
				}
				if full {
					cancel()
				}
			}
		}()
	}
feed:
	for _, p := range paths {
		select {
		case ch <- p:
		case <-ctx.Done():
			break feed
		}
	}
	close(ch)
	wg.Wait()
}

// prefilter decides from the whole file whether the regexp can match in it at all, before it runs per line.
type prefilter struct {
	lit []byte
	// fold: lit is lower-case ASCII and matches without regard to ASCII case.
	fold bool
}

// newPrefilter finds a literal that every match contains. A case-sensitive one is looked up with bytes.Contains. For a
// case-insensitive literal the longest ASCII run is used; Go folds 'k' with the Kelvin sign and 's' with the long s,
// which an ASCII compare would miss, so those two letters and every non-ASCII rune only end a run.
func newPrefilter(re *regexp.Regexp) prefilter {
	if lit, complete := re.LiteralPrefix(); complete && lit != "" {
		return prefilter{lit: []byte(lit)}
	}
	parsed, err := syntax.Parse(re.String(), syntax.Perl)
	if err != nil || parsed.Op != syntax.OpLiteral || parsed.Flags&syntax.FoldCase == 0 {
		return prefilter{}
	}
	var best, cur []byte
	for _, r := range parsed.Rune {
		if r < utf8.RuneSelf && r != 'k' && r != 'K' && r != 's' && r != 'S' {
			cur = append(cur, byte(unicode.ToLower(r)))
			if len(cur) > len(best) {
				best = cur
			}
			continue
		}
		cur = nil
	}
	return prefilter{lit: best, fold: len(best) > 0}
}

// in reports whether b can contain a match.
func (p prefilter) in(b []byte) bool {
	switch {
	case len(p.lit) == 0:
		return true
	case p.fold:
		return containsFold(b, p.lit)
	}
	return bytes.Contains(b, p.lit)
}

// containsFold reports whether b has lit (lower-case ASCII), ignoring ASCII case. It combines IndexByte jumps at the
// start of lit with KMP fallback links so worst-case time stays linear in len(b)+len(lit).
func containsFold(b, lit []byte) bool {
	if len(lit) == 0 {
		return true
	}
	lo := lit[0]
	up := lo
	if lo >= 'a' && lo <= 'z' {
		up = lo - 'a' + 'A'
	}
	var stack [64]int
	var fail []int
	if len(lit) <= len(stack) {
		fail = stack[:len(lit)]
	} else {
		fail = make([]int, len(lit))
	}
	for i, k := 1, 0; i < len(lit); i++ {
		for k > 0 && lit[k] != lit[i] {
			k = fail[k-1]
		}
		if lit[k] == lit[i] {
			k++
		}
		fail[i] = k
	}
	next := func(from int, c byte) int {
		if j := bytes.IndexByte(b[from:], c); j >= 0 {
			return from + j
		}
		return -1
	}
	iLo, iUp := next(0, lo), -1
	if up != lo {
		iUp = next(0, up)
	}
	for pos, j := 0, 0; ; {
		if j == 0 {
			if iLo >= 0 && iLo < pos {
				iLo = next(pos, lo)
			}
			if iUp >= 0 && iUp < pos {
				iUp = next(pos, up)
			}
			i := iLo
			if iUp >= 0 && (i < 0 || iUp < i) {
				i = iUp
			}
			if i < 0 || len(b)-i < len(lit) {
				return false
			}
			pos, j = i+1, 1
			if len(lit) == 1 {
				return true
			}
		}
		for j > 0 {
			if pos >= len(b) {
				return false
			}
			x := b[pos]
			if x >= 'A' && x <= 'Z' {
				x += 'a' - 'A'
			}
			if x == lit[j] {
				pos++
				j++
				if j == len(lit) {
					return true
				}
			} else {
				j = fail[j-1]
			}
		}
	}
}

// read puts the file's text in *buf, or reports false for a file that is not a regular file within maxFileSize. *buf is
// the worker's own and only grows up to maxFileSize+1, so the result is valid until the worker's next call. The size
// from Stat is a hint: a file that grew or shrank since is read as it is now, like os.ReadFile does.
func read(abs string, buf *[]byte) ([]byte, bool) {
	// Looked at before the open: opening a FIFO without a writer would block this worker for good.
	st, err := os.Stat(abs)
	if err != nil || !st.Mode().IsRegular() || st.Size() > maxFileSize {
		return nil, false
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, false
	}
	defer f.Close()
	b, ok := readAll(f, int(st.Size()), (*buf)[:0])
	if ok {
		*buf = b
	}
	return b, ok
}

// readAll reads r to its end into b, growing it as needed; false when r holds more than maxFileSize bytes or fails.
// hint is the expected size.
func readAll(r io.Reader, hint int, b []byte) ([]byte, bool) {
	// +1: the read that sees EOF needs room too
	if want := hint + 1; cap(b) < want {
		b = make([]byte, 0, min(max(want, 2*cap(b)), maxFileSize+1))
	}
	for {
		if len(b) == cap(b) {
			// the file grew past the limit while it was read
			if cap(b) > maxFileSize {
				return nil, false
			}
			grown := make([]byte, len(b), min(2*cap(b), maxFileSize+1))
			copy(grown, b)
			b = grown
		}
		n, err := r.Read(b[len(b):cap(b)])
		b = b[:len(b)+n]
		if err == io.EOF {
			return b, true
		}
		if err != nil {
			return nil, false
		}
	}
}

func file(abs, rel string, re *regexp.Regexp, pre prefilter, buf *[]byte) []Hit {
	b, ok := read(abs, buf)
	if !ok || bytes.IndexByte(b[:min(len(b), 8000)], 0) >= 0 { // a NUL byte: binary, like Git decides
		return nil
	}
	if !pre.in(b) {
		return nil
	}
	var hits []Hit
	for n := 1; len(b) > 0; n++ {
		line := b
		if i := bytes.IndexByte(b, '\n'); i >= 0 {
			line, b = b[:i], b[i+1:]
		} else {
			b = nil
		}
		line = bytes.TrimSuffix(line, []byte{'\r'})
		for _, m := range re.FindAllSubmatchIndex(line, -1) {
			if m[0] == m[1] {
				continue // empty matches (e.g. "x*") are noise
			}
			h := Hit{Path: rel, Line: n, Col: u16(line[:m[0]]), Len: u16(line[m[0]:m[1]]), Text: cut(line)}
			for i := 2; i < len(m) && m[1] <= len(h.Text); i += 2 {
				g := ""
				if m[i] >= 0 {
					g = string(line[m[i]:m[i+1]])
				}
				h.Groups = append(h.Groups, g)
			}
			hits = append(hits, h)
		}
	}
	return hits
}

// u16 counts UTF-16 units; invalid UTF-8 bytes count as one each (they decode to U+FFFD).
func u16(b []byte) int {
	n := 0
	for len(b) > 0 {
		r, size := utf8.DecodeRune(b)
		n += utf16.RuneLen(r)
		b = b[size:]
	}
	return n
}

// cut shortens a line to maxText bytes without splitting a rune.
func cut(line []byte) string {
	if len(line) <= maxText {
		return string(line)
	}
	i := maxText
	for i > 0 && !utf8.RuneStart(line[i]) {
		i--
	}
	return string(line[:i])
}
