# Use Cuttlely with Claude Code, Codex or Grokbot

Give your coding agent a working project and ask it to change one thing. You’ll see exactly what it edited before you connect to a workspace. The first exercise works offline after installation.

Running on a hosted machine? Jump to [cloud agents and Grokbot VMs](#cloud-agents-and-grokbot-vms).

## 1. Set up the folder

Use Node.js 20 or newer in **the environment where your agent runs commands**. Start in a parent folder where `studio` doesn’t exist yet. In VS Code, use **Terminal → New Terminal**. If the agent runs in WSL, a container or a cloud workspace, install the CLI there.

```sh
npm install --global cuttlely@2.5.1
cuttlely --version
cuttlely project setup --out studio
cd studio
cuttlely project validate examples/harness.json
```

Expect version `2.5.1` and a Harness with five nodes and four connections. The folder contains `AGENTS.md`, editable examples and matching JSON schemas. Already downloaded the [primer ZIP](./cli-primer.md)? Open the extracted folder containing `AGENTS.md` and skip `project setup`.

![Harness validation reports five nodes and four connections.](../images/cli/harness.png)

## 2. Open the same folder in your agent

| Where you work | What to do                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code    | Start `claude` from inside `studio` if installed. Explicitly ask it to read `AGENTS.md`.                                                                                                                                           |
| Codex          | Open `studio` as the project, or start `codex` there if you use its CLI. For a hosted task, include the starter files in the accessible repository and install Cuttlely in that environment.                                       |
| Grokbot        | Give the agent access to the `studio` directory and a terminal that can run `cuttlely`. If your client only supports chat, have it propose a JSON patch and [run the check yourself](./developer-cli.md#make-a-reviewable-change). |
| VS Code        | Use **File → Open Folder** on `studio`. Start the agent in that workspace. Confirm its terminal can run `cuttlely --version`.                                                                                                      |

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

For a trusted remote terminal without a browser, add `--no-browser`. Open the printed link yourself. Confirm the server, account and workspace, select one private project and leave **Allow draft edits** off. On server 2.5.1, **Select all eligible projects** skips projects that fail the access checks, and **Unavailable for CLI access** lists the ones it skipped ([step 3](./connect-cli.md#sign-in-with-your-studio-account)). Enter the code from your terminal in Studio and choose **Connect CLI**. Never paste the link, code, token or session file into agent chat.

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

## Cloud agents and Grokbot VMs

**Start on the machine that runs the task.** A successful login on your laptop gives the remote agent no session. First decide whether you need a live connection. To design a Harness or check a JSON change, the agent can work offline.

### Prepare the remote machine

Give the agent a checkout containing the `studio` folder from step 1, including `AGENTS.md`, `examples/` and `schemas/`. Keep keys and session files out of the checkout. Use Node.js 20 or later. Run this in the remote setup script or VM terminal, before adding any credentials.

```sh
node --version
npm install --global --prefix "$HOME/.local" cuttlely@2.5.1
"$HOME/.local/bin/cuttlely" --version
```

From the repository root, run this in the **task shell**. Add the first line to each new shell if your runner resets `PATH`.

```sh
export PATH="$HOME/.local/bin:$PATH"
cd studio
cuttlely project validate examples/harness.json
```

Look for five nodes and four connections. If the command is missing, check that setup and the task use the same user and filesystem. If they differ, install in the task environment or bake the CLI into its base image.

| Agent                                                                              | Where to configure it                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Codex Cloud](https://developers.openai.com/codex/environments/cloud-environments) | In **Settings → Codex Cloud → Environments**, edit the environment for this repository. Add the install commands to its install script, allow the Studio host for connected tasks, then publish the prepared environment and start a new task. Keep sign-in out of the saved image. |
| [Claude Code on the web](https://code.claude.com/docs/en/cloud-environments)       | Open the environment selector under the new session box. Edit the setup script and add your Studio hostname to the network allowlist. Start the session with that environment and the branch containing `studio/`.                                                                  |
| [Grokbot VM](https://docs.grok.com/grok-bot/computer-and-apps)                     | Open the Bot’s computer, take control and use its terminal. Put the starter folder on that computer. Run the setup there and tell the Bot the exact folder to use. Check who shares the computer before granting any access.                                                        |

Installation needs access to your npm registry. A live task also needs HTTPS access to the Studio host **while the agent runs**. Use the server address reachable from that VM. `localhost` points to the VM. If the server is private, use an approved runner with network access or keep the task offline.

### Choose one way to connect

**You control a private terminal on the VM.** Run this yourself as the same OS user as the agent. Replace the example hostname. Use a private home directory outside Git and a shell without `CUTTLELY_API_KEY`.

```sh
cuttlely login --server https://studio.example.com --no-browser
```

Leave the command running. Open its link in your browser, select the workspace and one private project, then enter the terminal code in Studio. Keep draft edits off for the first check. Run `cuttlely whoami` in the VM and confirm the selection. Run `cuttlely logout` there before handing back or deleting the machine. Never copy a laptop session file or send pairing details through chat.

**The runner works unattended or has no private terminal.** Create a short-lived [scoped project key](./connect-cli.md#use-a-scoped-project-key) for one project with `project:read` and the listed permissions. Configure these values for the trusted task only.

| Name                    | Where it goes                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CUTTLELY_API_KEY`      | A protected runtime secret exposed to the CLI process. Anyone able to run commands with this variable can use the key. |
| `CUTTLELY_URL`          | A task variable containing your HTTPS Studio origin, such as `https://studio.example.com`.                             |
| `PROJECT_ID` and `KIND` | The exact project UUID and one of `HARNESS`, `CHATFLOW` or `DASHFLOW`.                                                 |

On a [Grok Team Bot](https://docs.grok.com/grok-bot/vault) you manage, use **Secrets → Add secret** for the key. A setup-only secret disappears before the task runs. An HTTP header injection rule alone does not supply the environment variable the CLI reads. If the runner cannot provide a protected runtime variable, run the live check in a trusted job and give the agent only the sanitized result.

```sh
set +x
: "${CUTTLELY_API_KEY:?Missing runtime secret}"
cuttlely doctor --server "${CUTTLELY_URL:?Missing Studio URL}"
cuttlely project state "${PROJECT_ID:?Missing project ID}" --kind "${KIND:?Missing kind}" --server "$CUTTLELY_URL" --output json
```

A successful `doctor` confirms connectivity. The project check confirms access and returns `liveRevision` and `draftHash`. If only the second check fails, verify the project ID, kind and linked Harness grants. Revoke the key in Studio after the job. Browser logout does not revoke a separate key.

### Give the cloud agent its first task

```text
Work in studio/ and read AGENTS.md. Validate examples/harness.json.
If the approved read-only connection is configured, check the named
project’s state and report only its live revision and whether a draft
exists. Otherwise stop after local validation. Never display credentials,
print the environment, initiate login, write a remote draft or publish.
```

## If it works for you but not for the agent

-   **Command missing** — Run `cuttlely --version` inside the agent’s terminal. Check the installation and PATH there.
-   **No session** — A cloud runner or container has its own home directory. Keep the agent offline if you can’t sign in there securely. For unattended jobs, inject a scoped key through the runner’s secret manager. Keep session files out of Git.
-   **Wrong server or missing project** — Check `cuttlely whoami` privately. A configured `CUTTLELY_API_KEY` selects key-based project access. Use a clean shell for browser login. If the project is missing, reconnect with the right workspace and selection.
-   **Draft write denied** — Read-only approval is the default. Reconnect with draft editing enabled only for intended projects if your team permissions allow it.

Sessions last up to eight hours. Revoke access when you’re done or before switching workspaces.

```sh
cuttlely logout
```
