// Single-file local server for BobGPT.
// The built web app (dist/) is embedded directly inside this binary at build time.
package main

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"
)

//go:embed all:dist
var embeddedFS embed.FS

func defaultPort() string {
	if p := strings.TrimSpace(os.Getenv("BOBGPT_PORT")); p != "" {
		return p
	}
	return "5173"
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func main() {
	port := flag.String("port", defaultPort(), "port to serve BobGPT on (default 5173, or BOBGPT_PORT)")
	noOpen := flag.Bool("no-open", false, "start the server without opening a browser")
	flag.Parse()

	addr := net.JoinHostPort("127.0.0.1", *port)
	url := fmt.Sprintf("http://localhost:%s", *port)

	// If BobGPT is already running on this port, just open the browser instead of failing.
	if conn, err := net.DialTimeout("tcp", addr, 300*time.Millisecond); err == nil {
		_ = conn.Close()
		fmt.Printf("BobGPT is already running at %s\n", url)
		if !*noOpen {
			openBrowser(url)
		}
		return
	}

	subFS, err := fs.Sub(embeddedFS, "dist")
	if err != nil {
		log.Fatalf("embedded assets missing: %v", err)
	}
	fileServer := http.FileServer(http.FS(subFS))

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		switch {
		case strings.HasPrefix(p, "/assets/"):
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		case p == "/" || p == "/index.html" || p == "/sw.js":
			w.Header().Set("Cache-Control", "no-cache")
		}
		if p == "/manifest.webmanifest" {
			w.Header().Set("Content-Type", "application/manifest+json")
		}
		fileServer.ServeHTTP(w, r)
	})

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("could not start on %s: %v", addr, err)
	}

	srv := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}

	fmt.Printf("BobGPT is running at %s\n", url)
	fmt.Println("Keep this window open while chatting (press Ctrl+C to stop).")

	if !*noOpen {
		go func() {
			time.Sleep(150 * time.Millisecond)
			openBrowser(url)
		}()
	}

	go func() {
		if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	fmt.Println("\nStopping BobGPT...")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
