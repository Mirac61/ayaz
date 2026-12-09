package pty

import "strings"

// merged is base ("KEY=value" lines) with changes applied; foldCase for Windows, whose names ignore case.
func merged(base []string, changes map[string]*string, foldCase bool) []string {
	if len(changes) == 0 {
		return base
	}
	norm := func(k string) string {
		if foldCase {
			return strings.ToUpper(k)
		}
		return k
	}
	changed := make(map[string]bool, len(changes))
	for k := range changes {
		changed[norm(k)] = true
	}
	out := make([]string, 0, len(base)+len(changes))
	for _, line := range base {
		if k, _, _ := strings.Cut(line, "="); !changed[norm(k)] {
			out = append(out, line)
		}
	}
	for k, v := range changes {
		if v != nil {
			out = append(out, k+"="+*v)
		}
	}
	return out
}
