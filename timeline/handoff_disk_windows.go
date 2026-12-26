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
	"errors"
	"path/filepath"

	"golang.org/x/sys/windows"
)

// freeDiskSpace returns how many bytes can be written to the drive that has the folder.
func freeDiskSpace(folder string) (int64, error) {
	folderPtr, err := windows.UTF16PtrFromString(folder)
	if err != nil {
		return 0, err
	}
	var available uint64
	if err := windows.GetDiskFreeSpaceEx(folderPtr, &available, nil, nil); err != nil {
		return 0, err
	}
	return int64(available), nil //nolint:gosec // no drive is that large
}

// maxFileSize returns the size of the largest file that can be
// saved in the folder, or 0 if there is no limit or it isn't known.
func maxFileSize(folder string) int64 {
	if fsType, err := getFileSystemType(filepath.VolumeName(folder) + `\`); err == nil && fsType == "FAT32" {
		return 1<<32 - 1
	}
	return 0
}

func isDiskFull(err error) bool {
	return errors.Is(err, windows.ERROR_DISK_FULL) || errors.Is(err, windows.ERROR_HANDLE_DISK_FULL)
}

func isFileTooLarge(err error) bool { return errors.Is(err, windows.ERROR_FILE_TOO_LARGE) }
