package harnessteam

import (
	"encoding/json"
	"strings"
	"testing"
)

// Exercise the serialized form, including Alma's nested jsonx objects.
func wireRows(t *testing.T, value any) []map[string]any {
	t.Helper()
	b, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(b), "excluded") {
		t.Fatal("projection copied a non-public field")
	}
	var rows []map[string]any
	if err = json.Unmarshal(b, &rows); err != nil || rows == nil {
		t.Fatal("expected a JSON array")
	}
	return rows
}

func TestProjectAndThreadProjection(t *testing.T) {
	const at = "2026-01-09T07:45:00.123Z"
	projects := wireRows(t, projectRows([]map[string]any{nil, {
		"id": "p", "name": "研究", "accessKind": "shared", "createdAt": at,
		"treePath": "excluded", "accessId": "excluded", "branchName": "excluded", "userId": "excluded",
	}, {"id": "archived", "archived": true}}))
	if len(projects) != 2 || projects[0]["id"] != "p" || projects[0]["path"] != "" ||
		projects[0]["showInList"] != true || projects[1]["showInList"] != false ||
		projects[0]["accessKind"] != "shared" || projects[0]["updatedAt"] != at {
		t.Fatal("workspace identity, path, archive or time projection")
	}
	rows := wireRows(t, threadRows([]map[string]any{{"id": "missing-project"}, {
		"id": "c", "projectId": "p", "title": "笔记", "createdAt": at, "status": "running",
		"preferredModel": "model", "preferredEffort": "medium", "fastMode": true,
		"codexThreadId": "excluded", "localSessionId": "excluded", "sourceChatId": "excluded",
		"metadata": map[string]any{"activePath": "excluded"},
	}, {"id": "c2", "projectId": "p", "preferredEffort": "excluded"}}))
	if len(rows) != 2 || rows[0]["id"] != "c" || rows[0]["workspaceId"] != "p" ||
		rows[0]["title"] != "笔记" || rows[0]["model"] != "model" || rows[0]["fastMode"] != true ||
		rows[0]["reasoningEffort"] != "medium" || rows[0]["isGenerating"] != true ||
		rows[1]["isGenerating"] != false || rows[1]["model"] != nil || rows[1]["reasoningEffort"] != nil {
		t.Fatal("expected independent thread identities and preferences")
	}
}

func TestThreadDetailUsesOnlyMatchingTextRows(t *testing.T) {
	chat := map[string]any{"id": "c", "projectId": "p"}
	const at = "2026-01-09T07:45:00.123Z"
	rows := []map[string]any{
		{"id": "m1", "role": "user", "chatId": "c", "content": "段落\n二", "createdAt": at},
		{"id": "other", "role": "assistant", "chatId": "different", "content": "excluded"},
		{"id": "missing", "role": "user", "content": "excluded"},
		{"id": "tool", "role": "tool", "chatId": "c", "content": "excluded"},
		{"id": "m2", "role": "assistant", "chatId": "c", "content": "<b>", "metadata": map[string]any{"raw": "excluded"}},
		{"id": "m3", "role": "error", "chatId": "c", "content": "中断", "turnId": "excluded"},
	}
	thread := wireRows(t, []map[string]any{threadDetail(chat, rows)})[0]
	path := thread["metadata"].(map[string]any)["activePath"].([]any)
	messages := thread["messages"].([]any)
	if len(path) != 3 || len(messages) != 3 {
		t.Fatal("unexpected message count")
	}
	for i, role := range []string{"user", "assistant", "system"} {
		id := []string{"m1", "m2", "m3"}[i]
		row := messages[i].(map[string]any)
		ui := row["message"].(map[string]any)
		part := ui["parts"].([]any)[0].(map[string]any)
		meta := row["metadata"].(map[string]any)
		if path[i] != id || row["id"] != id || row["threadId"] != "c" || ui["id"] != id ||
			ui["role"] != role || part["type"] != "text" || part["text"] != []string{"段落\n二", "<b>", "中断"}[i] ||
			meta["slotId"] != id || meta["depth"] != float64(i) ||
			(i == 0 && row["timestamp"] != at) || (i == 2 && meta["kind"] != "turn_error") {
			t.Fatalf("bad native message at index %d", i)
		}
	}
	if rows[5]["role"] != "error" || chat["messages"] != nil {
		t.Fatal("projection changed input")
	}
}

func TestEmptyProjectionUsesArrays(t *testing.T) {
	wireRows(t, projectRows(nil))
	wireRows(t, threadRows(nil))
	if threadDetail(nil, nil) != nil {
		t.Fatal("missing chat cannot produce a thread")
	}
	out := threadDetail(map[string]any{"id": "c", "projectId": "p"}, nil)
	wireRows(t, out["messages"])
	path, err := json.Marshal(out["metadata"].(map[string]any)["activePath"])
	if err != nil || string(path) != "[]" {
		t.Fatal("an empty chat needs an empty active path")
	}
}
