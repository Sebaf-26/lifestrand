package github

import (
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestActivityItem(t *testing.T) {
	item := activityEntry{ID: "a", Time: 1790000000, Kind: "commit", Text: "Fix the header", Repository: "garden"}.item(timeline.Entity{ID: 1})
	if item.ID != "a" || item.Timestamp.Unix() != 1790000000 || item.Metadata["Type"] != "github" || item.Metadata["Repository"] != "garden" {
		t.Errorf("unexpected item: %+v", item)
	}
	if _, ok := item.Metadata["URL"]; ok {
		t.Error("an empty address should not be kept")
	}
	if (activityEntry{ID: "a", Text: "no date"}).item(timeline.Entity{}) != nil {
		t.Error("an entry without a date should be skipped")
	}
}
