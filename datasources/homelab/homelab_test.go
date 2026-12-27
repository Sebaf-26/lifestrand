package homelab

import (
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestItem(t *testing.T) {
	item := entry{ID: "a", Time: 1790000000, Kind: "change", Text: "wiki: memory 2 GB → 4 GB", Node: "north"}.item(timeline.Entity{ID: 1})
	if item.ID != "a" || item.Timestamp.Unix() != 1790000000 || item.Metadata["Type"] != "homelab" || item.Metadata["Kind"] != "change" {
		t.Errorf("unexpected item: %+v", item)
	}
	if _, ok := item.Metadata["Failed"]; ok {
		t.Error("what went well should not be marked")
	}
	if (entry{ID: "a", Text: "no date"}).item(timeline.Entity{}) != nil {
		t.Error("an entry without a date should be skipped")
	}
}
