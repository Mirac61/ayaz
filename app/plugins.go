package app

import (
	"context"
	"path/filepath"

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
	return plugins.Run(ctx, dir, name, text)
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
