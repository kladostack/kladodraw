package platform

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	"github.com/kladostack/kladodraw/internal/atomicfile"
)

// ErrNoAppIcon means that this system is not supported yet.
var ErrNoAppIcon = errors.New("an app icon can only be added on Linux for now")

const (
	menuEntry  = "applications/kladodraw.desktop"
	iconFolder = "icons/hicolor/scalable/apps"
)

var iconName = regexp.MustCompile(`^kladodraw(-[0-9a-f]{8})?\.svg$`)

// AddAppIcon shows the app in the menu of this user, so that it starts without a
// terminal.
func AddAppIcon(logo []byte) error {
	data, err := dataDir()
	if err != nil {
		return err
	}
	program, err := programPath()
	if err != nil {
		return err
	}
	// Desktops remember a picture by its path, so another logo needs another name.
	sum := sha256.Sum256(logo)
	name := "kladodraw-" + hex.EncodeToString(sum[:4]) + ".svg"
	icon := filepath.Join(data, iconFolder, name)
	entry, err := desktopEntry(program, icon)
	if err != nil {
		return err
	}
	if err := errors.Join(replaceFile(icon, logo), replaceFile(filepath.Join(data, menuEntry), entry)); err != nil {
		return err
	}
	return removeIcons(data, name)
}

func removeIcons(data, keep string) error {
	folder := filepath.Join(data, iconFolder)
	files, err := os.ReadDir(folder)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	for _, file := range files {
		if name := file.Name(); name != keep && iconName.MatchString(name) {
			err = errors.Join(err, os.Remove(filepath.Join(folder, name)))
		}
	}
	return err
}

// RemoveAppIcon is fine with an icon that is gone already.
func RemoveAppIcon() error {
	data, err := dataDir()
	if err != nil {
		return err
	}
	if err := os.Remove(filepath.Join(data, menuEntry)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return removeIcons(data, "")
}

func dataDir() (string, error) {
	if runtime.GOOS != "linux" {
		return "", ErrNoAppIcon
	}
	if dir := os.Getenv("XDG_DATA_HOME"); filepath.IsAbs(dir) {
		return dir, nil
	}
	home, err := os.UserHomeDir()
	return filepath.Join(home, ".local", "share"), err
}

// programPath prefers the name in PATH. A package manager keeps that one, and
// replaces the folder behind it with every version.
func programPath() (string, error) {
	program, err := os.Executable()
	if err != nil {
		return "", err
	}
	found, err := exec.LookPath(filepath.Base(program))
	if err != nil || !filepath.IsAbs(found) {
		return program, nil
	}
	inPath, pathErr := os.Stat(found)
	running, err := os.Stat(program)
	if pathErr == nil && err == nil && os.SameFile(inPath, running) {
		return found, nil
	}
	return program, nil
}

var (
	// An argument in quotes, and then the value of a key, each have their own rules.
	quoteArgument = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "`", "\\`", `$`, `\$`, `%`, `%%`)
	escapeValue   = strings.NewReplacer(`\`, `\\`)
)

func desktopEntry(program, icon string) ([]byte, error) {
	if strings.ContainsAny(program+icon, "\n\r") {
		return nil, errors.New("the path of the program has a line break")
	}
	return []byte(strings.Join([]string{
		"[Desktop Entry]",
		"Type=Application",
		"Name=Kladodraw",
		"Comment=Draw with a hand-drawn look",
		`Exec="` + escapeValue.Replace(quoteArgument.Replace(program)) + `"`,
		"Icon=" + escapeValue.Replace(icon),
		"Terminal=false",
		"Categories=Graphics;",
		"",
	}, "\n")), nil
}

func replaceFile(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	folder, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer folder.Close()
	return atomicfile.Replace(folder, filepath.Base(path), data, 0o644)
}
