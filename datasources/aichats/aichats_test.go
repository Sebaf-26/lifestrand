package aichats

import (
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestGraphs(t *testing.T) {
	imp := Importer{"claude", "Claude"}
	graphs := imp.graphs(chat{ID: "a", Title: "Focaccia", Messages: []message{
		{ID: "1", FromMe: true, Timestamp: 1790000000000, Text: "How long?"},
		{ID: "2", Timestamp: 1790000005000, Text: "**Two hours**"},
	}}, timeline.Entity{ID: 1})
	if len(graphs) != 2 {
		t.Fatalf("expected 2 messages, got %d", len(graphs))
	}
	question, answer := graphs[0].Item, graphs[1].Item
	if question.Owner.ID != 1 || question.Content.MediaType != "text/plain" {
		t.Errorf("unexpected question: %+v", question)
	}
	if answer.Owner.Name != "Claude" || answer.Content.MediaType != "text/markdown" || answer.Timestamp.UnixMilli() != 1790000005000 {
		t.Errorf("unexpected answer: %+v", answer)
	}
	for _, graph := range graphs {
		if len(graph.Edges) != 2 {
			t.Fatalf("expected the other side and the chat, got %d", len(graph.Edges))
		}
		if chat := graph.Edges[1].To.Item; chat.ID != "chat-a" || !chat.Timestamp.Equal(question.Timestamp) {
			t.Errorf("unexpected chat: %+v", chat)
		}
	}
}
