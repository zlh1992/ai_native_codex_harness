package harnessteam

import (
	"context"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/yetone/alma/server-go/internal/wshub"
)

type cursor struct {
	Event             int64
	UpdatedAt, Status string
}

// A private, read-only channel per subscription. Each tick rechecks the
// original session and access ID in Portal. Neither transcripts nor global
// event offsets are sent to browsers.
func (t *team) watch(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("threadId")
	if !validID.MatchString(id) {
		fail(w, 400)
		return
	}
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	read := func() (cursor, int) {
		deadline, stop := context.WithTimeout(ctx, 3*time.Second)
		defer stop()
		var state cursor
		status := t.request(r.WithContext(deadline), "/api/chats/"+id+"/cursor", nil, &state)
		return state, status
	}
	last, code := read()
	if code != 200 {
		fail(w, code)
		return
	}
	channel := &wshub.Channel{Name: "threads", ManualJoin: true, QueueSize: 4,
		OnClientMessage: func(c *wshub.Client, _ []byte) { c.Close(websocket.StatusPolicyViolation, "read only") },
		OnClientOpen: func(c *wshub.Client) error {
			go func() {
				signal := []byte(`{"type":"thread_updated"}`)
				c.Send(signal)
				tick := time.NewTicker(time.Second)
				defer tick.Stop()
				for {
					select {
					case <-ctx.Done():
						return
					case <-tick.C:
						next, status := read()
						if status != 200 {
							c.Close(websocket.StatusPolicyViolation, "access ended")
							return
						}
						if next != last {
							c.Send(signal)
							last = next
						}
					}
				}
			}()
			return nil
		},
	}
	channel.ServeHTTP(w, r)
}
