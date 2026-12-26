// Package harnessteam is an opt-in Alma server mode. No personal database,
// Node process, device pairing, global replay cache or shared event bus.
package harnessteam

import (
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/yetone/alma/server-go/internal/originguard"
	"github.com/yetone/alma/server-go/internal/router"
)

//go:embed ui
var assets embed.FS

type team struct {
	host, prefix string
	portal       *url.URL
	routes       *router.Registry
	client       *http.Client
	proxy        *httputil.ReverseProxy
}

func loopback(addr string, allowZero bool) bool {
	host, port, err := net.SplitHostPort(addr)
	n, parseErr := strconv.ParseUint(port, 10, 16)
	return err == nil && parseErr == nil && host == "127.0.0.1" && (n != 0 || allowZero) && strconv.Itoa(int(n)) == port
}

func Run(args []string) error {
	flags := flag.NewFlagSet("alma-server team", flag.ContinueOnError)
	listen := flags.String("listen", "127.0.0.1:4311", "team address (IPv4 loopback only)")
	backend := flags.String("portal", "http://127.0.0.1:4310", "local Portal origin")
	if err := flags.Parse(args); err != nil {
		return err
	}
	target, err := url.Parse(*backend)
	if flags.NArg() != 0 || err != nil || !loopback(*listen, true) || !loopback(target.Host, false) || *backend != "http://"+target.Host || *listen == target.Host {
		return errors.New("expected distinct 127.0.0.1:port and http://127.0.0.1:port")
	}
	ln, err := net.Listen("tcp4", *listen)
	if err != nil {
		return err
	}
	defer ln.Close()
	host := ln.Addr().String()
	if host == target.Host {
		return errors.New("refusing proxy loop")
	}
	server := &http.Server{Handler: newTeam(host, target), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10}
	fmt.Println("Alma team http://" + host)
	return server.Serve(ln)
}

func newTeam(host string, portal *url.URL) *team {
	transport := &http.Transport{DialContext: (&net.Dialer{Timeout: 3 * time.Second}).DialContext, IdleConnTimeout: 30 * time.Second, MaxIdleConnsPerHost: 16}
	t := &team{host: host, prefix: "alma_team_" + strings.Split(host, ":")[1] + "_", portal: portal, routes: router.New("all"),
		client: &http.Client{Transport: transport, Timeout: 45 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	t.proxy = &httputil.ReverseProxy{Transport: transport, Rewrite: func(p *httputil.ProxyRequest) {
		p.SetURL(portal)
		t.headers(p.In, p.Out)
	}, ModifyResponse: func(res *http.Response) error {
		cookies := res.Cookies()
		res.Header.Del("Set-Cookie")
		for _, c := range cookies {
			if sessionName.MatchString(c.Name) && c.HttpOnly && c.Domain == "" {
				c.Name = t.prefix + c.Name
				res.Header.Add("Set-Cookie", c.String())
			}
		}
		return nil
	}, ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) { fail(w, 502) }}
	t.register()
	return t
}

var sessionName = regexp.MustCompile("^codex_harness_session(_[a-f0-9]{32})?$")

// Limit forwarding to the team instance. Never borrow a Portal login from a
// different port, propagate proxy metadata, or accept an API bearer token.
func (t *team) headers(in, out *http.Request) {
	out.Header = make(http.Header)
	for _, key := range []string{"Content-Type", "Accept", "User-Agent", "X-CSRF-Token", "X-Portal-Session", "Last-Event-ID", "Range", "If-None-Match", "If-Match", "X-Confirm-Project-Id"} {
		if v := in.Header.Get(key); v != "" {
			out.Header.Set(key, v)
		}
	}
	if in.Header.Get("Origin") != "" {
		out.Header.Set("Origin", t.portal.String())
	}
	for _, c := range in.Cookies() {
		if name, ok := strings.CutPrefix(c.Name, t.prefix); ok && sessionName.MatchString(name) {
			out.AddCookie(&http.Cookie{Name: name, Value: c.Value})
		}
	}
}

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int) {
	send(w, status, map[string]string{"error": http.StatusText(status)})
}

var allowedPortal = regexp.MustCompile("^/(employee|boss(/(login|workbench|wechat-instruction))?|assets/[0-9a-f]{20}/(vendor/)?[a-zA-Z0-9.-]+|api/(health|login|logout|boss/login|employee/login|(me|tasks|admin|projects|memories|chats)(/.*)?))$")
var safePath = regexp.MustCompile("^/[a-zA-Z0-9_./-]*$")

func (t *team) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.Host != t.host || r.URL.IsAbs() {
		fail(w, 421)
		return
	}
	p := r.URL.Path
	if !safePath.MatchString(p) || r.URL.EscapedPath() != p || strings.Contains(p, "..") || strings.Contains(p, "//") || strings.Contains(p, "/.") {
		fail(w, 400)
		return
	}
	origins := r.Header.Values("Origin")
	if len(origins) > 1 || (len(origins) == 1 && origins[0] != "http://"+t.host) ||
		(len(origins) == 0 && (r.Method != "GET" || strings.HasPrefix(strings.ToLower(p), "/ws/"))) {
		fail(w, 403)
		return
	}
	// The full employee H5 passes a tab selector in raw file and SSE URLs.
	// Team projections have no selector query protocol. Do not silently
	// downgrade such a request to the default cookie.
	if !allowedPortal.MatchString(p) && r.URL.Query().Has("portal_session") {
		fail(w, 401)
		return
	}
	if originguard.Refuse(w, r) {
		return
	}
	if r.Method == "GET" {
		if ws := t.routes.LookupWS(r); ws != nil {
			ws.Handler.ServeHTTP(w, r)
			return
		}
		if f, ok := map[string]string{"/": "index.html", "/team/app.js": "app.js", "/team/style.css": "style.css"}[p]; ok {
			data, err := assets.ReadFile("ui/" + f)
			if err != nil {
				fail(w, 500)
				return
			}
			w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' ws://"+t.host+"; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
			w.Header().Set("Referrer-Policy", "no-referrer")
			w.Header().Set("Content-Type", map[string]string{"index.html": "text/html", "app.js": "text/javascript", "style.css": "text/css"}[f]+"; charset=utf-8")
			_, _ = w.Write(data)
			return
		}
	}
	if r.Header.Get("Upgrade") != "" {
		fail(w, 404)
		return
	}
	if route := t.routes.Lookup(r); route != nil {
		if err := route.Handler(w, r, nil, false); err != nil {
			fail(w, 502)
		}
		return
	}
	if allowedPortal.MatchString(p) {
		t.proxy.ServeHTTP(w, r)
		return
	}
	fail(w, 404)
}
