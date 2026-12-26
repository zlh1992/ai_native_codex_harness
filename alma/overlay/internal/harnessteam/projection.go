package harnessteam

import (
	"time"

	"github.com/yetone/alma/server-go/internal/jsonx"
	"github.com/yetone/alma/server-go/internal/threadshttp"
)

// These are views over an already authorized Portal response. Build new rows
// so that adding a field to Portal can never expose it here by accident.
func rowString(row map[string]any, key string) string {
	value, _ := row[key].(string)
	return value
}

func rowTimes(row map[string]any) (string, string) {
	created, updated := rowString(row, "createdAt"), rowString(row, "updatedAt")
	if _, err := time.Parse(time.RFC3339, created); err != nil {
		created = ""
	}
	if _, err := time.Parse(time.RFC3339, updated); err != nil {
		updated = created
	}
	return created, updated
}

func projectRows(rows []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		id := rowString(row, "id")
		if id == "" {
			continue
		}
		created, updated := rowTimes(row)
		archived, _ := row["archived"].(bool)
		project := map[string]any{
			"id": id, "name": rowString(row, "name"), "path": "",
			"isTemporary": false, "isSession": false, "isWorktree": false,
			"showInList": !archived, "archived": archived,
			"projectType": rowString(row, "projectType"), "accessKind": rowString(row, "accessKind"),
			"createdAt": created, "updatedAt": updated,
		}
		// Only a caller with this session's chat list can supply a count.
		if count, ok := row["threadCount"].(int); ok && count >= 0 {
			project["threadCount"] = count
		}
		out = append(out, project)
	}
	return out
}

func threadRow(chat map[string]any) map[string]any {
	id, workspace := rowString(chat, "id"), rowString(chat, "projectId")
	if id == "" || workspace == "" {
		return nil
	}
	created, updated := rowTimes(chat)
	fast, _ := chat["fastMode"].(bool)
	thread := map[string]any{
		"id": id, "workspaceId": workspace, "title": rowString(chat, "title"),
		"isGenerating": rowString(chat, "status") == "running",
		"fastMode":     fast, "metadata": map[string]any{},
		"createdAt": created, "updatedAt": updated,
	}
	if model := rowString(chat, "preferredModel"); model != "" {
		thread["model"] = model
	}
	if effort := rowString(chat, "preferredEffort"); threadshttp.IsValidReasoningEffort(effort) {
		thread["reasoningEffort"] = effort
	}
	return thread
}

func threadRows(rows []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		if thread := threadRow(row); thread != nil {
			out = append(out, thread)
		}
	}
	return out
}

func threadDetail(chat map[string]any, messages []map[string]any) map[string]any {
	thread := threadRow(chat)
	if thread == nil {
		return nil
	}
	id := rowString(thread, "id")
	out := make([]map[string]any, 0, len(messages))
	path := make([]string, 0, len(messages))
	for _, row := range messages {
		mid, role := rowString(row, "id"), rowString(row, "role")
		text, ok := row["content"].(string)
		if mid == "" || !ok || rowString(row, "chatId") != id {
			continue
		}
		// Portal history is linear. Every visible row occupies one slot
		// with one version, in the order returned by Portal.
		meta := map[string]any{"slotId": mid, "depth": len(path), "versionIndex": 0, "versionCount": 1}
		switch role {
		case "user", "assistant", "system":
		case "error":
			role = "system"
			meta["kind"] = "turn_error"
		default:
			continue
		}
		ui := jsonx.NewRecord(3)
		ui.Append("id", mid)
		ui.Append("role", role)
		ui.Append("parts", threadshttp.RoutineReplyParts(text, nil))
		created, updated := rowTimes(row)
		out = append(out, map[string]any{
			"id": mid, "threadId": id, "message": ui, "metadata": meta,
			"createdAt": created, "updatedAt": updated, "timestamp": created,
		})
		path = append(path, mid)
	}
	thread["metadata"] = map[string]any{"activePath": path}
	thread["messages"] = out
	return thread
}
