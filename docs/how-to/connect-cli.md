# Connect the CLI to your workspace

Use this guide to check a private Harness, Chatflow or Dashflow on an existing Cuttlely server. The two checks below read the server version and the project's revision. They leave the project unchanged.

**Using Cuttlely 2.4.0?** Use the scoped key steps below. You need Node.js 20 or later and a terminal. Docker is unnecessary for a remote connection. To try sample projects without signing in, [start with the primer](./cli-primer.md).

## 1. Find your server and project

Open Studio, switch to your workspace and open the project. Take two values from your address bar.

| If the address looks like this | Copy this part |
| --- | --- |
| `https://studio.example.com/harnesscanvas/12345678-1234-4000-8000-123456789abc` | Server → `https://studio.example.com` |
| The same address | Project ID → `12345678-1234-4000-8000-123456789abc` |

Use your own server and UUID. Leave off the canvas path, `/api/v1`, and any query string. Confirm the server name before providing a credential.

## 2. Get read access

Already have a scoped project key? [Go to the terminal](#3-check-the-connection). Otherwise, ask a workspace key manager to create one for you, or follow these steps if you have that permission.

1. In the same workspace, open **Access Keys → Create Key**. Give the key a name that describes its purpose.
2. Under **What will this key do?**, select **Configure CLI project access**. Open **Advanced** if it is collapsed.
3. Select the `project:read` operation, the permissions below and the exact project under **Resources this key may access**. You can select several named projects in one workspace. Leave **All resources** off.
4. Check **Allow server callers without an Origin header** for the terminal. Keep your team's IP restrictions and expiry policy.
5. Choose **Add**, review any missing access and save the one-time secret in your secret manager. Keep it out of source files, chat, screenshots and command history.

| Project | Kind for the terminal | Permissions and targets |
| --- | --- | --- |
| Private Harness | `HARNESS` | `chatflows:view` and the Harness itself |
| Private Chatflow | `CHATFLOW` | `chatflows:view` and the Chatflow |
| Team dashboard without a public link | `DASHFLOW` | `chatflows:view`, `dashflows:design` and the dashboard |

Select backing or nested Harnesses under **Harness references**. A reference allows the dependency. To inspect a Harness directly, select it under **Harnesses**.

## 3. Check the connection

These commands use Bash on macOS, Linux or WSL. In a new terminal, run the following lines. Enter your actual server URL and paste your **Cuttlely workspace key** at the hidden prompt. The first run downloads the pinned CLI from npm.

```bash
set +x
read -rp "Studio URL (https://...): " CUTTLELY_URL
read -rsp "Cuttlely access key: " CUTTLELY_API_KEY
echo
export CUTTLELY_API_KEY
npx --yes cuttlely@2.4.0 doctor --server "$CUTTLELY_URL"
```

Look for **Ready** and **Bearer verified**. The server recognizes your key. Check the project grant separately in the same terminal.

```bash
read -rp "Project UUID: " PROJECT_ID
read -rp "Kind (HARNESS, CHATFLOW or DASHFLOW): " KIND
npx --yes cuttlely@2.4.0 project state "$PROJECT_ID" --kind "$KIND" --server "$CUTTLELY_URL"
```

You should see the project ID, kind, `liveRevision` and `draftHash`. A null draft hash means the project has no saved draft. In 2.4.0, project commands require the explicit `--server` flag even when the URL is in an environment variable.

When you finish, clear the key from the shell.

```bash
unset CUTTLELY_API_KEY
```

## If a check fails

| What you see | What to check |
| --- | --- |
| Missing `--server` or invalid URL | Use the HTTPS origin and include `--server "$CUTTLELY_URL"` in the project command. |
| Sign-in page or unexpected response | Confirm that your network reaches this server and its API. Ask the operator whether a proxy is redirecting API requests. |
| 401 or key rejected | Check the server, expiry and revocation. An npm token, provider key or Studio password cannot sign in to the project API. |
| Doctor passes but the project returns 403 or 404 | Recheck workspace, project ID, kind, private status, exact grant, dependencies and the key owner's current permissions. |
| Project access is missing or enforcement is off | Ask the instance operator to check the settings below before changing any access. |

### For the instance operator

Check **Admin → Server settings → Security & network → Access keys → Access-key enforcement**. Project operations require effective mode **On**. The default is Off. The setting affects existing integrations across the installation. Follow the [migration and compatibility checks](./access-keys.md#1-prepare-enforcement-with-the-instance-operator) before enabling it.

[Creating a new project](./developer-cli.md#create-a-project-from-scratch) requires a dedicated creator key, PostgreSQL and approved components or Harness references. To update an existing project, [review a plan and test the draft](./developer-cli.md#check-and-deploy-an-existing-project). Keep publishing on a separate key.
