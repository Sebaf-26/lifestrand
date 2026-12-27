package whatsapp

import (
	"encoding/json"
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestGatewayGraph(t *testing.T) {
	const input = `{"people":[{"id":"a@c.us","phone":"390000000001","picture":"media/a.jpg"}],"chats":[{"id":"1@g.us","name":"Gita","group":true,
		"members":[{"id":"a@c.us","phone":"390000000001","name":"Anna"},{"id":"b@lid","name":"Bruno"}],
		"messages":[
			{"id":"M1","timestamp":1790000000,"from_me":true,"text":"ciao"},
			{"id":"M2","timestamp":1790000001,"sender":{"id":"b@lid","name":"Bruno"},"text":"guarda","media":{"file":"media/../../x.jpg","type":"image/jpeg"}},
			{"id":"M3","timestamp":1790000002,"sender":{"id":"b@lid"}},
			{"id":"M4","timestamp":1790000003,"text":"senza mittente"}]}]}`
	var export gatewayExport
	if err := json.Unmarshal([]byte(input), &export); err != nil {
		t.Fatal(err)
	}
	if export.People[0].Picture != "media/a.jpg" {
		t.Errorf("unexpected picture: %q", export.People[0].Picture)
	}
	chat, owner := export.Chats[0], timeline.Entity{ID: 1}

	mine := chat.graph(chat.Messages[0], owner, timeline.DirEntry{})
	if mine.Item.Owner.ID != 1 || len(mine.Edges) != 2 {
		t.Errorf("my message should go to both members: owner %d, %d edges", mine.Item.Owner.ID, len(mine.Edges))
	}
	theirs := chat.graph(chat.Messages[1], owner, timeline.DirEntry{})
	if theirs.Item.Owner.Name != "Bruno" || len(theirs.Edges) != 3 { // attachment, me, Anna
		t.Errorf("unexpected message: owner %q, %d edges", theirs.Item.Owner.Name, len(theirs.Edges))
	}
	if theirs.Item.Metadata["Group"] != "Gita" {
		t.Errorf("unexpected metadata: %v", theirs.Item.Metadata)
	}
	for _, i := range []int{2, 3} {
		if chat.graph(chat.Messages[i], owner, timeline.DirEntry{}) != nil {
			t.Errorf("message %d should be skipped", i)
		}
	}
	if a := export.Chats[0].Members[0].entity().Attributes[0]; a.Name != timeline.AttributePhoneNumber || a.Value != "+390000000001" {
		t.Errorf("unexpected attribute: %v", a)
	}
}
