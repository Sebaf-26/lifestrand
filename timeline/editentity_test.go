package timeline

import (
	"os"
	"testing"
)

func TestEditEntity(t *testing.T) {
	p, tl := newTestProcessor(t)
	ctx := t.Context()
	processTestEntity(ctx, t, p, Entity{Name: "Marta", Attributes: []Attribute{
		identifying(AttributeEmail, "marta@example.com"),
		{Name: "birth_place", Value: "Lima"},
	}})

	png := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 600)...)
	name := " Marta Riva "
	if err := tl.EditEntity(ctx, 1, EntityEdit{
		Name:       &name,
		Attributes: map[string]string{AttributeHomePlace: "Lucca", "birth_date": "1990-05-04"},
		Picture:    png,
	}); err != nil {
		t.Fatal(err)
	}
	ent, err := tl.LoadEntity(1)
	if err != nil {
		t.Fatal(err)
	}
	for attr, want := range map[string]any{AttributeHomePlace: "Lucca", "birth_place": "Lima", "birth_date": int64(641822400), AttributeEmail: "marta@example.com"} {
		if got := ent.AttributeValue(attr); got != want {
			t.Errorf("%s: got %v, want %v", attr, got, want)
		}
	}
	if ent.Name != "Marta Riva" || ent.Picture == nil {
		t.Fatalf("name %q, picture %v", ent.Name, ent.Picture)
	}
	picture := tl.FullPath(*ent.Picture)
	if _, err := os.Stat(picture); err != nil {
		t.Error(err)
	}

	// a change replaces, an empty value removes, and what's not mentioned stays
	if err := tl.EditEntity(ctx, 1, EntityEdit{
		Attributes:    map[string]string{AttributeHomePlace: "Pisa", "birth_place": ""},
		RemovePicture: true,
	}); err != nil {
		t.Fatal(err)
	}
	if ent, err = tl.LoadEntity(1); err != nil {
		t.Fatal(err)
	}
	if len(ent.Attributes) != 3 || ent.AttributeValue(AttributeHomePlace) != "Pisa" || ent.Name != "Marta Riva" || ent.Picture != nil {
		t.Errorf("unexpected: %s", ent)
	}
	if _, err := os.Stat(picture); !os.IsNotExist(err) {
		t.Errorf("previous picture still there: %v", err)
	}

	// identities can't be changed from here, nor can anything but images be stored
	if err := tl.EditEntity(ctx, 1, EntityEdit{Attributes: map[string]string{AttributeEmail: "x@example.com"}}); err == nil {
		t.Error("expected an error for an identifying attribute")
	}
	if err := tl.EditEntity(ctx, 1, EntityEdit{Picture: []byte("<html></html>")}); err == nil {
		t.Error("expected an error for something that's not an image")
	}
}
