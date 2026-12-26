package harnessteam

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/yetone/alma/server-go/internal/router"
)

var validID = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

type result struct {
	Projects, Chats, Messages []map[string]any
	Chat                      map[string]any
}

func (t *team) register() {
	g := t.routes
	g.Handle("GET", "/api/workspaces", "team", false, t.catalog)
	g.Handle("GET", "/api/threads", "team", false, t.catalog)
	g.Handle("POST", "/api/threads", "team", false, t.create)
	g.Handle("GET", "/api/threads/:id", "team", false, t.detail)
	g.Handle("GET", "/api/threads/:id/messages", "team", false, t.detail)
	g.Handle("POST", "/api/threads/:id/send", "team", false, t.enqueue)
	g.Handle("GET", "/api/workspaces/:id/files", "team", false, t.alias("/api/projects/", "/tree"))
	g.Handle("GET", "/api/threads/:id/approvals", "team", false, t.alias("/api/chats/", "/approvals"))
	g.HandleWS("/ws/threads", "team", http.HandlerFunc(t.watch))
}

// Query a fixed Portal path with the current browser session. Never follow
// redirects or use generic API keys, cached responses or user-supplied URLs.
func (t *team) request(r *http.Request, path string, body any, out any) int {
	method := "GET"
	var buf bytes.Buffer
	if body != nil {
		method = "POST"
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return 400
		}
	}
	req, err := http.NewRequestWithContext(r.Context(), method, t.portal.String()+path, &buf)
	if err != nil {
		return 502
	}
	t.headers(r, req)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Del("If-None-Match")
	req.Header.Del("Range")
	res, err := t.client.Do(req)
	if err != nil {
		return 502
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return res.StatusCode
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return 502
	}
	if out != nil && json.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(out) != nil {
		return 502
	}
	return res.StatusCode
}

func (t *team) catalog(w http.ResponseWriter, r *http.Request, _ []byte, _ bool) error {
	var data result
	if code := t.request(r, "/api/team/catalog", nil, &data); code != 200 {
		fail(w, code)
		return nil
	}
	if r.URL.Path == "/api/workspaces" {
		counts := make(map[string]int)
		for _, c := range data.Chats {
			counts[rowString(c, "projectId")]++
		}
		for _, p := range data.Projects {
			p["threadCount"] = counts[rowString(p, "id")]
		}
		send(w, 200, projectRows(data.Projects))
	} else {
		filter := r.URL.Query().Get("workspaceId")
		if filter != "" {
			found := false
			for _, p := range data.Projects {
				if rowString(p, "id") == filter {
					found = true
					break
				}
			}
			if !found {
				fail(w, 403)
				return nil
			}
			subset := data.Chats[:0]
			for _, c := range data.Chats {
				if rowString(c, "projectId") == filter {
					subset = append(subset, c)
				}
			}
			data.Chats = subset
		}
		send(w, 200, threadRows(data.Chats))
	}
	return nil
}

func (t *team) detail(w http.ResponseWriter, r *http.Request, _ []byte, _ bool) error {
	id := router.Param(r, "id")
	if !validID.MatchString(id) {
		fail(w, 400)
		return nil
	}
	var data result
	if code := t.request(r, "/api/chats/"+id, nil, &data); code != 200 {
		fail(w, code)
		return nil
	}
	thread := threadDetail(data.Chat, data.Messages)
	if thread == nil || rowString(thread, "id") != id {
		fail(w, 502)
		return nil
	}
	if strings.HasSuffix(r.URL.Path, "/messages") {
		send(w, 200, thread["messages"])
	} else {
		send(w, 200, thread)
	}
	return nil
}

func readInput(w http.ResponseWriter, r *http.Request, v any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10))
	decoder.DisallowUnknownFields()
	if decoder.Decode(v) != nil || decoder.Decode(new(any)) != io.EOF {
		fail(w, 400)
		return false
	}
	return true
}

func (t *team) create(w http.ResponseWriter, r *http.Request, _ []byte, _ bool) error {
	var in struct{ WorkspaceID, Title string }
	if !readInput(w, r, &in) {
		return nil
	}
	if !validID.MatchString(in.WorkspaceID) {
		fail(w, 400)
		return nil
	}
	var data result
	if code := t.request(r, "/api/projects/"+in.WorkspaceID+"/chats", map[string]string{"title": in.Title}, &data); code != 201 {
		fail(w, code)
		return nil
	}
	row := threadRow(data.Chat)
	if row == nil {
		fail(w, 502)
		return nil
	}
	send(w, 201, row)
	return nil
}

func (t *team) enqueue(w http.ResponseWriter, r *http.Request, _ []byte, _ bool) error {
	id := router.Param(r, "id")
	if !validID.MatchString(id) {
		fail(w, 400)
		return nil
	}
	var in struct{ Text, ClientRequestID string }
	if !readInput(w, r, &in) {
		return nil
	}
	code := t.request(r, "/api/chats/"+id+"/queue", map[string]string{"prompt": in.Text, "id": in.ClientRequestID}, nil)
	if code != 200 {
		fail(w, code)
		return nil
	}
	send(w, 202, map[string]string{"threadId": id, "clientRequestId": in.ClientRequestID})
	return nil
}

func (t *team) alias(prefix, suffix string) router.Handler {
	return func(w http.ResponseWriter, r *http.Request, _ []byte, _ bool) error {
		id := router.Param(r, "id")
		if !validID.MatchString(id) {
			fail(w, 400)
			return nil
		}
		r.URL.Path = prefix + id + suffix
		r.URL.RawPath = ""
		t.proxy.ServeHTTP(w, r)
		return nil
	}
}
