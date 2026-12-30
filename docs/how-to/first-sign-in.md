# Sign in for the first time

Set up the owner account or join a workspace by invitation. Then find the places you’ll use in the next tutorials and check that you can sign back in.

This tutorial uses the 2.7.3 interface. If you have an invite link, [join by invitation](#join-by-invitation). To set up your own workspace, use a fresh install with local sign-in enabled and access to its startup logs. [Build and start Cuttlely from source](./from-source.md) using a checkout with the 2.7.3 interface.

The [stable launcher](./self-host.md) installs 2.7.2. For that release, follow the [2.7.2 sign-in guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/sign-in.md) and [2.7.2 workspace guides](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/README.md).

## Create your account

1. Open the Cuttlely address in your browser. On the setup page, find **Setup code**. If you haven’t opened the startup logs yet, the page gives separate instructions for **Docker Compose**, **npx / CLI**, and **Render**.
2. Copy the value after `Setup code:` from the startup logs into **Setup code** and select **Continue**. The code works once and expires after 60 minutes. Keep it private.
3. On **Create the owner account**, enter **Your name**, **Email**, **Password**, and **Password again**. Use at least eight characters with an uppercase letter, a lowercase letter, a digit and a symbol.
4. Select **Create Account**. The new account signs you in and opens **Chatflows** in Classic.

![Setup code page with an empty field and separate log instructions for Docker Compose, npx and Render](../images/tutorials/setup-code.png)

After creating the owner account, continue to the [workspace tour](#tour-the-workspace).

## Join by invitation

Open the one-time invite link you received and follow the option your workspace shows.

-   On **Set a password**, fill in **Password** and **Password again**, select **Save password**, then follow **Sign in**. Use the email that received the invitation and the password you just saved.
-   On **Accept your invite**, select **Accept invite with WorkOS** or **Accept invite with OIDC**. Sign in with the provider using the email that received the invitation.

Once you’re signed in, continue to the [workspace tour](#tour-the-workspace).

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
2. Use the same sign-in method you used to join. If you use a Cuttlely password, enter your **Email** and **Password**, then select **Sign in**. If your workspace uses single sign-on, select **Sign in with WorkOS** or **Sign in with OIDC**, then follow the provider’s sign-in steps.
3. Open the **Account menu** again and check that it shows your name. Your workspace is ready for the other tutorials.

See [Sign in](./sign-in.md) for host setup, account recovery and invitations. Next, [build your first Agent Team](./first-agent-team.md) or [make a dashboard from sample sales](./dashflows-tutorials.md).
