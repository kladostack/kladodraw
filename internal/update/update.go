// Package update asks GitHub for the newest release, when the user wants to know.
package update

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

// Version is set from the git tag when a release is built.
var Version string

const page = "https://github.com/kladostack/kladodraw/releases/tag/"

// address is replaced by tests.
var address = "https://api.github.com/repos/kladostack/kladodraw/releases/latest"

// ErrUnreachable means that GitHub gave no usable answer.
var ErrUnreachable = errors.New("GitHub cannot be reached")

type Result struct {
	// Latest is empty when nothing is released.
	Latest string `json:"latest"`
	Newer  bool   `json:"newer"`
	Link   string `json:"link"`
}

var client = &http.Client{Timeout: 15 * time.Second}

var tag = regexp.MustCompile(`^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(-[0-9A-Za-z.-]+)?$`)

// Check sends nothing about the user or this copy of the app.
func Check(ctx context.Context) (Result, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return Result{}, ErrUnreachable
	}
	request.Header.Set("Accept", "application/vnd.github+json")
	request.Header.Set("User-Agent", "kladodraw")
	response, err := client.Do(request)
	if err != nil {
		return Result{}, ErrUnreachable
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return Result{}, nil
	}
	var answer struct {
		Tag string `json:"tag_name"`
	}
	if response.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&answer) != nil ||
		!tag.MatchString(answer.Tag) {
		return Result{}, ErrUnreachable
	}
	return Result{Latest: answer.Tag, Newer: newer(answer.Tag, Version), Link: page + answer.Tag}, nil
}

// newer compares two versions. The newest release is never a trial version, so a
// trial version of the same number is older.
func newer(latest, current string) bool {
	a, b := tag.FindStringSubmatch(latest), tag.FindStringSubmatch(current)
	if a == nil || b == nil {
		return false
	}
	for i := 1; i <= 3; i++ {
		x, _ := strconv.Atoi(a[i])
		y, _ := strconv.Atoi(b[i])
		if x != y {
			return x > y
		}
	}
	return a[4] == "" && b[4] != ""
}
