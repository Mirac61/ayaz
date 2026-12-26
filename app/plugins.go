package app

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"

	"github.com/Mirac61/ayaz/internal/plugins"
)

func pluginDir() (string, error) {
	dir, err := configDir()
	return filepath.Join(dir, "plugins"), err
}

// Plugins names the WebAssembly plugins under <config>/plugins.
func (ConfigService) Plugins() ([]string, error) {
	dir, err := pluginDir()
	if err != nil {
		return nil, err
	}
	return plugins.List(dir)
}

// PluginSums maps every installed plugin to the sha256 of its file.
func (ConfigService) PluginSums() (map[string]string, error) {
	dir, err := pluginDir()
	if err != nil {
		return nil, err
	}
	return plugins.Sums(dir)
}

// RunPlugin hands text to one plugin and returns its answer.
func (ConfigService) RunPlugin(ctx context.Context, name, text string) (plugins.Result, error) {
	dir, err := pluginDir()
	if err != nil {
		return plugins.Result{}, err
	}
	return plugins.Run(ctx, dir, name, "", text, nil)
}

// PluginManifests maps every installed plugin to the commands it offers.
func (ConfigService) PluginManifests(ctx context.Context) (map[string]plugins.Manifest, error) {
	dir, err := pluginDir()
	if err != nil {
		return nil, err
	}
	names, err := plugins.List(dir)
	if err != nil {
		return nil, err
	}
	out := map[string]plugins.Manifest{}
	for _, name := range names {
		out[name] = plugins.Describe(ctx, dir, name)
	}
	return out, nil
}

// Which plugin files may read which project: "<sha256> <root>" lines, on this computer only.
const pluginReadFile = "plugin-read.json"

func pluginReads() ([]string, error) {
	dir, err := configDir()
	if err != nil {
		return nil, err
	}
	b, err := os.ReadFile(filepath.Join(dir, pluginReadFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var list []string
	err = json.Unmarshal(b, &list)
	return list, err
}

// RunPlugin runs one plugin command on text; the plugin may ask to read the workspace's folder.
func (s *WorkspaceService) RunPlugin(ctx context.Context, ws, name, command, text string) (plugins.Result, error) {
	dir, err := pluginDir()
	if err != nil {
		return plugins.Result{}, err
	}
	w, err := s.reg.Get(ws)
	if err != nil {
		return plugins.Result{}, err
	}
	allowed, err := pluginReads()
	if err != nil {
		return plugins.Result{}, err
	}
	return plugins.Run(ctx, dir, name, command, text, &plugins.Project{
		Root:    w.Root,
		Allowed: func(sum string) bool { return slices.Contains(allowed, sum+" "+w.Root) },
	})
}

// AllowPluginRead remembers that the plugin file with this sha256 may read the workspace's folder.
func (s *WorkspaceService) AllowPluginRead(ws, sum string) error {
	w, err := s.reg.Get(ws)
	if err != nil {
		return err
	}
	trustMu.Lock()
	defer trustMu.Unlock()
	list, err := pluginReads()
	if err != nil {
		return err
	}
	dir, err := configDir()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(append(list, sum+" "+w.Root), "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, pluginReadFile), b)
}

// RemovePlugin deletes one plugin; open windows drop its command.
func (c ConfigService) RemovePlugin(name string) error {
	dir, err := pluginDir()
	if err != nil {
		return err
	}
	if err := plugins.Remove(dir, name); err != nil {
		return err
	}
	c.ReloadPlugins()
	return nil
}

// ReloadPlugins tells every window to read the plugin folder again.
func (ConfigService) ReloadPlugins() { configChanged("plugins") }
