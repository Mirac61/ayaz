package pty

import (
	"slices"
	"testing"
)

func TestMerged(t *testing.T) {
	one, empty := "1", ""
	base := []string{"A=old", "B=2", "Path=x"}
	got := merged(base, map[string]*string{"A": &one, "B": nil, "C": &empty}, false)
	slices.Sort(got)
	if want := []string{"A=1", "C=", "Path=x"}; !slices.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	if got := merged(base, map[string]*string{"PATH": &one}, true); !slices.Equal(got, []string{"A=old", "B=2", "PATH=1"}) {
		t.Errorf("fold case: %v", got)
	}
	if got := merged(base, map[string]*string{"PATH": &one}, false); len(got) != 4 {
		t.Errorf("case matters: %v", got)
	}
	if got := merged(base, nil, false); !slices.Equal(got, base) {
		t.Errorf("no changes: %v", got)
	}
}
