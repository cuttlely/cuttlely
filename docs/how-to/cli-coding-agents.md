# Use Cuttlely with Claude Code, Codex or Grokbot

Give your coding agent a working project and ask it to change one thing. You’ll see exactly what it edited before you connect to a workspace. The first exercise works offline after installation.

## 1. Set up the folder

Use Node.js 20 or newer in **the environment where your agent runs commands**. Start in a parent folder where `studio` doesn’t exist yet. In VS Code, use **Terminal → New Terminal**. If the agent runs in WSL, a container or a cloud workspace, install the CLI there.

```sh
npm install --global cuttlely@2.5.0
cuttlely --version
cuttlely project setup --out studio
cd studio
cuttlely project validate examples/harness.json
```

Expect version `2.5.0` and a Harness with five nodes and four connections. The folder contains `AGENTS.md`, editable examples and matching JSON schemas. Already downloaded the [primer ZIP](./cli-primer.md)? Open the extracted folder containing `AGENTS.md` and skip `project setup`.

![Harness validation reports five nodes and four connections.](../images/cli/harness.png)

## 2. Open the same folder in your agent

| Where you work | What to do |
| --- | --- |
| Claude Code | Start `claude` from inside `studio` if installed. Explicitly ask it to read `AGENTS.md`. |
| Codex | Open `studio` as the project, or start `codex` there if you use its CLI. For a hosted task, include the starter files in the accessible repository and install Cuttlely in that environment. |
| Grokbot | Give the agent access to the `studio` directory and a terminal that can run `cuttlely`. If your client only supports chat, have it propose a JSON patch and [run the check yourself](./developer-cli.md#make-a-reviewable-change). |
| VS Code | Use **File → Open Folder** on `studio`. Start the agent in that workspace. Confirm its terminal can run `cuttlely --version`. |

Paste this into the agent chat. It needs permission to read the example, write a new local file and run the validation commands.

```text
Read AGENTS.md and schemas/chatflow.schema.json in this folder.
Copy examples/chatflow.json to planner.json. Edit only the system prompt
so the planner asks for the project goal and deadline before proposing
a schedule. Keep {input}, all node IDs and every connection intact.
Run cuttlely project validate planner.json
and cuttlely project diff examples/chatflow.json planner.json.
Show me the changed field and the validation result. Stay offline.
Do not connect to a server, save a remote draft or publish.
```

Check the result in your terminal.

```sh
cuttlely project validate planner.json
cuttlely project diff examples/chatflow.json planner.json
```

Look for four nodes, three connections and exactly one change at `/nodes/2/data/inputs/systemMessagePrompt`. If the agent only described the change, confirm it has file and terminal access. Local validation checks structure. A real model response requires a configured server.

## 3. Connect to a private project

**You handle sign-in.** Use a trusted terminal under the same OS user and home directory as the agent. Replace the example address with your Cuttlely server. Browser sign-in requires CLI and server 2.5.0 or later and [scoped access-key enforcement](./connect-cli.md#for-the-instance-operator). For 2.4.0, use the [scoped key guide](./connect-cli.md#use-a-scoped-project-key).

```sh
cuttlely login --server https://studio.example.com
```

For a trusted remote terminal without a browser, add `--no-browser`. Open the printed link yourself. Confirm the server, account and workspace, select one private project and leave **Allow draft edits** off. Enter the code from your terminal in Studio and choose **Connect CLI**. Never paste the link, code, token or session file into agent chat.

![Studio approval with one private project selected for reading.](../images/cli/connect-terminal.png)

```sh
cuttlely whoami
cuttlely doctor
```

Check the approved workspace and projects. Replace the name below with an exact Harness name from `whoami`. For a Chatflow or Dashflow, change the kind to `CHATFLOW` or `DASHFLOW`. Use the project ID when names repeat.

```sh
cuttlely project state "My team" --kind HARNESS
```

Try a read-only task in the agent. Replace the same sample name before sending.

```text
Read AGENTS.md. Run cuttlely project state "My team" --kind HARNESS.
Tell me the live revision and whether a saved draft exists. Stop on
an access error. Do not change the project or print credentials.
```

A null `draftHash` means there is no saved draft. To change an existing project, [review a plan](./developer-cli.md#review-save-and-test) before approving a draft write. [Creating a new remote project](./developer-cli.md#create-a-project-from-scratch), running, evaluating and publishing require separate scoped grants.

## If it works for you but not for the agent

- **Command missing** — Run `cuttlely --version` inside the agent’s terminal. Check the installation and PATH there.
- **No session** — A cloud runner or container has its own home directory. Keep the agent offline if you can’t sign in there securely. For unattended jobs, inject a scoped key through the runner’s secret manager. Keep session files out of Git.
- **Wrong server or missing project** — Check `cuttlely whoami` privately. A configured `CUTTLELY_API_KEY` selects key-based project access. Use a clean shell for browser login. If the project is missing, reconnect with the right workspace and selection.
- **Draft write denied** — Read-only approval is the default. Reconnect with draft editing enabled only for intended projects if your team permissions allow it.

Sessions last up to eight hours. Revoke access when you’re done or before switching workspaces.

```sh
cuttlely logout
```
