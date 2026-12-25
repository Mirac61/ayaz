package app

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
	"github.com/Mirac61/ayaz/internal/watch"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ConfigService reads the user's settings from <UserConfigDir>/ayaz/
// (macOS: ~/Library/Application Support/ayaz, Linux: ~/.config/ayaz), or from $AYAZ_CONFIG_DIR (E2E).
type ConfigService struct{}

// ConfigChange is the "config:changed" event payload: settings.json, keymap.json or snippets.json was saved,
// "languages" for an installed or removed language pack, "plugins" to read the plugin folder again, "themes" or "icons" for an
// installed or removed pack.
type ConfigChange struct {
	File string `json:"file"`
}

// Keymap returns keymap.json as text, "" if there is none. The frontend parses and checks it.
func (ConfigService) Keymap() (string, error) { return readConfig("keymap.json") }

// Settings returns settings.json as text, "" if there is none. The frontend parses and checks it.
func (ConfigService) Settings() (string, error) { return readConfig("settings.json") }

// textWriteMu makes check-then-replace one step: SaveSettings and WriteText write the same settings.json.
var textWriteMu sync.Mutex

// SaveSettings replaces settings.json (the Git panel's "Hide history"). The frontend edits and checks the text;
// was is what it read, so a save made meanwhile is not overwritten.
func (c ConfigService) SaveSettings(was, text string) error {
	textWriteMu.Lock()
	defer textWriteMu.Unlock()
	dir, err := c.Folder()
	if err != nil {
		return err
	}
	now, err := readConfig("settings.json")
	if err != nil {
		return err
	}
	if now != was {
		return errors.New("settings.json changed meanwhile, try again")
	}
	link := filepath.Join(dir, "settings.json")
	// a linked dotfile stays a link
	file, err := filepath.EvalSymlinks(link)
	if err != nil {
		return err
	}
	st, err := os.Stat(file)
	if err != nil {
		return err
	}
	if err := writeAtomic(file, []byte(text)); err != nil {
		return err
	}
	// the temp file is 0600
	if err := os.Chmod(file, st.Mode().Perm()); err != nil {
		return err
	}
	// the watcher only sees the config folder, so a write through a link to elsewhere is announced here
	if l, err := os.Lstat(link); err == nil && l.Mode()&os.ModeSymlink != 0 {
		configChanged("settings.json")
	}
	return nil
}

func configChanged(file string) {
	if a := application.Get(); a != nil {
		a.Event.Emit("config:changed", ConfigChange{File: file})
	}
}

// Snippets returns snippets.json as text, "" if there is none. The frontend parses and checks it.
func (ConfigService) Snippets() (string, error) { return readConfig("snippets.json") }

// The defaults, each explained: what Folder writes when there is no settings.json yet.
//
//go:embed settings.default.json
var defaultSettings []byte

// keymap.json's counterpart: no bindings yet, the format explained.
//
//go:embed keymap.default.json
var defaultKeymap []byte

// snippets.json's counterpart: no snippets yet, the format explained.
//
//go:embed snippets.default.json
var defaultSnippets []byte

// agents.default.md explains the config folder to an AI model; the templates above are appended to it.
//
//go:embed agents.default.md
var agentsIntro string

// The first line of AGENTS.md: a file that still starts with it is Ayaz's and is rewritten to match the version.
const agentsMarker = "<!-- Written by Ayaz on every start. Delete this line to keep your own version. -->"

// writeAgentDocs writes AGENTS.md, and a CLAUDE.md pointing to it, into the config folder. The user's own files stay.
func writeAgentDocs(dir string) error {
	doc := agentsIntro
	for _, t := range []struct {
		name string
		text []byte
	}{{"settings.json", defaultSettings}, {"keymap.json", defaultKeymap}, {"snippets.json", defaultSnippets}} {
		doc += "\n## Template: " + t.name + "\n\n```jsonc\n" + string(t.text) + "```\n"
	}
	file := filepath.Join(dir, "AGENTS.md")
	old, err := os.ReadFile(file)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err != nil || strings.HasPrefix(string(old), agentsMarker) {
		if err := os.WriteFile(file, []byte(doc), 0o644); err != nil {
			return err
		}
	}
	file = filepath.Join(dir, "CLAUDE.md")
	if _, err := os.Lstat(file); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return os.WriteFile(file, []byte("@AGENTS.md\n"), 0o644)
}

// Folder creates the config folder, settings.json, keymap.json and snippets.json (explained) if missing, and returns the folder.
func (ConfigService) Folder() (string, error) {
	dir, err := userDir()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	// "{\n}\n" is what the first version of Folder wrote: still untouched, so it gets the explained defaults too.
	for name, text := range map[string][]byte{"settings.json": defaultSettings, "keymap.json": defaultKeymap, "snippets.json": defaultSnippets} {
		file := filepath.Join(dir, name)
		if b, err := os.ReadFile(file); err == nil && string(b) != "{\n}\n" {
			continue
		} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
		if err := os.WriteFile(file, text, 0o644); err != nil {
			return "", err
		}
	}
	return dir, nil
}

// DocsFolder writes the in-app docs (file name → Markdown, sent by the frontend) to <config>/docs and returns the folder.
// Written on every call, so the files match the running version. Only plain *.md names are accepted.
func (ConfigService) DocsFolder(files map[string]string) (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	dir = filepath.Join(dir, "docs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	for name, text := range files {
		if name != filepath.Base(name) || filepath.Ext(name) != ".md" {
			return "", errors.New("docs: bad file name " + name)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			return "", err
		}
	}
	return dir, nil
}

const (
	maxAttachment = 20 << 20
	attachmentTTL = 7 * 24 * time.Hour
)

// Attachment saves a file the user dropped into the agent's question to <config>/attachments and returns its absolute
// path, so it can be sent to the agent as a resource_link (ACP carries no binary file block). The name is cleaned; the
// stamp keeps two drops of the same name apart. At most 20 MB.
func (ConfigService) Attachment(name string, base64Data string) (string, error) {
	if base64.StdEncoding.DecodedLen(len(base64Data)) > maxAttachment {
		return "", errAttachmentTooBig
	}
	raw, err := base64.StdEncoding.DecodeString(base64Data)
	if err != nil {
		return "", errors.New("attachment: bad data")
	}
	return saveAttachment(name, bytes.NewReader(raw))
}

var errAttachmentTooBig = errors.New("attachment: larger than 20 MB")

// saveAttachment copies at most 20 MB from r into a new file under <config>/attachments.
func saveAttachment(name string, r io.Reader) (string, error) {
	dir, err := configDir()
	if err != nil {
		return "", err
	}
	dir = filepath.Join(dir, "attachments")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// only the base name, and only plain characters: the name comes from a file dialog or a drop
	name = filepath.Base(strings.TrimSpace(name))
	var b strings.Builder
	for _, r := range name {
		if r == '.' || r == '-' || r == '_' || r == ' ' || (r >= '0' && r <= '9') || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || r > 127 {
			b.WriteRune(r)
		}
	}
	name = strings.TrimSpace(b.String())
	if name == "" || name == "." || name == ".." {
		name = "file"
	}
	// CreateTemp: the random part keeps two drops of the same name within one second apart (0600, like before)
	f, err := os.CreateTemp(dir, time.Now().Format("20060102-150405")+"-*-"+name)
	if err != nil {
		return "", err
	}
	path := f.Name()
	n, err := io.Copy(f, io.LimitReader(r, maxAttachment+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil && n > maxAttachment {
		err = errAttachmentTooBig
	}
	if err != nil {
		// no half-written attachment behind a path nobody gets
		os.Remove(path)
		return "", err
	}
	return path, nil
}

// CleanAttachments removes dropped files older than a week; the agent only needs them for the question they went with.
func CleanAttachments() { cleanAttachmentsBefore(time.Now()) }

func cleanAttachmentsBefore(now time.Time) {
	dir, err := configDir()
	if err != nil {
		return
	}
	dir = filepath.Join(dir, "attachments")
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if info, err := e.Info(); err == nil && info.Mode().IsRegular() && now.Sub(info.ModTime()) > attachmentTTL {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// ReadBase64 reads a file the user dropped on the agent panel, so an image can be shown and sent as an image block.
// Only regular files, and no more than 20 MB.
func (ConfigService) ReadBase64(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !st.Mode().IsRegular() {
		return "", errors.New("not a file")
	}
	// the limit is on the read, not the size the stat saw: a file that grew meanwhile still stops at 20 MB
	b, err := io.ReadAll(io.LimitReader(f, 20<<20+1))
	if err != nil {
		return "", err
	}
	if len(b) > 20<<20 {
		return "", errors.New("file is larger than 20 MB")
	}
	return base64.StdEncoding.EncodeToString(b), nil
}

// OpenSettings opens a window on the config folder with settings.json (Cmd+,), or brings the open one to the front.
func (ConfigService) OpenSettings() {
	a := application.Get()
	if w, ok := a.Window.GetByName("settings"); ok {
		w.UnMinimise()
		w.Show()
		w.Focus()
		return
	}
	NewWindow(a, "settings", "/?settings")
}

// ServiceStartup watches the config folder, so a saved settings.json, keymap.json or snippets.json applies without a restart.
func (ConfigService) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	dir, err := configDir()
	if err != nil {
		return nil // no config folder: nothing to watch, the defaults apply
	}
	err = watchConfig(ctx, dir, configChanged)
	if err != nil {
		log.Printf("watch config: %v", err)
	}
	syncCtx = ctx
	if synced := syncFolder(dir); synced != "" {
		watchSync(synced)
	}
	// after watchConfig, which creates the folder
	if err := writeAgentDocs(dir); err != nil {
		log.Printf("write AGENTS.md: %v", err)
	}
	return nil
}

var (
	syncCtx  context.Context
	stopSync context.CancelFunc
)

// watchSync watches the sync folder instead of the one watched before. One that is not there is left alone.
func watchSync(dir string) {
	if syncCtx == nil {
		return
	}
	if stopSync != nil {
		stopSync()
	}
	var ctx context.Context
	ctx, stopSync = context.WithCancel(syncCtx)
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return
	}
	if err := watchConfig(ctx, dir, configChanged); err != nil {
		log.Printf("watch sync folder: %v", err)
	}
}

// watchConfig calls fn with "settings.json", "keymap.json" or "snippets.json" each time one changes under dir (created if missing).
func watchConfig(ctx context.Context, dir string, fn func(file string)) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if real, err := filepath.EvalSymlinks(dir); err == nil {
		dir = real // macOS: events carry /private/var for /var
	}
	return watch.Start(ctx, dir, func(b watch.Batch) {
		for _, f := range []string{"settings.json", "keymap.json", "snippets.json"} {
			if b.Rescan || slices.Contains(b.Paths, f) {
				fn(f)
			}
		}
	})
}

func configDir() (string, error) {
	if d := os.Getenv("AYAZ_CONFIG_DIR"); d != "" {
		return d, nil
	}
	dir, err := os.UserConfigDir()
	return filepath.Join(dir, "ayaz"), err
}

// readConfig reads one file: the three settings files from where they are synced, everything else from this computer.
func readConfig(name string) (string, error) {
	dir, err := configDir()
	if slices.Contains(syncedFiles, name) {
		dir, err = userDir()
	}
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(filepath.Join(dir, name))
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	return string(b), err
}

// HasTool reports whether a program (go, npm, rustup) is on the developer PATH, for the "Install" button of a missing
// language server. Only bare names count: a path would let the page probe the file system.
func (ConfigService) HasTool(name string) bool {
	if name == "" || strings.ContainsAny(name, `/\`) {
		return false
	}
	_, err := proc.LookPath(name)
	return err == nil
}
