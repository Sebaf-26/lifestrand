package timeline

import (
	"context"
	"fmt"
	"testing"
)

// newConversationTestTimeline creates a group of 60 people, where the owner is among the recipients of
// their own messages too, and a chat with one person that is newer than the group.
func newConversationTestTimeline(t *testing.T) *Timeline {
	t.Helper()
	ctx := context.Background()
	tl, err := Create(ctx, t.TempDir())
	if err != nil {
		t.Fatalf("creating timeline: %v", err)
	}
	t.Cleanup(func() { _ = tl.Close() })

	tx, err := tl.db.WritePool.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.ExecContext(ctx, q, args...); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}

	const people, first = 60, 1000
	exec(`INSERT OR IGNORE INTO entity_types (id, name) VALUES (1, 'person')`)
	exec(`INSERT INTO data_sources (id, name, title) VALUES (9001, 'test_ds_a', 'A')`)
	exec(`INSERT OR IGNORE INTO relations (label, directed, subordinating) VALUES ('sent', 1, 0)`)
	for i := range people {
		exec(`INSERT INTO entities (id, type_id, name) VALUES (?, 1, ?)`, first+i, fmt.Sprintf("Person %d", i))
		exec(`INSERT INTO attributes (id, name, value) VALUES (?, 'phone', ?)`, first+i, fmt.Sprintf("+%d", first+i))
		exec(`INSERT INTO entity_attributes (entity_id, attribute_id) VALUES (?, ?)`, first+i, first+i)
	}
	message := func(id, sender int, to ...int) {
		t.Helper()
		exec(`INSERT INTO items (id, data_source_id, classification_id, attribute_id, timestamp, data_text)
			VALUES (?, 9001, (SELECT id FROM classifications WHERE name='message'), ?, ?, 'hello')`, id, sender, 100000+id*1000)
		for _, person := range to {
			exec(`INSERT INTO relationships (relation_id, from_item_id, to_attribute_id) VALUES ((SELECT id FROM relations WHERE label='sent'), ?, ?)`, id, person)
		}
	}
	var everyone []int
	for i := range people {
		everyone = append(everyone, first+i)
	}
	// the newest messages of the chat with one person use up the rows, so that the limit falls in the middle of the only message of the group
	message(1, first+2, everyone...)
	for i := range 970 {
		message(100+i, first+1, first)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	return tl
}

// What the list of conversations shows must be there when a conversation is opened.
func TestRecentConversationsCanBeLoaded(t *testing.T) {
	tl := newConversationTestTimeline(t)
	ctx := context.Background()

	convos, err := tl.RecentConversations(ctx, ItemSearchParams{Limit: 30})
	if err != nil {
		t.Fatal(err)
	}
	if len(convos) != 2 {
		t.Fatalf("expected 2 conversations, got %d", len(convos))
	}
	for i, expected := range []int{2, 60} {
		var ids []uint64
		seen := make(map[uint64]bool)
		for _, entity := range convos[i].Entities {
			if seen[entity.ID] {
				t.Errorf("conversation %d: entity %d is there more than once", i, entity.ID)
			}
			seen[entity.ID] = true
			ids = append(ids, entity.ID)
		}
		if len(ids) != expected {
			t.Errorf("conversation %d: expected %d people, got %d", i, expected, len(ids))
		}
		results, err := tl.LoadConversation(ctx, ItemSearchParams{EntityID: ids, Limit: 5})
		if err != nil {
			t.Fatal(err)
		}
		if len(results.Items) == 0 {
			t.Errorf("conversation %d has no messages", i)
		}
	}
}

// An ID that is repeated doesn't change who is in the conversation.
func TestLoadConversationRepeatedEntity(t *testing.T) {
	tl := newConversationTestTimeline(t)
	results, err := tl.LoadConversation(context.Background(), ItemSearchParams{EntityID: []uint64{1000, 1001, 1000}, Limit: 5})
	if err != nil {
		t.Fatal(err)
	}
	if len(results.Items) != 5 {
		t.Errorf("expected 5 messages, got %d", len(results.Items))
	}
}
