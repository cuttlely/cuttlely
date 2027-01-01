# Sign in for the first time

Set up the owner account or join a workspace by invitation. Then find the places you’ll use in the next tutorials and check that you can sign back in.

This tutorial uses the 2.7.3 interface. If you have an invite link, [join by invitation](#join-by-invitation). To set up your own workspace, use a fresh install with local sign-in enabled. With Node.js 20 or newer and Docker running, run `npx cuttlely@2.7.3 start`, then run `npx cuttlely@2.7.3 logs` to find the one-time setup link and code. If you [build and start Cuttlely from source](./from-source.md) using a checkout with the 2.7.3 interface, use its startup logs.

If your workspace runs 2.7.2, follow the [2.7.2 sign-in guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/sign-in.md) and [2.7.2 workspace guides](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/README.md).

<figure class="cl-doc-video" id="first-sign-in-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/onboarding/first-sign-in.webp?v=3fd68883" aria-label="Create the owner account and sign back in">
    <source src="/media/onboarding/first-sign-in.mp4?v=3198600f" type="video/mp4" />
    <track kind="captions" src="/media/onboarding/first-sign-in.vtt?v=e7effc1b" srclang="en" label="English" />
  </video>
  <figcaption>Create the owner account and sign back in (52 s) · <a href="https://cuttlely.com/media/onboarding/first-sign-in.mp4?v=3198600f">Open video</a> · <a href="https://cuttlely.com/media/onboarding/first-sign-in.vtt?v=e7effc1b">English captions</a></figcaption>
</figure>

## Create your account

1. Open setup using the link or code from the logs. The link and code remain valid until you create the owner account or the 60 minutes from issuance are up. Keep both private.

    - Open the one-time setup link. It submits the code and opens **Create the owner account**.
    - If you’re on another computer and the logged link uses `localhost`, open the Cuttlely server’s address with `/setup` at the end. On the server itself, you can also open its plain address. Paste the value after `Setup code:` from the startup logs into **Setup code** and select **Continue**. The page shows where to find the code for **Docker Compose**, **npx / CLI**, and **Render**.

2. On **Create the owner account**, enter **Your name**, **Email**, **Password**, and **Password again**. Use at least eight characters with an uppercase letter, a lowercase letter, a digit and a symbol.
3. Select **Create account**. The new account signs you in and opens **Chatflows** in Classic.

![Setup code page with an empty field and separate log instructions for Docker Compose, npx and Render](../images/tutorials/setup-code.png)

After creating the owner account, continue to the [workspace tour](#tour-the-workspace).

## Join by invitation

Open the one-time invite link you received and follow the option your workspace shows.

-   On **Set a password**, your workspace needs [local sign-in for invited members](./users-without-authkit.md#turn-it-on). Fill in **Password** and **Password again**, select **Save password**, then follow **Sign in**. Use the email address your workspace admin invited and the password you just saved.
-   On **Accept your invite**, select **Accept invite with WorkOS** or **Accept invite with OIDC**. Sign in with the provider using the email address your workspace admin invited.

Once you’re signed in, continue to the [workspace tour](#tour-the-workspace).

## Tour the workspace

In Classic, find the groups in the left sidebar. To switch from Classic, open the **Account menu** at the top right and turn on **Use the New UI**. Keep it on if you’re already in the New UI. Use **Toggle workspace navigation** in the header if the sidebar is closed. Your permissions determine which links appear.

| To open…          | Classic                                 | New UI                                  |
| ----------------- | --------------------------------------- | --------------------------------------- |
| The agent teams   | **Build → Harness · Agent Team**        | **Studio → Harness · Agent Team**       |
| The dashboards    | **Data & Dashboards → Dashflows**       | **Grasp → Dashflows**                   |
| Learning material | **Help → Docs** or **Help → Tutorials** | **Help → Docs** or **Help → Tutorials** |

As the owner of a fresh install, open **Harness · Agent Team** to see the templates and **Dashflows** to find the blank dashboard canvas. Dashflows is enabled by default.

If you were invited as a Viewer, open **Dashflows** to check for the **Team dashboards** heading. This page lists published dashboards you can open. On a fresh install it can say **No published dashboards are available to you in this team.**

## Check that you can sign back in

1. If you’re in the full-screen Dashflows editor, use your browser’s Back button to return to the workspace. Open the **Account menu** and select **Logout**.
2. Use the same sign-in method you used to join. If you use a Cuttlely password, enter your **Email** and **Password**, then select **Sign in**. If your workspace uses single sign-on, select **Sign in with WorkOS** or **Sign in with OIDC**, then follow the provider’s sign-in steps.
3. Open the **Account menu** again and check that it shows your name.

See [Sign in](./sign-in.md) for host setup, account recovery and invitations. For more navigation practice, take the [New UI tour](./new-ui-tour.md). With author permissions, [build your first Agent Team](./first-agent-team.md) or [make a dashboard from sample sales](./dashflows-tutorials.md).
