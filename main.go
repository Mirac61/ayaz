package main

import (
	"context"
	"embed"
	"log"
	"net/http"
	"os"
	"path/filepath"

	"github.com/Mirac61/ayaz/app"
	"github.com/Mirac61/ayaz/internal/devcontainer"
	"github.com/Mirac61/ayaz/internal/fsserve"
	"github.com/Mirac61/ayaz/internal/remote"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	if os.Getenv("WAILS_UPDATE_HELPER") == "1" {
		if newPath := os.Getenv("WAILS_UPDATE_NEW"); newPath != "" {
			_ = app.CleanAppleDouble(newPath)
		}
	}
	updater.HandleHelperMode()

	// inside a dev container: the other end of the tunnel. Its stdout carries bytes only.
	if len(os.Args) == 3 && os.Args[1] == "proxy" {
		if err := devcontainer.Proxy(os.Args[2], os.Stdin, os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}

	if len(os.Args) > 1 && os.Args[1] == "remote" {
		if len(os.Args) < 3 {
			log.Fatal("usage: ayaz remote [user@]host:/path")
		}
		target := os.Args[2]
		host, folder, err := remote.ParseTarget(target)
		if err != nil {
			log.Fatal(err)
		}
		sess, err := remote.Start(context.Background(), remote.Config{
			Target:  target,
			Version: app.AppVersion,
		})
		if err != nil {
			log.Fatal(err)
		}
		_ = app.RememberRemoteFolder(host, folder)
		defer app.CloseRemoteSession(sess)
		a := application.New(application.Options{
			Name:        "Ayaz",
			Description: "Keyboard-first code editor",
			Mac: application.MacOptions{
				ApplicationShouldTerminateAfterLastWindowClosed: true,
			},
			RawMessageHandler: app.RemoteMessage,
			ShouldQuit:        app.RemoteShouldQuit,
		})
		app.OpenRemoteWindow(a, sess, sess.LocalURL, host, folder)
		if err := a.Run(); err != nil {
			log.Fatal(err)
		}
		return
	}

	if len(os.Args) > 1 && os.Args[1] == "container" {
		folder, rebuild := ".", false
		for _, arg := range os.Args[2:] {
			if arg == "--rebuild" {
				rebuild = true
			} else {
				folder = arg
			}
		}
		sess, err := app.ContainerCLI(folder, rebuild)
		if err != nil {
			log.Fatal(err)
		}
		defer app.CloseRemoteSession(sess)
		for _, w := range sess.Warnings {
			log.Print(w)
		}
		a := application.New(application.Options{
			Name:        "Ayaz",
			Description: "Keyboard-first code editor",
			Mac: application.MacOptions{
				ApplicationShouldTerminateAfterLastWindowClosed: true,
			},
			RawMessageHandler: app.RemoteMessage,
			ShouldQuit:        app.RemoteShouldQuit,
		})
		abs, _ := filepath.Abs(folder)
		app.OpenRemoteWindow(a, sess, sess.LocalURL+"&kind=container", filepath.Base(abs), sess.Folder)
		if err := a.Run(); err != nil {
			log.Fatal(err)
		}
		return
	}

	// `ayaz file[:line]` goes to the running app and ends here; with --wait it ends once the file is closed there.
	cwd, _ := os.Getwd()
	req := app.ParseOpen(os.Args[1:], cwd)
	if req != nil && app.SendOpen(app.SocketPath(), *req) {
		return
	}
	ws := app.NewWorkspaceService(os.Args[1:])
	go app.CleanAttachments()
	if err := app.InitServerAuth(); err != nil {
		log.Fatal(err)
	}
	updateSvc := app.NewUpdateService()
	a := application.New(application.Options{
		Name:        "Ayaz",
		Description: "Keyboard-first code editor",
		Services: []application.Service{
			application.NewService(&app.PingService{}),
			application.NewService(ws),
			application.NewService(&app.ConfigService{}),
			application.NewService(app.NewGhostService()),
			application.NewService(updateSvc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
			Middleware: func(next http.Handler) http.Handler {
				return app.Guard(app.UploadMiddleware(ws.Registry())(app.MediaMiddleware(fsserve.Middleware(ws.Registry())(next))))
			},
		},
		ShouldQuit: ws.ShouldQuit, // Cmd+Q asks every window first, like its close button
		// remote and container windows ask to close with a raw message
		RawMessageHandler: app.RemoteMessage,
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	app.OnReady(a)
	app.ConfigureServerIdle(func() bool { return ws.ActiveSessions() > 0 }, a.Quit)
	app.CloseTabNotWindow(a)
	_ = updateSvc.Init(a)
	a.HandleStream("pty", ws.HandleTerminal)
	a.HandleStream("lsp", ws.HandleLSP)
	a.HandleStream("dap", ws.HandleDAP)
	a.HandleStream("acp", ws.HandleACP)
	a.HandleStream("search", ws.HandleSearch)
	a.HandleStream("notebook", ws.HandleNotebook)
	a.HandleStream("echo", app.HandleEcho)

	win := app.NewWindow(a, "", "/")
	defer app.ListenOpen(ws, win.ID(), req)()

	if err := a.Run(); err != nil {
		log.Fatal(err)
	}
}
