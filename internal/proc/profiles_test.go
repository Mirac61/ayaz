package proc

import (
	"strings"
	"testing"
)

// Windows' PowerShell runs the script itself; there is none here, so the script is checked as text.
func TestAfterProfilesPowerShell(t *testing.T) {
	value, empty := "secret", ""
	run, env := AfterProfiles("prog arg", map[string]*string{"A": &value, "B": nil, "bad;name": &value, "e": &empty}, true)
	if run != "Invoke-Expression $env:AYAZ_RUN" {
		t.Errorf("command: %q", run)
	}
	want := "$env:A = $env:AYAZ_ENV_0\nRemove-Item Env:AYAZ_ENV_0\nRemove-Item -ErrorAction SilentlyContinue Env:B\nRemove-Item Env:AYAZ_RUN\nprog arg"
	if got := *env["AYAZ_RUN"]; got != want {
		t.Errorf("script:\n%q\nwant\n%q", got, want)
	}
	if *env["AYAZ_ENV_0"] != value || env["A"] == nil || env["B"] != nil {
		t.Errorf("environment: %v", env)
	}
}

func TestAfterProfilesKeepsItsOwnNamesApart(t *testing.T) {
	first, second, third := "first", "second", "third"
	_, env := AfterProfiles("prog", map[string]*string{"AYAZ_ENV_1": &first, "B": &second, "AYAZ_RUN": &third}, false)
	if *env["AYAZ_ENV_1"] != first || *env["AYAZ_RUN"] != third {
		t.Errorf("a configured variable was overwritten: %q %q", *env["AYAZ_ENV_1"], *env["AYAZ_RUN"])
	}
	if script := env["AYAZ_X_RUN"]; script == nil || strings.Contains(*script, "unset AYAZ_RUN\n") {
		t.Errorf("transport script: %v", env)
	}
}
