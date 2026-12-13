# Box

> **Available after 2.1.0 (on `main`; not in a tagged release yet).**

Use Box when the files a flow should read, or the place it should save a new file, already live in Box. You connect Box once with user OAuth, choose the folders that flow may use, and then search, read, or ingest those files. Uploading is off until you turn it on.

Box administration, sharing, public links, deleting files, Box Sign, Box AI, and OCR are not part of this connection. A Box service account (JWT) is not this credential. Add that later if you need a connection that is not a person signing in.

## Before you connect

1. In the Box developer console, create a **Custom App** and choose **User Authentication (OAuth 2.0)**.
2. Set the redirect URL to your server's `/api/v1/oauth2-credential/callback`. For a server at `https://example.com` that URL is `https://example.com/api/v1/oauth2-credential/callback`.
3. Turn on **Read all files and folders**. Turn on **Read and write all files and folders** only if a flow will upload.
4. If the Box enterprise asks an admin to approve the app, submit it and wait for approval. Connecting before approval fails with an authorization error.
5. Copy the client id and the client secret. You will paste them into Cuttlely. Cuttlely stores them with the credential and does not show them in logs, exports, or tool results.

## Add the credential

1. Open **Credentials** and add **Box OAuth2**.
2. Leave the authorization URL as `https://account.box.com/api/oauth2/authorize` and the token URL as `https://api.box.com/oauth2/token` unless Box gives you different URLs.
3. Paste the client id and client secret.
4. Choose **Connection kind**:
    - **User** means the person who clicks connect. The flow sees the files that person can open in Box.
    - **Shared team** means one connected account is used for everyone who runs the flow. It does **not** check each person's own Box permissions. Say that in the flow's description so people are not surprised.
5. Connect and sign in to Box. Cuttlely stores the access token and the refresh token on that credential, in that workspace. A flow in another workspace cannot use it.

### Test the connection

On the Box document loader or the Box tool, open **Test connection**. The check calls Box only to confirm the account. It does not download file content. A success line says the connection is connected. A failure says whether authorization failed, access was refused, or Box asked you to slow down. The message does not include the token or the client secret.

If the token expires, Cuttlely refreshes it when a flow runs. Two flows that refresh the same credential at the same time share one refresh. If the refresh fails, reconnect the credential.

## Choose the folders

Every Box card has **Allowed folders**. Paste one or more folder ids, separated by commas. The id is the number at the end of the folder's URL in Box.

Search, list, read, ingest, and upload all stay inside those folders. Pasting a file id from somewhere else does not bypass the folders: the file's parent path has to include an allowed folder, or the action stops. The file's text is not returned.

Leave **Allow writes** off unless this card should save files. A read-only card cannot upload, even if the Box app has write permission. Leave **Actions** unset to use search, list, get, and read. An empty action list allows none.

## Search and read

Add the **Box** tool on an agent or a chatflow.

-   **Search** finds files inside the allowed folders and returns each file's id, name, version, and a Box link (`https://app.box.com/file/...`). That link opens in Box for someone who already has access. It is not a public link. Search pages by offset. The next offset is the current offset plus the page limit, including when that page is short or empty. When that offset is still within Box's search range, through offset 10000, the result includes it. If more matches exist past that limit, the result sets `truncated` and does not include another page token. A page token that is not a canonical non-negative integer in that range is refused.
-   **List folder** returns one page. When Box sends another page, the result includes a marker you can pass back.
-   **Get file** returns the same reference without the file text.
-   **Read text** downloads the version it just checked (`?version=` on the Box content call) and returns the text plus that same version in the reference. Before that text is returned, Cuttlely checks the file is still inside the allowed folders. A file that moved is not returned.

Supported types are text, Markdown, CSV, JSON, PDF, Word (`.docx`), PowerPoint (`.pptx`), and Excel (`.xlsx`). A Box web link is not a file and is left out. The default size limit is 10 MB. A download stops once it passes that limit instead of saving the whole file first. Each Box request waits at most 30 seconds. An unsupported type, a password-protected file, or a file with no text returns an error. It does not return an empty document and call that a success.

## Ingest into a pipeline

Add the **Box** document loader as the source of an ETL pipeline. Set **Allowed folders**, and optionally a list of file ids. **Include subfolders** walks folders inside the ones you named. **File types** limits the extensions. Leave it unset to use the supported types. An empty list skips every file, and a file already indexed stays in the index. **Max files** stops a very large folder. If the folder still has more files, the run does not delete anything already indexed.

On the **Clean & Transform** card after the loader, set the key template to `{{boxFileId}}`. That key is the Box file id, so the next run updates the same document instead of adding a second copy. The document metadata also keeps the version, the etag, the file name, and the Box link for citations.

What a finished run does:

| Result    | Meaning                                                                                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Processed | New file, or a file whose version changed.                                                                                                                                                                                                                                                                   |
| Unchanged | Same file id, same version, and same pipeline config as the previous run. The file is not downloaded again. The fingerprint is the file id, the version, and that config. A splitter or metadata change processes the file again. A finished run reports processed, unchanged, skipped, failed, and removed. |
| Skipped   | Unsupported type or over the size limit. A file that was already indexed stays in the index. It is not counted as removed, and its saved version is not treated as current.                                                                                                                                  |
| Failed    | The file could not be read (encrypted, empty, or access denied). Other indexed files from that loader stay in place, including a file missing from this listing.                                                                                                                                             |
| Removed   | The listing finished, and the file is gone or outside the allowed folders.                                                                                                                                                                                                                                   |

An incomplete listing, or a file that cannot be read, skips stale-file cleanup and leaves the existing index untouched. That includes a page that fails, a rate limit, an authorization failure, a folder id that Box cannot find, and a file that cannot be read. Pausing or restarting keeps that protection. Once a complete scan finishes, stale-file cleanup deletes missing files in batches. A pause or a crash during that cleanup can leave some of those files already deleted. The file ids are kept with the run and reported when the cleanup finishes. Fix the cause and run again.

The loader does not upload. Use the tool, with **Allow writes** on, to save a generated file.

Schedule the pipeline the same way as any other ETL pipeline. **Run** starts it now. **Schedule** uses the pipeline's existing schedule. See [ETL](./etl.md).

Indexed text is readable by people who can search the destination store. Putting a file into the pipeline does not publish it to every workspace user, and it does not copy each person's Box permissions. When Box access is revoked, the indexed text stays until a later run finishes and confirms the file is gone or has left the allowed folders.

You can paste **Previous versions** as a JSON list of `{ "fileId", "version" }` from the last finished run. Cuttlely then counts unchanged versions itself. You can leave that empty. The pipeline key still keeps one document per file id.

## Upload and update

On the Box tool, turn on **Allow writes** and choose **Upload new file** or **Upload new version**.

-   **Upload new file** needs a destination folder id that is listed in **Allowed folders**, and a file name. A subfolder of one of those folders is not a destination: its id is refused before any upload. Search, list, read, and ingest still include those subfolders. If the destination already has a file with the same name, Cuttlely does not replace it. You get a conflict instead.
-   **Upload new version** adds a version to an existing file. Cuttlely checks the file is still in the allowed folders before the upload and again on the returned file. It sends `If-Match` with the etag from the check. Moving a file in Box changes that etag, so Box rejects the upload instead of writing it. If Box says the file changed, Cuttlely reports the conflict and does not add another version.

Each successful upload returns the file id, the version, and the Box link. The result records the action, the target id, the outcome, and the Box user id. It does not record the file text or the token.

If the upload's result is unclear (Box did not answer, or the answer was a server error), Cuttlely looks once for the file or the new version. It keeps that result only when the SHA-1 digest matches the bytes that were sent. Letter case does not matter. If the digest is missing or does not match, and a file or version is already there, Cuttlely reports a conflict and does not treat that item as the upload that landed. If nothing matching is there, the result stays uncertain. A second unclear answer stops. It is not sent a third time.

## When something fails

| What you see                                        | What to do                                                                  |
| --------------------------------------------------- | --------------------------------------------------------------------------- |
| Box authorization failed. Reconnect the credential. | Connect the credential again. The token was not shown.                      |
| Box refused access to that item.                    | The connected account cannot open it, or the app's scopes are too small.    |
| That item is outside the folders this flow can use. | Add the folder, or use a file that is inside the allowed folders.           |
| Box is rate limiting requests.                      | Wait and run again. Indexed documents were not removed.                     |
| The file is encrypted or password protected.        | The text was not read. Indexed documents were left in place.                |
| A file with that name already exists.               | Pick another name, or upload a new version of the existing file on purpose. |
| The file changed in Box.                            | Review the file, then upload the version again.                             |
| Writes are off.                                     | Turn on **Allow writes** on that tool.                                      |

## What this connection calls

A flow that uses Box calls `api.box.com` to read metadata and content, and `upload.box.com` when a write is enabled. Sign-in uses `account.box.com`. Nothing is called until a flow runs or you test the connection. Remove the card, or disconnect the credential, to stop the calls.
