# Agent Teams

<a id="harnesses"></a>

Open **Build → Harness · Agent Team** in Classic or **Studio → Harness · Agent Team** in New UI. An agent team is also called a harness. **Harness Prime** routes each question to the right **Harness Specialist** and combines the results.

This guide uses the Cuttlely 2.7.3 interface. On 2.7.2, use the [Cuttlely 2.7.2 Agent Teams guide](https://github.com/cuttlely/cuttlely/blob/v2.7.2/docs/how-to/harnesses.md).

## Start from a template

You need permission to view and create agent teams and use marketplace templates. Have a saved xAI or OpenAI credential ready. Selecting a saved model credential requires `credentials:view`. If you need one, see [how to save a model credential](../reference/harnesses.md#save-an-openai-key-as-a-credential).

1. Select **Start from template**, open **Chief of Staff Harness**, and select **Use Template**.
2. Select the chat model connected to **Harness Prime**. Confirm the model and its saved credential. If more than one credential matches, choose yours on the card.
3. Delete the **Postgres (MCP)** card connected to the analyst so you can test the sample note without a database.

See the reference to [connect another model](../reference/harnesses.md#connect-a-chat-model-to-harness-prime), [start with a blank canvas](../reference/harnesses.md#open-the-agent-team-page), or [configure the analyst’s database tool](../reference/harnesses.md#turn-on-the-analysts-database-tool).

## Save the harness

Select **Save Harness**, give the team a unique name such as `paper-kite-research`, and select **Save**. The first save of a runnable team goes **Live** and authorized callers can use it immediately. See the [save and readiness rules](../reference/harnesses.md#drafts-and-publish) for incomplete teams and later edits.

## Test it in the canvas chat

1. Open **Chat** on the saved canvas with the model and credential from above. Chat uses the saved draft when one exists, otherwise it uses Live.
2. Ask “What does the sample note say the researcher reads?” After the team answers, expand the researcher’s row on the **Run** card to see which tool ran.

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
