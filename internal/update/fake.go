//go:build fakegoogle

package update

import "os"

// The end-to-end tests ask a stand-in for GitHub. It is never part of a release.
func init() {
	Version = os.Getenv("KLADODRAW_TEST_VERSION")
	address = os.Getenv("KLADODRAW_TEST_UPDATES")
}
