package google

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	quickCall  = 30 * time.Second
	folderType = "application/vnd.google-apps.folder"
	// DrawingType is what new files are saved as. Other apps cannot open them.
	DrawingType = "application/json"
	fileFields  = "id,name,trashed,ownedByMe,modifiedTime,headRevisionId,sha256Checksum,capabilities(canEdit)"
)

// File describes a file in Google Drive, without its content.
type File struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Trashed      bool      `json:"trashed"`
	OwnedByMe    bool      `json:"ownedByMe"`
	Modified     time.Time `json:"modifiedTime"`
	Head         string    `json:"headRevisionId"`
	SHA256       string    `json:"sha256Checksum"`
	Capabilities struct {
		CanEdit bool `json:"canEdit"`
	} `json:"capabilities"`
}

// Revision is one saved version of a file.
type Revision struct {
	ID  string `json:"id"`
	MD5 string `json:"md5Checksum"`
}

// Drive calls Google Drive for the account of a session.
type Drive struct{ session *Session }

func NewDrive(session *Session) *Drive { return &Drive{session} }

// AccountOf tells whose token this is.
func AccountOf(ctx context.Context, token Token) (Account, error) {
	var answer struct {
		User struct {
			ID    string `json:"permissionId"`
			Email string `json:"emailAddress"`
		} `json:"user"`
	}
	ctx, cancel := context.WithTimeout(ctx, quickCall)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, google.drive+"/about?fields=user(permissionId,emailAddress)", nil)
	if err != nil {
		return Account{}, ErrOffline
	}
	request.Header.Set("Authorization", "Bearer "+token.access)
	data, _, err := send(request)
	if err != nil {
		return Account{}, err
	}
	if json.Unmarshal(data, &answer) != nil || answer.User.ID == "" {
		return Account{}, &APIError{http.StatusOK, "an unreadable account"}
	}
	return Account{ID: answer.User.ID, Email: answer.User.Email}, nil
}

func (d *Drive) File(ctx context.Context, id string) (File, error) {
	var file File
	err := d.json(ctx, http.MethodGet, filePath(id), url.Values{"fields": {fileFields}}, nil, &file)
	return file, err
}

// Files lists what the app created or opened. Files of other people are often
// missing, even when the app may open them.
func (d *Drive) Files(ctx context.Context) ([]File, error) {
	var files []File
	query := url.Values{
		"fields":                    {"nextPageToken,files(" + fileFields + ")"},
		"q":                         {"trashed = false and mimeType != '" + folderType + "'"},
		"pageSize":                  {"1000"},
		"includeItemsFromAllDrives": {"true"},
	}
	for {
		var page struct {
			Next  string `json:"nextPageToken"`
			Files []File `json:"files"`
		}
		if err := d.json(ctx, http.MethodGet, "/files", query, nil, &page); err != nil {
			return nil, err
		}
		files = append(files, page.Files...)
		if page.Next == "" {
			return files, nil
		}
		query.Set("pageToken", page.Next)
	}
}

func (d *Drive) Download(ctx context.Context, id string) ([]byte, error) {
	return d.do(ctx, http.MethodGet, google.drive+filePath(id), url.Values{"alt": {"media"}}, "", nil)
}

// Upload replaces the content of a file.
func (d *Drive) Upload(ctx context.Context, id string, content []byte) (File, error) {
	var file File
	query := url.Values{"uploadType": {"media"}, "fields": {fileFields}}
	data, err := d.do(ctx, http.MethodPatch, google.upload+filePath(id), query, DrawingType, content)
	if err != nil {
		return file, err
	}
	return file, readJSON(data, &file)
}

// Create saves a new file under an ID from NewIDs. It fails with status 409 when
// an earlier try worked already.
func (d *Drive) Create(ctx context.Context, id, name, folder string, content []byte) (File, error) {
	var file File
	about := map[string]any{"id": id, "name": name, "mimeType": DrawingType}
	if folder != "" {
		about["parents"] = []string{folder}
	}
	metadata, err := json.Marshal(about)
	if err != nil {
		return file, err
	}
	var body bytes.Buffer
	parts := multipart.NewWriter(&body)
	for _, part := range []struct {
		kind string
		data []byte
	}{{"application/json; charset=UTF-8", metadata}, {DrawingType, content}} {
		writer, err := parts.CreatePart(textproto.MIMEHeader{"Content-Type": {part.kind}})
		if err != nil {
			return file, err
		}
		_, _ = writer.Write(part.data)
	}
	_ = parts.Close()
	query := url.Values{"uploadType": {"multipart"}, "fields": {fileFields}}
	data, err := d.do(ctx, http.MethodPost, google.upload+"/files", query,
		"multipart/related; boundary="+parts.Boundary(), body.Bytes())
	if err != nil {
		return file, err
	}
	return file, readJSON(data, &file)
}

func (d *Drive) Rename(ctx context.Context, id, name string) error {
	return d.json(ctx, http.MethodPatch, filePath(id), url.Values{"fields": {"id"}}, map[string]any{"name": name}, nil)
}

// Trash moves a file to the trash of Google Drive, where the user can restore it.
func (d *Drive) Trash(ctx context.Context, id string) error {
	return d.json(ctx, http.MethodPatch, filePath(id), url.Values{"fields": {"id"}}, map[string]any{"trashed": true}, nil)
}

// NewIDs reserves names for files that are created later, also without a
// connection.
func (d *Drive) NewIDs(ctx context.Context, count int) ([]string, error) {
	var answer struct {
		IDs []string `json:"ids"`
	}
	err := d.json(ctx, http.MethodGet, "/files/generateIds", url.Values{"count": {strconv.Itoa(count)}}, nil, &answer)
	return answer.IDs, err
}

// Folder finds the folder that the app created, or creates it.
func (d *Drive) Folder(ctx context.Context, name string) (string, error) {
	var found struct {
		Files []File `json:"files"`
	}
	query := url.Values{
		"fields":  {"files(id)"},
		"q":       {"trashed = false and 'me' in owners and mimeType = '" + folderType + "' and name = '" + name + "'"},
		"orderBy": {"createdTime"},
	}
	if err := d.json(ctx, http.MethodGet, "/files", query, nil, &found); err != nil {
		return "", err
	}
	if len(found.Files) > 0 {
		return found.Files[0].ID, nil
	}
	var made File
	err := d.json(ctx, http.MethodPost, "/files", url.Values{"fields": {"id"}}, map[string]any{"name": name, "mimeType": folderType}, &made)
	return made.ID, err
}

// Revisions lists the saved versions of a file, the oldest first.
func (d *Drive) Revisions(ctx context.Context, id string) ([]Revision, error) {
	var revisions []Revision
	query := url.Values{"fields": {"nextPageToken,revisions(id,md5Checksum)"}, "pageSize": {"1000"}}
	for {
		var page struct {
			Next      string     `json:"nextPageToken"`
			Revisions []Revision `json:"revisions"`
		}
		if err := d.json(ctx, http.MethodGet, filePath(id)+"/revisions", query, nil, &page); err != nil {
			return nil, err
		}
		revisions = append(revisions, page.Revisions...)
		if page.Next == "" {
			return revisions, nil
		}
		query.Set("pageToken", page.Next)
	}
}

// DownloadRevision reads an older version. Google promises that only for versions
// that are kept forever, so it marks the version when a plain download fails.
func (d *Drive) DownloadRevision(ctx context.Context, id, revision string) ([]byte, error) {
	path := filePath(id) + "/revisions/" + url.PathEscape(revision)
	media := url.Values{"alt": {"media"}}
	data, err := d.do(ctx, http.MethodGet, google.drive+path, media, "", nil)
	if _, refused := err.(*APIError); !refused {
		return data, err
	}
	keep := func(forever bool) error {
		return d.json(ctx, http.MethodPatch, path, url.Values{"fields": {"id"}}, map[string]any{"keepForever": forever}, nil)
	}
	if err := keep(true); err != nil {
		return nil, err
	}
	defer func() { _ = keep(false) }()
	return d.do(ctx, http.MethodGet, google.drive+path, media, "", nil)
}

func filePath(id string) string { return "/files/" + url.PathEscape(id) }

func readJSON(data []byte, into any) error {
	if into != nil && json.Unmarshal(data, into) != nil {
		return &APIError{http.StatusOK, "an unreadable answer"}
	}
	return nil
}

func (d *Drive) json(ctx context.Context, method, path string, query url.Values, body, into any) error {
	ctx, cancel := context.WithTimeout(ctx, quickCall)
	defer cancel()
	var content []byte
	kind := ""
	if body != nil {
		var err error
		if content, err = json.Marshal(body); err != nil {
			return err
		}
		kind = "application/json"
	}
	data, err := d.do(ctx, method, google.drive+path, query, kind, content)
	if err != nil {
		return err
	}
	return readJSON(data, into)
}

// do signs a request, and renews the sign-in once when Google asks for it.
func (d *Drive) do(ctx context.Context, method, address string, query url.Values, kind string, body []byte) ([]byte, error) {
	// Without this, files in a shared drive look as if they did not exist.
	if strings.Contains(address, "/files") && !strings.Contains(address, "/revisions") && !strings.HasSuffix(address, "/generateIds") {
		query.Set("supportsAllDrives", "true")
	}
	rejected := ""
	for {
		access, err := d.session.access(ctx, rejected)
		if err != nil {
			return nil, err
		}
		request, err := http.NewRequestWithContext(ctx, method, address+"?"+query.Encode(), bytes.NewReader(body))
		if err != nil {
			return nil, ErrOffline
		}
		request.Header.Set("Authorization", "Bearer "+access)
		if kind != "" {
			request.Header.Set("Content-Type", kind)
		}
		data, status, err := send(request)
		if status != http.StatusUnauthorized {
			return data, err
		}
		if rejected != "" {
			return nil, ErrSignIn
		}
		rejected = access
	}
}

// send drops the details of every error, because they can name a file.
func send(request *http.Request) ([]byte, int, error) {
	response, err := client.Do(request)
	if err != nil {
		return nil, 0, ErrOffline
	}
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, 0, ErrOffline
	}
	if response.StatusCode < 300 {
		return data, response.StatusCode, nil
	}
	return nil, response.StatusCode, &APIError{response.StatusCode, reasonOf(data)}
}

// reasonOf finds the short code in an error. The two services differ in form.
func reasonOf(data []byte) string {
	var short struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(data, &short) == nil && short.Error != "" {
		return short.Error
	}
	var long struct {
		Error struct {
			Errors []struct {
				Reason string `json:"reason"`
			} `json:"errors"`
		} `json:"error"`
	}
	if json.Unmarshal(data, &long) == nil && len(long.Error.Errors) > 0 {
		return long.Error.Errors[0].Reason
	}
	return "without a reason"
}
