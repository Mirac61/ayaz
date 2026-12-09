package proc

import (
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
)

var envName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// AfterProfiles makes env win over the shell's profiles: the shell loads them, then runs a script that sets or removes
// the names again before cmd (POSIX shells hand it to /bin/sh, Windows' PowerShell runs it itself). The script travels
// in a variable, so no login shell has to quote it, and values stay in the environment, never in a command line.
func AfterProfiles(cmd string, env map[string]*string, powershell bool) (string, map[string]*string) {
	// a prefix under which no configured name collides (Windows ignores case), so the helpers overwrite none of them
	prefix := "AYAZ_"
	for slices.ContainsFunc(slices.Collect(maps.Keys(env)), func(name string) bool {
		upper := strings.ToUpper(name)
		return upper == prefix+"RUN" || strings.HasPrefix(upper, prefix+"ENV_")
	}) {
		prefix += "X_"
	}
	carrier := prefix + "RUN"
	start, done := `exec /bin/sh -c 'eval "$`+carrier+`"'`, "unset "+carrier+"\n"
	// command: a readonly name such as UID then only prints an error instead of ending the script before cmd
	remove := "command unset %s\n"
	set := "command export %[1]s=\"$%[2]s\"\nunset %[2]s\n"
	if powershell {
		start, done = "Invoke-Expression $env:"+carrier, "Remove-Item Env:"+carrier+"\n"
		remove = "Remove-Item -ErrorAction SilentlyContinue Env:%s\n"
		set = "$env:%[1]s = $env:%[2]s\nRemove-Item Env:%[2]s\n"
	}
	out := maps.Clone(env)
	var script strings.Builder
	for i, name := range slices.Sorted(maps.Keys(env)) {
		switch value := env[name]; {
		case !envName.MatchString(name):
			// stays out of the script, which would run it as code; the process environment still has it
		case value == nil:
			fmt.Fprintf(&script, remove, name)
		case powershell && *value == "":
			// PowerShell 5.1 removes a variable set to "", so it stays as the process got it and a profile's value wins
		default:
			helper := fmt.Sprintf("%sENV_%d", prefix, i)
			out[helper] = value
			fmt.Fprintf(&script, set, name, helper)
		}
	}
	script.WriteString(done + cmd)
	run := script.String()
	out[carrier] = &run
	return start, out
}
