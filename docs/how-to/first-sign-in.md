# Sign in for the first time

Create the owner account, sign in with it, and find the three places you’ll use in the next tutorials.

Use a fresh Cuttlely install with local sign-in enabled and access to its startup logs. For the 2.7.3 interface shown here, [build and start Cuttlely from source](./from-source.md) using a checkout with that interface. The [stable launcher](./self-host.md) installs 2.7.2. For that release, follow the [2.7.2 sign-in guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/sign-in.md) and [2.7.2 workspace guides](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/README.md).

If you received a local sign-in invitation, open the link. On **Set a password**, fill in **Password** and **Password again**, select **Save password**, then follow **Sign in** and use the email that received the invitation. If your workspace uses WorkOS or OIDC, follow the [remote invite steps](./sign-in.md#invite-people).

## Create your account

1. Open the Cuttlely address in your browser. On the setup page, find **Setup code**. If you haven’t opened the startup logs yet, the page gives separate instructions for **Docker Compose**, **npx / CLI**, and **Render**.
2. Copy the value after `Setup code:` from the startup logs into **Setup code** and select **Continue**. The code works once and expires after 60 minutes. Keep it private.
3. On **Create the owner account**, enter **Your name**, **Email**, **Password**, and **Password again**. Use at least eight characters with an uppercase letter, a lowercase letter, a digit and a symbol.
4. Select **Create Account**. The new account signs you in and opens **Chatflows** in Classic.

![Setup code page with an empty field and separate log instructions for Docker Compose, npx and Render](../images/tutorials/setup-code.png)

## Tour the workspace

In Classic, find the groups in the left sidebar. Select **Use the New UI** in the **Account menu** at the top right to see the same workspace with the New UI navigation.

| To open…          | Classic                                 | New UI                                  |
| ----------------- | --------------------------------------- | --------------------------------------- |
| The agent teams   | **Build → Harness · Agent Team**        | **Studio → Harness · Agent Team**       |
| The dashboards    | **Data & Dashboards → Dashflows**       | **Grasp → Dashflows**                   |
| Learning material | **Help → Docs** or **Help → Tutorials** | **Help → Docs** or **Help → Tutorials** |

On a fresh install, the agent team page offers working examples and Dashflows opens a blank canvas. Use **Toggle workspace navigation** in the header if the sidebar is closed.

## Check that you can sign back in

1. If you opened Dashflows, use your browser’s Back button to leave the editor. Open the **Account menu** and select **Logout**.
2. On the sign-in page, enter your **Email** and **Password**, then select **Sign in**.
3. Open the **Account menu** again and check that it shows the name you entered. Your workspace is ready for the other tutorials.

See [Sign in](./sign-in.md) for host setup, account recovery and invitations. Next, [build your first Agent Team](./first-agent-team.md) or [make a dashboard from sample sales](./dashflows-tutorials.md).
