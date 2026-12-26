package devcontainer

import (
	"context"
	"io"
	"net"
	"time"

	"github.com/Mirac61/ayaz/internal/proc"
)

// Proxy joins stdin/stdout to a TCP address. It runs inside the container as `ayaz-server proxy <addr>`, started by
// `docker exec -i`, so no port has to be published and the image needs no socat.
func Proxy(addr string, in io.Reader, out io.Writer) error {
	conn, err := net.Dial("tcp", addr)
	if err != nil {
		return err
	}
	defer conn.Close() //nolint:errcheck // the process ends here
	go func() {
		_, _ = io.Copy(conn, in)
		// the other side is gone: give the answer a moment, then end even if the server keeps the connection open
		if tcp, ok := conn.(*net.TCPConn); ok {
			_ = tcp.CloseWrite()
		}
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	}()
	_, err = io.Copy(out, conn)
	return err
}

// tunnel forwards every connection to l through one `docker exec` running command (the proxy).
func tunnel(ctx context.Context, l net.Listener, command []string) {
	for {
		conn, err := l.Accept()
		if err != nil {
			return
		}
		go func() {
			defer conn.Close() //nolint:errcheck // nothing to report to
			cmd := proc.ToolContext(ctx, "docker", command...)
			stdin, err := cmd.StdinPipe()
			if err != nil {
				return
			}
			cmd.Stdout = conn
			cmd.WaitDelay = time.Second
			go func() {
				_, _ = io.Copy(stdin, conn)
				_ = stdin.Close()
			}()
			_ = cmd.Run()
		}()
	}
}
