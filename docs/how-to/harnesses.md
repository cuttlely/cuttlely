# Agent Teams

<a id="harnesses"></a>

Open **Build → Harness · Agent Team** in Classic or **Studio → Harness · Agent Team** in New UI. An agent team is also called a harness. **Harness Prime** routes each question to the right **Harness Specialist** and combines the results.

## Start from a template

1. Select **Start from template**, open **Chief of Staff Harness**, and select **Use Template**.
2. Select the chat model connected to **Harness Prime**. Choose a saved credential and a model. To use another provider, delete the existing model card first to free Prime’s **Chat Model** input. Add the replacement from **Add Nodes**, connect it to **Chat Model**, then select its model and any required credential. [Save a model credential](../reference/harnesses.md#save-an-openai-key-as-a-credential) if you need one.
3. If you’re starting with just the sample note, delete the **Postgres (MCP)** card connected to the analyst so the team can run without a database. To run database questions too, keep that card and start at step 2 of the [Analyst quickstart](./analyst.md#quick-start) to configure a saved read-only connection, selected tables and the query action.

To start with a blank canvas, select **New agent team** and follow **Getting started**.

1. Add a Harness Prime, at least one Harness Specialist, and a chat model. Connect the model to Prime's **Chat Model** input and each specialist to Prime's **Specialists** input.
2. Give each specialist a unique **Name**, such as `researcher`. Use 1 to 64 characters. Start with a letter from A–Z or a–z and use only those letters, digits, underscores or hyphens.
3. Choose a model on the chat model card and select a credential on each chat model that requires one.

Use [Build a team with AI](../reference/harnesses.md#build-a-team-with-ai) when you have a model credential and want to describe your team.

## Save the harness

Select **Save Harness** and give the team a name such as `paper-kite-research`. The first time you select **Save** on a runnable team, it goes **Live** and authorized callers can use it immediately. With drafts enabled, the first save of an incomplete team creates a draft. Complete the required settings before publishing. See the [save and readiness rules](../reference/harnesses.md#drafts-and-publish).

A harness import matches saved credentials by name and type. If the import stops because more than one credential has that name and type, keep exactly one of those credentials, then import again.

## Test it in the canvas chat

1. Open **Chat** on the saved canvas. Chat uses the saved draft when one exists, otherwise it uses Live.
2. For the Chief of Staff template, ask “What does the sample note say the researcher reads?” On the **Run** card, expand the researcher’s row to see which tool ran.
3. If you saved further edits as a draft, select **Publish** when the draft is ready for callers. You can [compare recent questions on Draft and Live](./versioning.md#check-recent-questions-before-you-publish) before publishing.

See how to [call the team from an app](../reference/harnesses.md#run-it-from-your-app-with-an-api-key), [connect it to a chatflow](../reference/harnesses.md#call-the-harness-from-a-chatflow) or [run it on a schedule](../reference/harnesses.md#run-it-on-a-schedule). For runtime behavior, run cards and troubleshooting, see the [Agent Teams reference](../reference/harnesses.md).

## Agent Teams reference

-   <a id="open-the-agent-team-page"></a>[Open the agent team page](../reference/harnesses.md#open-the-agent-team-page)
-   <a id="save-an-openai-key-as-a-credential"></a>[Save an OpenAI key as a credential](../reference/harnesses.md#save-an-openai-key-as-a-credential)
-   <a id="connect-a-chat-model-to-harness-prime"></a>[Connect a chat model to Harness Prime](../reference/harnesses.md#connect-a-chat-model-to-harness-prime)
-   <a id="turn-on-the-analysts-database-tool"></a>[Turn on the analyst's database tool](../reference/harnesses.md#turn-on-the-analysts-database-tool)
-   <a id="give-a-specialist-playbooks"></a>[Give a specialist playbooks](../reference/harnesses.md#give-a-specialist-playbooks)
-   <a id="read-web-pages-as-source-text"></a>[Read web pages as source text](../reference/harnesses.md#read-web-pages-as-source-text)
-   <a id="tidy-the-layout"></a>[Tidy the layout](../reference/harnesses.md#tidy-the-layout)
-   <a id="edit-the-harness-json"></a>[Edit the harness JSON](../reference/harnesses.md#edit-the-harness-json)
-   <a id="drafts-and-publish"></a>[Drafts and Publish](../reference/harnesses.md#drafts-and-publish)
-   <a id="read-the-run-card"></a>[Read the run card](../reference/harnesses.md#read-the-run-card)
-   <a id="while-a-run-works"></a>[While a run works](../reference/harnesses.md#while-a-run-works)
-   <a id="how-long-a-turn-should-take"></a>[How long a turn should take](../reference/harnesses.md#how-long-a-turn-should-take)
-   <a id="build-a-team-with-ai"></a>[Build a team with AI](../reference/harnesses.md#build-a-team-with-ai)
-   <a id="run-it-from-the-harness-page"></a>[Run it from the harness page](../reference/harnesses.md#run-it-from-the-harness-page)
-   <a id="look-at-earlier-runs"></a>[Look at earlier runs](../reference/harnesses.md#look-at-earlier-runs)
-   <a id="run-it-from-your-app-with-an-api-key"></a>[Run it from your app with an API key](../reference/harnesses.md#run-it-from-your-app-with-an-api-key)
-   <a id="run-it-on-a-schedule"></a>[Run it on a schedule](../reference/harnesses.md#run-it-on-a-schedule)
-   <a id="call-the-harness-from-a-chatflow"></a>[Call the harness from a chatflow](../reference/harnesses.md#call-the-harness-from-a-chatflow)
-   <a id="make-files-with-the-assets-preset"></a>[Make files with the assets preset](../reference/harnesses.md#make-files-with-the-assets-preset)
-   <a id="delete-a-harness"></a>[Delete a harness](../reference/harnesses.md#delete-a-harness)
-   <a id="troubleshooting"></a>[Troubleshooting](../reference/harnesses.md#troubleshooting)
-   <a id="prediction-api"></a>[Prediction API](../reference/harnesses.md#prediction-api)
-   <a id="profiles-at-startup"></a>[Profiles at startup](../reference/harnesses.md#profiles-at-startup)
-   <a id="agent-runtime-health"></a>[Agent runtime health](../reference/harnesses.md#agent-runtime-health)
-   <a id="runtime-warm-up"></a>[Runtime warm-up](../reference/harnesses.md#runtime-warm-up)
-   <a id="bulk-testing-pinned-queries-from-harness-configuration"></a>[Bulk-testing pinned queries from Harness configuration](../reference/harnesses.md#bulk-testing-pinned-queries-from-harness-configuration)
-   <a id="related"></a>[Related guides](../reference/harnesses.md#related)
