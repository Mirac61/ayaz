package search

import (
	"fmt"
	"path"
	"strings"
)

// Filter keeps the paths the globs allow, like ripgrep's -g. A glob with "!" excludes; with any include, a path must match
// one. "dir/" (or a path without wildcards) matches a folder, "dir/" also at any depth; a glob with "/" matches the whole
// path; any other matches the file name in every folder.
func Filter(paths, globs []string) ([]string, error) {
	var inc, exc []string
	for _, g := range globs {
		g = strings.TrimSpace(g)
		if rest, ok := strings.CutPrefix(g, "!"); ok {
			if rest = strings.TrimSpace(rest); rest != "" {
				exc = append(exc, rest)
			}
		} else if g != "" {
			inc = append(inc, g)
		}
	}
	if len(inc) == 0 && len(exc) == 0 {
		return paths, nil
	}
	for _, g := range append(inc, exc...) {
		if _, err := path.Match(strings.TrimSuffix(g, "/"), ""); err != nil {
			return nil, fmt.Errorf("bad file filter %q: %w", g, err)
		}
	}
	matchAny := func(gs []string, p string) bool {
		for _, g := range gs {
			if globMatch(g, p) {
				return true
			}
		}
		return false
	}
	var out []string
	for _, p := range paths {
		if (len(inc) == 0 || matchAny(inc, p)) && !matchAny(exc, p) {
			out = append(out, p)
		}
	}
	return out, nil
}

func globMatch(g, p string) bool {
	if dir, ok := strings.CutSuffix(g, "/"); ok {
		return strings.HasPrefix(p, dir+"/") || strings.Contains(p, "/"+dir+"/")
	}
	if strings.Contains(g, "/") {
		ok, _ := path.Match(g, p)
		return ok || (!strings.ContainsAny(g, "*?[") && strings.HasPrefix(p, g+"/"))
	}
	ok, _ := path.Match(g, path.Base(p))
	return ok || (!strings.ContainsAny(g, "*?[") && globMatch(g+"/", p))
}
