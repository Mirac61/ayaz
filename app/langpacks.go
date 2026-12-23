package app

import (
	"encoding/json"
	"errors"
	"log"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"unicode"
)

// platformCommands are install hints per platform, the keys of PlatformMap in editor/lspInstall.ts.
type platformCommands struct {
	All         string `json:"all,omitempty"`
	Darwin      string `json:"darwin,omitempty"`
	Windows     string `json:"windows,omitempty"`
	Linux       string `json:"linux,omitempty"`
	LinuxArch   string `json:"linux-arch,omitempty"`
	LinuxDebian string `json:"linux-debian,omitempty"`
	LinuxFedora string `json:"linux-fedora,omitempty"`
}

type packServer struct {
	Name    string            `json:"name,omitempty"`
	Command string            `json:"command,omitempty"`
	Install *platformCommands `json:"install,omitempty"`
}

type packFormatter struct {
	Command string            `json:"command,omitempty"`
	Install *platformCommands `json:"install,omitempty"`
}

// languagePack is <config>/languages/<id>/language.json. It holds commands, never code.
type languagePack struct {
	ID         string   `json:"id,omitempty"`
	Name       string   `json:"name,omitempty"`
	Version    string   `json:"version,omitempty"`
	Extensions []string `json:"extensions,omitempty"`
	LanguageID string   `json:"languageId,omitempty"`
	// LanguageIDs overrides LanguageID for single extensions (.c is "c", .cpp is "cpp").
	LanguageIDs     map[string]string `json:"languageIds,omitempty"`
	Server          *packServer       `json:"server,omitempty"`
	DebuggerInstall *platformCommands `json:"debuggerInstall,omitempty"`
	Formatter       *packFormatter    `json:"formatter,omitempty"`
	// Debugger is an adapter of dapAdapters.
	Debugger string `json:"debugger,omitempty"`
	// Tests is an adapter id of core/tests.ts.
	Tests string `json:"tests,omitempty"`
	// Problem says why the pack is skipped; "" when usable.
	Problem string `json:"-"`
}

var (
	packExtension = regexp.MustCompile(`^[a-z0-9_+-]{1,16}$`)
	packTests     = []string{"go", "js", "py"}
)

// listLanguagePacks reads every pack folder, the broken ones with their Problem.
func listLanguagePacks() ([]languagePack, error) {
	metas, err := listPacks("languages", "language.json")
	if err != nil {
		return nil, err
	}
	out := make([]languagePack, 0, len(metas))
	for _, m := range metas {
		p := languagePack{Problem: m.Problem}
		if m.Problem == "" {
			p, err = parseLanguagePack(m.JSON)
			if err != nil {
				p = languagePack{Problem: err.Error()}
			}
		}
		p.ID = m.ID
		out = append(out, p)
	}
	return out, nil
}

// languagePacks are the usable packs. Read on every call, so installing or removing one needs no restart.
func languagePacks() []languagePack {
	all, err := listLanguagePacks()
	if err != nil {
		log.Println("language packs:", err)
		return nil
	}
	return slices.DeleteFunc(all, func(p languagePack) bool {
		if p.Problem != "" {
			log.Printf("language pack %s: %s", p.ID, p.Problem)
		}
		return p.Problem != ""
	})
}

// parseLanguagePack is strict because the pack's commands run in a shell and are shown to the user first:
// whatever another JSON reader could see differently is refused.
func parseLanguagePack(text string) (languagePack, error) {
	var p languagePack
	var raw, read any
	if err := json.Unmarshal([]byte(text), &raw); err != nil {
		return p, errors.New("language.json is not valid JSON")
	}
	if !printable(raw) {
		return p, errors.New("control or invisible character in a value")
	}
	if err := json.Unmarshal([]byte(text), &p); err != nil {
		return p, errors.New("a field has the wrong type")
	}
	// Go matches keys without case ("Command" overrides "command"), so compare what was read with what is there.
	back, err := json.Marshal(p)
	if err != nil {
		return p, err
	}
	if err := json.Unmarshal(back, &read); err != nil {
		return p, err
	}
	if !reflect.DeepEqual(raw, read) {
		return p, errors.New("unknown or empty field")
	}
	if p.Name == "" || p.Version == "" || len(p.Extensions) == 0 {
		return p, errors.New("name, version and extensions are required")
	}
	// These head or label the confirmation dialog; unbounded they could push the commands out of sight.
	if len(p.Name) > 64 || len(p.Version) > 32 || len(p.Extensions) > 16 || (p.Server != nil && len(p.Server.Name) > 64) {
		return p, errors.New("name, version, server name or extension list is too long")
	}
	for _, ext := range p.Extensions {
		if !packExtension.MatchString(ext) {
			return p, errors.New("extensions are lower case and without the dot")
		}
	}
	for ext, id := range p.LanguageIDs {
		if !slices.Contains(p.Extensions, ext) || strings.TrimSpace(id) == "" {
			return p, errors.New("languageIds names one id per extension of the pack")
		}
	}
	if s := p.Server; s != nil && (strings.TrimSpace(s.Name) == "" || strings.TrimSpace(s.Command) == "" || p.LanguageID == "") {
		return p, errors.New("a server needs name, command and languageId")
	}
	if p.Formatter != nil && strings.TrimSpace(p.Formatter.Command) == "" {
		return p, errors.New("a formatter needs a command")
	}
	if _, ok := dapAdapters[p.Debugger]; p.Debugger != "" && !ok {
		return p, errors.New("unknown debugger")
	}
	if p.Tests != "" && !slices.Contains(packTests, p.Tests) {
		return p, errors.New("unknown tests")
	}
	return p, nil
}

// printable reports whether no key or string holds a newline, control, bidi or zero-width character.
func printable(v any) bool {
	switch v := v.(type) {
	case string:
		return strings.IndexFunc(v, func(r rune) bool { return !unicode.IsPrint(r) }) < 0
	case []any:
		return !slices.ContainsFunc(v, func(e any) bool { return !printable(e) })
	case map[string]any:
		for k, e := range v {
			if !printable(k) || !printable(e) {
				return false
			}
		}
	}
	return true
}
