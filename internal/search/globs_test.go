package search

import (
	"reflect"
	"testing"
)

func TestFilter(t *testing.T) {
	paths := []string{
		"main.go",
		"main_test.go",
		"app/search.go",
		"app/search_test.go",
		"frontend/src/core/backend.ts",
		"frontend/src/shell/__tests__/find.test.ts",
		"README.md",
	}
	cases := []struct {
		name  string
		globs []string
		want  []string
	}{
		{"none keeps all", nil, paths},
		{"blank entries are ignored", []string{"", " "}, paths},
		{"name glob matches in any folder", []string{"*.go"}, []string{"main.go", "main_test.go", "app/search.go", "app/search_test.go"}},
		{"exclude only", []string{"!*_test.go", "!*.ts"}, []string{"main.go", "app/search.go", "README.md"}},
		{"include and exclude", []string{"*.go", "!*_test.go"}, []string{"main.go", "app/search.go"}},
		{"several includes are or", []string{"*.md", "*.ts"}, []string{"frontend/src/core/backend.ts", "frontend/src/shell/__tests__/find.test.ts", "README.md"}},
		{"folder with slash", []string{"frontend/"}, []string{"frontend/src/core/backend.ts", "frontend/src/shell/__tests__/find.test.ts"}},
		{"folder name anywhere", []string{"!__tests__/"}, []string{"main.go", "main_test.go", "app/search.go", "app/search_test.go", "frontend/src/core/backend.ts", "README.md"}},
		{"path without wildcard is a folder", []string{"frontend/src/core"}, []string{"frontend/src/core/backend.ts"}},
		{"path glob matches the whole path", []string{"app/*.go"}, []string{"app/search.go", "app/search_test.go"}},
		{"bare folder name", []string{"frontend"}, []string{"frontend/src/core/backend.ts", "frontend/src/shell/__tests__/find.test.ts"}},
		{"bare folder name excluded", []string{"!__tests__", "*.ts"}, []string{"frontend/src/core/backend.ts"}},
		{"no match", []string{"*.rs"}, nil},
	}
	for _, c := range cases {
		got, err := Filter(paths, c.globs)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		if !reflect.DeepEqual(got, c.want) && (len(got) != 0 || len(c.want) != 0) {
			t.Errorf("%s: Filter(%q) = %q, want %q", c.name, c.globs, got, c.want)
		}
	}
}

func TestFilterBadGlob(t *testing.T) {
	if _, err := Filter([]string{"a.go"}, []string{"[a-"}); err == nil {
		t.Fatal("a broken glob must be an error, not a silent empty search")
	}
}
