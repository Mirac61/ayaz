// Lists the TODO lines of the project: a command with a name of its own, and read access the user has to allow.
package main

import (
	"bufio"
	"fmt"
	"io/fs"
	"os"
	"strings"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "commands" {
		fmt.Print(`{"commands":[{"id":"list","title":"List TODOs in the project"}],"read":true}`)
		return
	}
	var found []string
	_ = fs.WalkDir(os.DirFS("/"), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil || len(found) >= 20 {
			return nil
		}
		if d.IsDir() && (d.Name() == ".git" || d.Name() == "node_modules") {
			return fs.SkipDir
		}
		if !d.Type().IsRegular() {
			return nil
		}
		f, err := os.Open("/" + path)
		if err != nil {
			return nil
		}
		defer f.Close() //nolint:errcheck // only read
		lines := bufio.NewScanner(f)
		for n := 1; lines.Scan() && len(found) < 20; n++ {
			if _, rest, ok := strings.Cut(lines.Text(), "TODO"); ok {
				found = append(found, fmt.Sprintf("%s:%d TODO%s", path, n, rest))
			}
		}
		return nil
	})
	// stderr only: a list must not replace the text in the editor
	fmt.Fprintf(os.Stderr, "%d found: %s", len(found), strings.Join(found, " · "))
}
