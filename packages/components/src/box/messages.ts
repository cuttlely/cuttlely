// Fixed wording for Box outcomes. These strings are safe to show to a builder.
// They never include file contents, tokens, or client secrets.

export const BOX_MESSAGES = {
    auth: 'Box authorization failed. Reconnect the Box credential. The saved secret was not shown.',
    access: 'Box refused access to that item.',
    missing: 'That Box item was not found.',
    rate: 'Box is rate limiting requests. Try again shortly.',
    unsupported: 'This file type is not supported.',
    unreadable: 'The file did not contain readable text.',
    encrypted: 'The file is encrypted or password protected, so its text was not read.',
    nameConflict: 'A file with that name already exists. The existing file was not replaced.',
    versionConflict: 'The file changed in Box. Review it before uploading another version.',
    writeOff: 'Writes are off for this Box tool. Turn on Allow writes to upload or update.',
    outside: 'That item is outside the folders this flow can use.',
    incomplete: 'The Box listing did not finish, so indexed documents were left in place.',
    blocked: 'A file could not be read, so indexed documents were left in place.',
    workspace: 'This Box connection belongs to a different workspace.',
    folderRequired: 'Add at least one Box folder id.',
    folderInvalid: 'A Box folder id is not valid.',
    transient: 'Box could not be reached. Try again.',
    uncertain: 'The upload did not finish. It was checked once and was not sent again.',
    tooLarge: 'The file is larger than the size limit.',
    timeout: 'Box did not answer in time. Try again.',
    shared: "This connection uses the Box access of the account that connected it. It does not check each person's own Box access.",
    connected: 'Connected. This checked the account only. It did not read file content.',
    emptyActions: 'Choose at least one Box action. Writes stay off until Allow writes is on.',
    badPrevious: 'Previous versions must be a JSON list of file id and version.',
    badName: 'The file name is empty or contains a character Box does not allow.',
    badSearchPage: 'That search page is not valid.',
    emptyFile: 'There is no text to upload.',
    indexedAudience:
        "Indexed text is readable by people who can search the destination. It is not given to every workspace user, and it is not the same as each person's Box access."
}

export const BOX_DEFAULT_MAX_BYTES = 10 * 1024 * 1024
export const BOX_DEFAULT_MAX_FILES = 100
export const BOX_DEFAULT_MAX_PAGES = 50
export const BOX_PAGE_LIMIT = 100
export const BOX_SEARCH_MAX_OFFSET = 10_000
export const BOX_SEARCH_MAX_LIMIT = 200
export const BOX_REQUEST_TIMEOUT_MS = 30_000
export const BOX_MAX_ATTEMPTS = 3
export const BOX_TEXT_EXTENSIONS = ['txt', 'md', 'csv', 'json']
export const BOX_BINARY_EXTENSIONS = ['pdf', 'docx', 'pptx', 'xlsx']
export const BOX_SUPPORTED_EXTENSIONS = [...BOX_TEXT_EXTENSIONS, ...BOX_BINARY_EXTENSIONS]

export const BOX_API_ORIGIN = 'https://api.box.com'
export const BOX_UPLOAD_ORIGIN = 'https://upload.box.com'
export const BOX_APP_ORIGIN = 'https://app.box.com'
