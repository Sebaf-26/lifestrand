/*
	Timelinize
	Copyright (c) 2013 Matthew Holt

	This program is free software: you can redistribute it and/or modify
	it under the terms of the GNU Affero General Public License as published
	by the Free Software Foundation, either version 3 of the License, or
	(at your option) any later version.

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU Affero General Public License for more details.

	You should have received a copy of the GNU Affero General Public License
	along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

package timeline

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// AttributeHomePlace is where an entity lives.
const AttributeHomePlace = "home_place"

// editableAttributes are those of which an entity has only one,
// and that are written by the user instead of identifying the entity.
var editableAttributes = []string{"birth_date", "birth_place", AttributeHomePlace, "gender"}

const maxProfilePictureSize = 5 << 20

// EntityEdit is what the user changes of an entity. What is not set stays as it is.
type EntityEdit struct {
	Name *string `json:"name,omitempty"`

	// By name; an empty value removes the attribute. Dates are like 2006-01-02.
	Attributes map[string]string `json:"attributes,omitempty"`

	// The content of an image file.
	Picture       []byte `json:"picture,omitempty"`
	RemovePicture bool   `json:"remove_picture,omitempty"`
}

// EditEntity applies the changes to the entity.
func (tl *Timeline) EditEntity(ctx context.Context, entityID uint64, edit EntityEdit) error {
	attributes := make(map[string]Attribute, len(edit.Attributes))
	for name, value := range edit.Attributes {
		if !slices.Contains(editableAttributes, name) {
			return fmt.Errorf("attribute cannot be edited: %s", name)
		}
		attr := Attribute{Name: name, Value: strings.TrimSpace(value)}
		if name == "birth_date" && attr.Value != "" {
			day, err := time.Parse(time.DateOnly, value)
			if err != nil {
				return fmt.Errorf("birth date: %w", err)
			}
			attr.Value = day.Add(12 * time.Hour) // noon, so it's the same day in (almost) every time zone
		}
		attributes[name] = attr
	}
	if edit.Name != nil && strings.TrimSpace(*edit.Name) == "" {
		return errors.New("the name cannot be empty")
	}

	entity, err := tl.LoadEntity(entityID)
	if err != nil {
		return fmt.Errorf("loading entity: %w", err)
	}

	var newPicture *string
	if len(edit.Picture) > 0 {
		pictureFile, err := tl.saveProfilePicture(entityID, edit.Picture)
		if err != nil {
			return fmt.Errorf("saving picture: %w", err)
		}
		newPicture = &pictureFile
	}

	if err := tl.applyEntityEdit(ctx, entityID, edit.Name, attributes, newPicture, edit.RemovePicture); err != nil {
		if newPicture != nil {
			_ = tl.deleteRepoFile(*newPicture)
		}
		return err
	}

	// the one that was there before is not used anymore
	if entity.Picture != nil && *entity.Picture != "" && (newPicture != nil || edit.RemovePicture) {
		if err := tl.deleteRepoFile(*entity.Picture); err != nil {
			return fmt.Errorf("deleting previous picture: %w", err)
		}
	}
	return nil
}

func (tl *Timeline) applyEntityEdit(ctx context.Context, entityID uint64, name *string, attributes map[string]Attribute, picture *string, removePicture bool) error {
	tx, err := tl.db.WritePool.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if name != nil {
		if _, err := tx.ExecContext(ctx, `UPDATE entities SET name=? WHERE id=?`, strings.TrimSpace(*name), entityID); err != nil {
			return fmt.Errorf("updating name: %w", err)
		}
	}
	if picture != nil || removePicture {
		if _, err := tx.ExecContext(ctx, `UPDATE entities SET picture_file=? WHERE id=?`, picture, entityID); err != nil {
			return fmt.Errorf("updating picture: %w", err)
		}
	}
	for attrName, attr := range attributes {
		if _, err := tx.ExecContext(ctx, `
			DELETE FROM entity_attributes
			WHERE entity_id=? AND attribute_id IN (SELECT id FROM attributes WHERE name=?)`, entityID, attrName); err != nil {
			return fmt.Errorf("removing previous %s: %w", attrName, err)
		}
		if attr.Empty() {
			continue
		}
		attrID, err := storeAttribute(ctx, tx, attr)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO entity_attributes (entity_id, attribute_id) VALUES (?, ?)`, entityID, attrID); err != nil {
			return fmt.Errorf("linking %s: %w", attrName, err)
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE entities SET modified=? WHERE id=?`, time.Now().Unix(), entityID); err != nil {
		return fmt.Errorf("updating entity: %w", err)
	}
	return tx.Commit()
}

// saveProfilePicture stores the image in the repository and returns its path there. The file
// has a new name every time, so that browsers don't keep showing the previous one.
func (tl *Timeline) saveProfilePicture(entityID uint64, content []byte) (string, error) {
	if len(content) > maxProfilePictureSize {
		return "", errors.New("the image is too big")
	}
	var ext string
	switch http.DetectContentType(content) {
	case ImageJPEG:
		ext = extJpg
	case imagePNG:
		ext = extPng
	case ImageWebP:
		ext = extWebp
	default:
		return "", errors.New("not a JPEG, PNG or WebP image")
	}
	pictureFile := path.Join(AssetsFolderName, "profile_pictures", fmt.Sprintf("entity_%09d_%d%s", entityID, time.Now().UnixMilli(), ext))
	fullPath := filepath.Clean(tl.FullPath(pictureFile))
	if err := os.MkdirAll(filepath.Dir(fullPath), 0700); err != nil {
		return "", err
	}
	return pictureFile, os.WriteFile(fullPath, content, 0600)
}
