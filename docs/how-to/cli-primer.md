# Your first Cuttlely CLI project

[Download the CLI primer ZIP](https://cuttlely.com/downloads/cuttlely-cli-primer-2.4.0.zip) · Version 2.4.0

Open the extracted folder in your editor. You can try the examples with Node.js 20 or later, without Docker, a server or a model key. The first `npx` command downloads the CLI from npm.

## Pick an example

| Start with     | File                     | What to look for                                   |
| -------------- | ------------------------ | -------------------------------------------------- |
| An agent team  | `examples/harness.json`  | A chief, two specialists, a model and a calculator |
| A conversation | `examples/chatflow.json` | A prompt, memory, a model and a conversation chain |
| A dashboard    | `examples/dashflow.json` | Four cards with example source bindings            |

Each project stands alone. The `schemas` folder gives your editor and coding agent the matching JSON definitions. The included `AGENTS.md` explains how to review, test and maintain the files.

Prefer to start in your terminal? Generate the same guide, examples and schemas in a new folder.

```sh
npx --yes cuttlely@2.4.0 project setup --out studio
cd studio
```

## Check the team

From the folder containing `AGENTS.md`, run these commands.

```sh
npx --yes cuttlely@2.4.0 project validate examples/harness.json
npx --yes cuttlely@2.4.0 project inspect examples/harness.json
```

Validation reports five nodes and four connections. Inspection lists their IDs and names. The homepage demo runs the installed CLI inside `examples`, so the filenames there are shorter.

![The CLI reports a Harness with five nodes and four connections.](../images/cli/harness.png)

## Try a change with a coding agent

Open the folder in your coding assistant and give it this task.

> Read AGENTS.md. Edit the prompt in examples/chatflow.json so the assistant asks one clarifying question when a request is ambiguous. Preserve the input placeholder and existing connections. Show the diff, validate the file locally and explain the result. Stop before connecting to any server.

Run the checks yourself to see what changed.

```sh
npx --yes cuttlely@2.4.0 project validate examples/chatflow.json
npx --yes cuttlely@2.4.0 project validate examples/dashflow.json
```

Expect four Chatflow nodes and three connections, and four bound Dashflow cards. If a check fails, use the reported path to compare your edit with the corresponding schema. You can regenerate the examples in a separate directory to compare files.

![The Dashflow check shows four cards with bound sources.](../images/cli/dashflow.png)

## Move to a workspace

Local validation checks the JSON structure. You still need to test the model, credentials, tools and sources on your server. Ask your operator for [scoped CLI project access](../reference/access-keys.md#scoped-cli-projects). Keep keys out of prompts and project files.

Follow [Create a project from scratch](./developer-cli.md#create-a-project-from-scratch) to choose approved components, review bindings and save a private draft. For an existing app, start with [Check and deploy an existing project](./developer-cli.md#check-and-deploy-an-existing-project). Publishing takes separate approval.
