package platform

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestTheAppIconIsAddedAndRemoved(t *testing.T) {
	if runtime.GOOS != "linux" {
		if err := AddAppIcon(nil); !errors.Is(err, ErrNoAppIcon) {
			t.Errorf("another system: %v", err)
		}
		return
	}
	data := t.TempDir()
	t.Setenv("XDG_DATA_HOME", data)
	icons := func() []string {
		found, _ := filepath.Glob(filepath.Join(data, iconFolder, "*"))
		return found
	}
	for _, logo := range []string{"<svg>old</svg>", "<svg/>", "<svg/>"} { // an update adds it again
		before := icons()
		if err := AddAppIcon([]byte(logo)); err != nil {
			t.Fatal(err)
		}
		if now := icons(); len(now) != 1 || (logo == "<svg>old</svg>") != (len(before) == 0) {
			t.Fatalf("icons before %v, and now %v", before, now)
		}
	}
	icon := icons()[0]
	entry, err := os.ReadFile(filepath.Join(data, menuEntry))
	if err != nil {
		t.Fatal(err)
	}
	program, _ := os.Executable()
	for _, line := range []string{`Exec="` + program + `"`, "Icon=" + icon, "Terminal=false"} {
		if !strings.Contains(string(entry), line+"\n") {
			t.Errorf("no line %s in\n%s", line, entry)
		}
	}
	if logo, _ := os.ReadFile(icon); string(logo) != "<svg/>" {
		t.Errorf("the logo is %q", logo)
	}
	for range 2 {
		if err := RemoveAppIcon(); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(filepath.Join(data, menuEntry)); err == nil {
		t.Error("the entry is still there")
	}
	if left := icons(); len(left) != 0 {
		t.Errorf("icons are left: %v", left)
	}
}

func TestAPathIsQuotedInTheMenuEntry(t *testing.T) {
	entry, err := desktopEntry("/home/a b/50%/$x\"\\/kladodraw", "/icon")
	if want := `Exec="/home/a b/50%%/\\$x\\"\\\\/kladodraw"` + "\n"; err != nil || !strings.Contains(string(entry), want) {
		t.Errorf("no %s in\n%s, %v", want, entry, err)
	}
	if _, err := desktopEntry("/home/a\nExec=b", "/icon"); err == nil {
		t.Error("a line break was accepted")
	}
}
