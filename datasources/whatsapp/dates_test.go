package whatsapp

import (
	"context"
	"io"
	"slices"
	"testing"
	"testing/fstest"

	"github.com/timelinize/timelinize/timeline"
)

// importChat runs a whole made-up export through the importer and returns
// "time sender: text" for every message.
func importChat(t *testing.T, chat string) []string {
	t.Helper()
	pipeline := make(chan *timeline.Graph, 100)
	entry := timeline.DirEntry{FS: fstest.MapFS{chatPath: {Data: []byte(chat)}}}
	if err := new(Importer).FileImport(context.Background(), entry, timeline.ImportParams{Pipeline: pipeline}); err != nil {
		t.Fatal(err)
	}
	close(pipeline)

	var got []string
	for g := range pipeline {
		r, err := g.Item.Content.Data(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		text, err := io.ReadAll(r)
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, g.Item.Timestamp.Format("2006-01-02 15:04:05")+" "+g.Item.Owner.Name+": "+string(text))
	}
	return got
}

func TestImportDateOrder(t *testing.T) {
	for _, tt := range []struct {
		name, chat string
		want       []string
	}{
		{
			name: "US Android",
			chat: "12/9/24, 11:58\u202FPM - Messages and calls are end-to-end encrypted. Learn more.\n" +
				"12/9/24, 11:59\u202FPM - Rosa: Still up?\n" +
				"12/10/24, 12:05\u202FAM - Ann: Yes\nand baking\n" +
				"12/10/24, 12:06\u202FAM - Rosa: <Media omitted>\n" +
				"12/10/24, 12:07\u202FAM - Ann changed the group description\n" +
				"12/25/24, 9:00\u202FAM - Rosa: Merry Christmas <This message was edited>\n",
			want: []string{
				"2024-12-09 23:59:00 Rosa: Still up?",
				"2024-12-10 00:05:00 Ann: Yes\nand baking",
				"2024-12-25 09:00:00 Rosa: Merry Christmas",
			},
		},
		{
			name: "US iPhone",
			chat: "[8/2/18, 2:42:10\u202FPM] Rosa: one\r\n[8/22/18, 12:00:00\u202FPM] Ann: two\r\n",
			want: []string{"2018-08-02 14:42:10 Rosa: one", "2018-08-22 12:00:00 Ann: two"},
		},
		{
			name: "US with a 24-hour clock",
			chat: "12/10/24, 14:42 - Rosa: one\n12/25/24, 14:42 - Ann: two\n",
			want: []string{"2024-12-10 14:42:00 Rosa: one", "2024-12-25 14:42:00 Ann: two"},
		},
		{
			name: "day first, two-digit year",
			chat: "05/08/18, 2:42 pm - Rosa: one\n22/08/18, 2:42 pm - Ann: two\n",
			want: []string{"2018-08-05 14:42:00 Rosa: one", "2018-08-22 14:42:00 Ann: two"},
		},
		{
			name: "US, no day above 12, told by the running order",
			chat: "10/1/24, 1:00 PM - Rosa: one\n10/2/24, 1:00 PM - Ann: two\n11/1/24, 1:00 PM - Ann: three\n",
			want: []string{"2024-10-01 13:00:00 Rosa: one", "2024-10-02 13:00:00 Ann: two", "2024-11-01 13:00:00 Ann: three"},
		},
		{
			name: "day first, no day above 12, told by the running order",
			chat: "1/10/24, 1:00 PM - Rosa: one\n2/10/24, 1:00 PM - Ann: two\n1/11/24, 1:00 PM - Ann: three\n",
			want: []string{"2024-10-01 13:00:00 Rosa: one", "2024-10-02 13:00:00 Ann: two", "2024-11-01 13:00:00 Ann: three"},
		},
		{
			name: "undecidable, two-digit year: US",
			chat: "12/10/24, 2:42 PM - Rosa: one\n",
			want: []string{"2024-12-10 14:42:00 Rosa: one"},
		},
		{
			name: "undecidable, four-digit year: day first as before",
			chat: "05/06/2024, 14:42 - Rosa: one\n",
			want: []string{"2024-06-05 14:42:00 Rosa: one"},
		},
		{
			name: "marker before an unbracketed US date",
			chat: "12/9/24, 1:00 PM - Rosa: one\n\u200E12/10/24, 1:00 PM - Ann: two\n",
			want: []string{"2024-12-09 13:00:00 Rosa: one", "2024-12-10 13:00:00 Ann: two"},
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := importChat(t, tt.chat); !slices.Equal(got, tt.want) {
				t.Fatalf("got  %q\nwant %q", got, tt.want)
			}
		})
	}
}
