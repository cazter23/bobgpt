// Single-file local server for BobGPT.
// The built web app (dist/) is embedded directly inside this binary at build time.
package main

import (
	"bufio"
	"context"
	"embed"
	"flag"
	"fmt"
	"io"
	"io/fs"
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

// isBobGPTRunning checks whether the server already listening on addr is BobGPT itself
// (rather than some other local app that happens to occupy the same port).
func isBobGPTRunning(addr string) bool {
	client := &http.Client{Timeout: 400 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://%s/__bobgpt", addr))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 16))
	return err == nil && strings.TrimSpace(string(body)) == "bobgpt"
}

// pauseBeforeExit keeps the console window open on Windows when double-clicked,
// so fatal error messages remain readable instead of flashing shut.
func pauseBeforeExit() {
	if runtime.GOOS != "windows" {
		return
	}
	fi, err := os.Stdin.Stat()
	if err != nil || (fi.Mode()&os.ModeCharDevice) == 0 {
		return
	}
	fmt.Fprint(os.Stderr, "\nPress Enter to close...")
	_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
}

func fatal(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	pauseBeforeExit()
	os.Exit(1)
}

func main() {
	port := flag.String("port", defaultPort(), "port to serve BobGPT on (default 5173, or BOBGPT_PORT)")
	noOpen := flag.Bool("no-open", false, "start the server without opening a browser")
	flag.Parse()

	addr := net.JoinHostPort("127.0.0.1", *port)
	url := fmt.Sprintf("http://localhost:%s", *port)

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		if isBobGPTRunning(addr) {
			fmt.Printf("BobGPT is already running at %s\n", url)
			if !*noOpen {
				openBrowser(url)
			}
			return
		}
		fmt.Fprintf(os.Stderr, "Could not start BobGPT on port %s: another app is already using it (%v).\n", *port, err)
		fmt.Fprintf(os.Stderr, "Close that app to keep your saved chats on port %s, or run on another port:\n", *port)
		fmt.Fprintf(os.Stderr, "  bobgpt --port 5174\n")
		pauseBeforeExit()
		os.Exit(1)
	}

	subFS, err := fs.Sub(embeddedFS, "dist")
	if err != nil {
		_ = ln.Close()
		fatal("Embedded assets missing: %v", err)
	}
	fileServer := http.FileServer(http.FS(subFS))

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p == "/__bobgpt" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			_, _ = w.Write([]byte("bobgpt"))
			return
		}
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
			fatal("Server error: %v", err)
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
