# Frequently asked questions

## Can Cuttlely survive losing its application disk?

In 1.7.15, a new PostgreSQL install with application database storage enabled, or an existing install that has completed the verified migration, can recover on empty web and worker disks. Supply its durable database, original installation key and host settings. A private S3-compatible bucket is optional for application uploads. SQLite installations need a persistent volume or a complete off-host backup. Runtime-only conversations can start again at the same endpoint. [Choose your storage mode and verify recovery](./how-to/postgres-side-stores.md).

## Can I keep version history on a GitHub branch other than main?

Yes. In Version History, select a repository and choose its **Branch** before connecting. Existing connections keep their branch; disconnect and reconnect to change it. The token must be able to write to that branch, and repository protection rules still apply. Named environment chains keep their configured mappings. [Version History](./how-to/versioning.md).

## Does stopping one agent-team chat stop another chat?

In 1.7.7, Stop cancels only that chat's runtime run and model connection. Other chats using the same specialist continue running. Upgrade an earlier server to get this fix. [Harnesses](./how-to/harnesses.md).

## Are stdio MCP servers enabled by default?

No. Local (stdio) MCP servers are off by default. The Custom MCP node connects over SSE/HTTP unless you explicitly set the protocol to stdio.

To enable stdio you must set all of the following on the host:

-   CUSTOM_MCP_PROTOCOL=stdio
-   CUSTOM_MCP_ALLOWED_COMMANDS=<comma-separated list of allowed binaries, for example node or python3>
-   CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS=<comma-separated list of absolute script file paths your stdio servers may execute>
-   (Optional but recommended) CUSTOM_MCP_ALLOWED_ENV_VARS=<comma-separated list of env var names a server may read, for example GITHUB_TOKEN,BRAVE_API_KEY>
-   (Optional) CUSTOM_MCP_SECURITY_CHECK=true (default) to keep validation on

What the server enforces (1.3.2):

-   Stdio is off unless CUSTOM_MCP_PROTOCOL=stdio is set.
-   The command in your MCP config must be allow-listed by CUSTOM_MCP_ALLOWED_COMMANDS or it is refused.
-   If your MCP config has any args, the first argument must match a path listed in CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS, or it is refused. List absolute paths you control. Relative paths are strongly discouraged and only work if you explicitly allow-list that exact relative path.
-   Dangerous flags are blocked; for example, npx -y is refused even if npx is allow-listed.

Short working examples

-   Remote SSE/HTTP (no stdio required):

```json
{
    "url": "https://mcp.example.com/my-server/sse",
    "headers": { "Authorization": "Bearer <token>" }
}
```

-   Local stdio (requires allow-lists):

Environment (host or Compose):

```bash
CUSTOM_MCP_PROTOCOL=stdio
CUSTOM_MCP_ALLOWED_COMMANDS=node
CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS=/opt/mcp/servers/fs-server.js
CUSTOM_MCP_ALLOWED_ENV_VARS=
```

Custom MCP config on the node:

```json
{
    "command": "node",
    "args": ["/opt/mcp/servers/fs-server.js", "/data"]
}
```

Notes

-   Use absolute paths you control in CUSTOM_MCP_ALLOWED_ABSOLUTE_SCRIPT_PATHS. Relative paths are strongly discouraged and only work if you explicitly allow-list that exact relative path.
-   npx -y and similar auto-install/execute flags are blocked by design.

## Can a macOS or Windows source install save agent profiles?

No. Native macOS and Windows source installs cannot save or compile agent profiles. Run Cuttlely with Docker there.

## What does "The server could not be reached" mean?

Cuttlely sent a request and the application did not provide a usable answer. Eligible read requests are retried quietly first, including when a self-hosted gateway returns 502, 503, or 504, so for one of those reads this message appears only after those attempts fail. Sign-in callbacks and other one-time reads are not retried. Canvas saves use the rules below. Publishing remains single-attempt and also uses this message for those gateway responses. Other changes are not retried automatically. Error handlers updated by this change show the same safe connection message for a 502, 503, or 504 instead of showing a gateway page. The connection may have dropped or the request may have timed out.

1. Check that your network connection works.
2. If you have unsaved canvas edits, keep the page open. Canvas changes on an existing saved flow stay on the canvas and are retried quietly for draft and Live saves that contain no new file data. If those attempts cannot finish, you see **Your changes aren't saved yet. Choose Retry when the connection is back.** Choose **Retry** after the server recovers. If the browser itself went offline, saving also resumes when the browser reports that it is online again. If someone else saved the draft, the usual review screen opens instead of replacing their work. A Save with new file data makes one write attempt. After an unanswered attempt, Cuttlely checks the saved canvas once. If the check cannot prove that the file save finished, the canvas stays unsaved and asks you to check the saved canvas in another tab, then press **Save** again only if the file is missing. Retry and reconnect do not repeat that file write automatically.
3. If Publish gets no answer, Cuttlely checks whether it went through. If it did and Live refreshes, you see the usual **Published** message. If publication went through but the Live canvas cannot refresh, the dialog says **Published, but the canvas could not refresh Live**; close it and reopen the flow when the connection is back. If the check does not prove that the request finished, including when the status still looks unchanged or the check also gets no answer, it says **Publish not confirmed** and disables Publish. Then reopen the flow when the connection is back and check whether its Live version changed before you publish again.
4. For a page-level load failure, reload the page. For a canvas configuration save, keep the canvas open and try that setting again.
5. If the message comes back, ask the person who runs your Cuttlely server to check that it is up.

The create request for a new flow is never repeated automatically. If it gets no answer, that canvas blocks later create attempts because the original request may still have finished. Check your flows in another tab before leaving the canvas. If the flow is absent, leave this canvas and start a new one. If creation answers but its status check fails, Cuttlely repeats only that status check after 300 ms, 1 second, and 3 seconds; it never sends a second create request. If the check still fails, **The flow was created. We are still checking its save status.** appears with **Retry**. The message does not block the canvas, Save remains available, **Retry** repeats only the status check, and the same status check resumes when the browser comes online. On an existing flow, a canvas save without new file data is retried, but a follow-up update for its name or starter questions is not. An unanswered inline name stays in the header, keeps the canvas marked as unsaved, and is included by the next canvas **Save**. Starter questions stay pending for the next **Save** too. These updates do not show the canvas retry message. Cuttlely asks you to press **Save** again. Work saved before the message is kept. Reloading the page before a save goes through loses the unsaved edits.

## Can an administrator reset a local user's password without email?

Yes. In **Admin > Users**, select **Reset password**, then **Generate reset link**. Copy the one-time link and send it privately. Configured mail also delivers it, and the dialog reports delivery. The user's existing sessions end when they save their new password. The server checks team membership and permissions; owners use host recovery, and SSO accounts recover with their identity provider. [Reset a local user's password](./how-to/users-without-authkit.md#reset-a-local-users-password).

## Why does an imported saved query need testing again?

An export's test stamp belongs to its source server. **Import & verify** runs saved queries on this server with safe automatically chosen inputs and checks their output contracts. Eligible queries with missing test inputs or sample rows can receive an explicit manual approval. Connection and permission failures, SQL errors and other unapproved checks keep the draft unready. The check leaves Live unchanged. [Import and verify](./how-to/import-verify.md#approve-queries-without-samples).
