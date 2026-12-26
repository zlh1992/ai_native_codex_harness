package harnessteam

import (
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestTeamRequiresDedicatedLoopback(t *testing.T) {
	for _, args := range [][]string{
		{"-listen", "0.0.0.0:4311"}, {"-listen", "127.0.0.1:4310"},
		{"-portal", "http://localhost:4310"}, {"-portal", "http://127.0.0.1:4310/prefix"},
		{"-portal", "http://127.0.0.1:4310?query"}, {"-portal", "https://127.0.0.1:4310"}, {"serve"},
	} {
		if Run(args) == nil {
			t.Error("accepted unsafe startup options")
		}
	}
}

func TestTeamBoundary(t *testing.T) {
	target, _ := url.Parse("http://127.0.0.1:4310")
	host := "127.0.0.1:4311"
	server := newTeam(host, target)
	for _, tc := range []struct {
		method, path, origin string
		want                 int
	}{
		{"GET", "/", "", 200},
		{"GET", "/api/threads?portal_session=invalid", "", 401},
		{"GET", "/api/threads/%2F", "", 400},
		{"GET", "/api//threads", "", 400},
		{"POST", "/api/login", "", 403},
		{"GET", "/ws/threads", "", 403},
		{"GET", "/WS/threads", "", 403},
		{"GET", "/api/workspaces", "http://127.0.0.1:4310", 403},
		{"GET", "/api/settings", "", 404},
		{"POST", "/api/terminal/exec", "http://" + host, 404},
		{"GET", "/api/internal/channels/wechat/events", "", 404},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.Host = host
		if tc.origin != "" {
			r.Header.Set("Origin", tc.origin)
		}
		w := httptest.NewRecorder()
		server.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s %s: got %d, want %d", tc.method, tc.path, w.Code, tc.want)
		}
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.Host = "localhost:4311"
	w := httptest.NewRecorder()
	server.ServeHTTP(w, r)
	if w.Code != 421 {
		t.Error("unexpected Host accepted")
	}
}
