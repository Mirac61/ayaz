package proc

import (
	"log"
	"os/exec"
	"time"
)

// End asks the command's process group to end and returns once it is reaped. A program that ignores SIGTERM gets
// SIGKILL after grace, also when its parent has already exited. The second wait is bounded too, so a stuck child
// cannot hang the app on quit.
func End(cmd *exec.Cmd, grace time.Duration) {
	Terminate(cmd)
	done := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(done)
	}()
	await(cmd, done, grace)
}

// EndWaited is End for a command whose Wait another goroutine owns; done closes once that Wait returned.
func EndWaited(cmd *exec.Cmd, done <-chan struct{}, grace time.Duration) {
	select {
	case <-done:
		// taskkill must not run on a reaped PID, so only the survivors are ended here
	default:
		Terminate(cmd)
	}
	await(cmd, done, grace)
}

// await gives the terminated command grace to exit, then kills it. Programs it started that outlive it are ended too.
func await(cmd *exec.Cmd, done <-chan struct{}, grace time.Duration) {
	select {
	case <-done:
		endSurvivors(cmd, grace)
		return
	case <-time.After(grace):
	}
	if err := Kill(cmd); err != nil {
		log.Println("proc: kill:", err)
	}
	select {
	case <-done:
	case <-time.After(grace):
		log.Println("proc: still running after kill, not waiting any longer")
	}
}
