package tlzapp

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/timelinize/timelinize/timeline"
)

func TestReceiveUpload(t *testing.T) {
	dir := t.TempDir()
	send := func(offset int64, piece string, expect int64) {
		t.Helper()
		got, err := receiveUpload(dir, "a.zip", 10, offset, strings.NewReader(piece))
		if err != nil {
			t.Fatal(err)
		}
		if got != expect {
			t.Fatalf("expected %d bytes, got %d", expect, got)
		}
	}
	send(0, "0123", 4)
	send(0, "0123", 4) // sent twice: not added again
	send(8, "89", 4)   // something is missing before it
	if files, err := listUploads(dir); err != nil || len(files) != 1 || files[0] != (uploadedFile{"a.zip", 10, 4}) {
		t.Fatalf("unexpected list: %v %v", files, err)
	}
	send(4, "456789 and too much", 10)
	send(0, "0123", 10) // complete already
	content, err := os.ReadFile(filepath.Join(dir, "a.zip"))
	if err != nil || string(content) != "0123456789" {
		t.Fatalf("unexpected content: %q %v", content, err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatalf("expected only the complete file, got %v", entries)
	}
}

func TestCheckUploadName(t *testing.T) {
	for _, name := range []string{"", ".", "..", "../a.zip", "a/b.zip", `a\b.zip`, ".a.zip", "/a.zip", strings.Repeat("a", 300)} {
		if checkUploadName(name) == nil {
			t.Errorf("expected %q to be refused", name)
		}
	}
	for _, name := range []string{"takeout-1.zip", "WhatsApp Chat - Zoë.zip", "a..b.zip"} {
		if err := checkUploadName(name); err != nil {
			t.Errorf("expected %q to be accepted: %v", name, err)
		}
	}
}

func TestUploadPartLabel(t *testing.T) {
	for _, tc := range []struct{ filename, ds, expect string }{
		{"/up/1.zip/Takeout/YouTube e YouTube Music/video", "media", "Videos uploaded to YouTube"},
		{"/up/1.zip/Takeout/YouTube e YouTube Music/playlist/a.csv", "google_takeout_activity", "YouTube playlists"},
		{"/up/1.zip/Takeout/YouTube e YouTube Music/cronologia/a.html", "google_takeout_activity", "YouTube history"},
		{"/up/1.zip/Takeout/Le mie attività/Maps/a.html", "google_takeout_activity", "Google activity"},
		{"/up/1.zip/Takeout/Google Foto", "google_photos", "Google Photos"},
		{"/up/1.zip/Takeout/Drive/a.jpg", "media", "Photos and videos in Drive"},
		{"/up/export.zip/mail_20261231_120000", "email", "Proton Mail"},
		{"/up/a.ics", "calendar", "Title"},
	} {
		if actual := uploadPartLabel(tc.filename, timeline.DataSource{Name: tc.ds, Title: "Title"}); actual != tc.expect {
			t.Errorf("%s: expected %q, got %q", tc.filename, tc.expect, actual)
		}
	}
}
