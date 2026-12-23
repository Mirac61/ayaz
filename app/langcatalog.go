package app

import (
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"sync"

	"github.com/Mirac61/ayaz/internal/proc"
)

// A language pack's commands run in a shell, so installing one takes two steps: PreviewLanguagePack downloads and
// checks the file and hands out every command in it, InstallLanguagePack writes exactly those bytes.

// PackCommand is one command of a language pack, as the confirmation shows it.
type PackCommand struct {
	Label   string `json:"label"`
	Command string `json:"command"`
}

// LanguagePreview is what the user confirms; SHA256 names the bytes that will be installed.
type LanguagePreview struct {
	ID       string        `json:"id"`
	Name     string        `json:"name"`
	Version  string        `json:"version"`
	SHA256   string        `json:"sha256"`
	Commands []PackCommand `json:"commands"`
}

// InstalledLanguage is one folder under <config>/languages; Problem says why it is skipped.
type InstalledLanguage struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version string `json:"version"`
	Problem string `json:"problem"`
	// What the pack switches on in the app; all empty for a skipped one.
	Extensions []string `json:"extensions"`
	LanguageID string   `json:"languageId"`
	// LanguageIDs overrides LanguageID for single extensions.
	LanguageIDs map[string]string `json:"languageIds"`
	Server      string            `json:"server"`
	ServerCmd   string            `json:"serverCommand"`
	Formatter   string            `json:"formatter"`
	Debugger    string            `json:"debugger"`
	Tests       string            `json:"tests"`
	// Install holds the install hints by program name, each by platform.
	Install map[string]map[string]string `json:"install"`
}

// previewed holds the checked files that were shown and not yet installed, by id and sha256.
var previewed = struct {
	sync.Mutex
	files map[string][]byte
}{files: map[string][]byte{}}

// PreviewLanguagePack downloads one language pack of the catalogue and returns every command it names.
func (ConfigService) PreviewLanguagePack(id string) (LanguagePreview, error) {
	var out LanguagePreview
	entry, err := catalogEntry("languages", id)
	if err != nil {
		return out, err
	}
	data, err := downloadPackFile(entry.File, "languages", id)
	if err != nil {
		return out, err
	}
	if err := checkPackID(data, id); err != nil {
		return out, err
	}
	pack, err := parseLanguagePack(string(data))
	if err != nil {
		return out, err
	}
	out = LanguagePreview{ID: id, Name: pack.Name, Version: pack.Version, SHA256: entry.File.SHA256, Commands: packCommands(pack)}
	previewed.Lock()
	defer previewed.Unlock()
	previewed.files[id+"/"+out.SHA256] = data
	return out, nil
}

// packCommands lists every command of a pack, the install commands of all platforms included.
func packCommands(p languagePack) []PackCommand {
	out := []PackCommand{}
	add := func(label, command string) {
		if command != "" {
			out = append(out, PackCommand{Label: label, Command: command})
		}
	}
	install := func(what string, c *platformCommands) {
		// Through JSON, so a platform added to the struct cannot be left out of the confirmation.
		raw, _ := json.Marshal(c)
		var byPlatform map[string]string
		_ = json.Unmarshal(raw, &byPlatform)
		for _, platform := range slices.Sorted(maps.Keys(byPlatform)) {
			add(what+" ("+platform+")", byPlatform[platform])
		}
	}
	if s := p.Server; s != nil {
		// The name says which server it replaces.
		add(`Language server "`+s.Name+`"`, s.Command)
		install("Install language server", s.Install)
	}
	if f := p.Formatter; f != nil {
		add("Formatter for ."+strings.Join(p.Extensions, " ."), f.Command)
		install("Install formatter", f.Install)
	}
	install("Install debugger", p.DebuggerInstall)
	return out
}

// InstallLanguagePack writes the previewed file with this sha256; it never downloads.
func (ConfigService) InstallLanguagePack(id, sha256 string) error {
	key := id + "/" + sha256
	previewed.Lock()
	defer previewed.Unlock()
	data, ok := previewed.files[key]
	if !ok {
		return errors.New("this language pack was not shown for confirmation; open it again")
	}
	if err := replacePack("languages", id, map[string][]byte{"language.json": data}); err != nil {
		return err
	}
	delete(previewed.files, key)
	configChanged("languages")
	return nil
}

// InstalledLanguages lists <config>/languages, the broken packs too, so they can be removed.
func (ConfigService) InstalledLanguages() ([]InstalledLanguage, error) {
	packs, err := listLanguagePacks()
	if err != nil {
		return nil, err
	}
	out := make([]InstalledLanguage, 0, len(packs))
	for _, p := range packs {
		out = append(out, installedLanguage(p))
	}
	return out, nil
}

func installedLanguage(p languagePack) InstalledLanguage {
	out := InstalledLanguage{
		ID: p.ID, Name: p.Name, Version: p.Version, Problem: p.Problem,
		Extensions: p.Extensions, LanguageID: p.LanguageID, LanguageIDs: p.LanguageIDs, Debugger: p.Debugger, Tests: p.Tests,
		Install: map[string]map[string]string{},
	}
	install := func(program string, c *platformCommands) {
		if program == "" || c == nil {
			return
		}
		var byPlatform map[string]string
		raw, _ := json.Marshal(c)
		_ = json.Unmarshal(raw, &byPlatform)
		out.Install[program] = byPlatform
	}
	if s := p.Server; s != nil {
		out.Server, out.ServerCmd = s.Name, s.Command
		install(s.Name, s.Install)
	}
	if f := p.Formatter; f != nil {
		out.Formatter = f.Command
		install(proc.ProgramOf(stripLeadingEnv(f.Command)), f.Install)
	}
	install(dapAdapters[p.Debugger].binary, p.DebuggerInstall)
	return out
}

// RemoveLanguagePack deletes one pack folder; a missing one is not an error.
func (ConfigService) RemoveLanguagePack(id string) error {
	if err := removePack("languages", "language", id); err != nil {
		return err
	}
	configChanged("languages")
	return nil
}
