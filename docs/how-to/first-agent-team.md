# Build your first Agent Team

Build a team that answers a question about a built-in sample note. The lead agent, **Harness Prime**, coordinates the work and the **Harness Specialist** called `researcher` reads the note.

[Sign in](./first-sign-in.md) to Cuttlely using the 2.7.3 interface. You need permission to view, create and run agent teams, use marketplace templates, and select a saved model credential. If you need a new credential, you also need permission to create it. Use a credential with access to `gpt-4.1-mini` or get an OpenAI API key from your provider account. The template includes the sample note. Cuttlely builds the search index in memory from the note using **Local Hash Embeddings**.

<figure class="cl-doc-video" id="agent-team-video">
  <video controls playsinline preload="metadata" width="1280" height="720" poster="/media/onboarding/first-agent-team.webp?v=7d0b37ac" aria-label="Build your first Agent Team from a template">
    <source src="/media/onboarding/first-agent-team.mp4?v=551b5a3c" type="video/mp4" />
    <track kind="captions" src="/media/onboarding/first-agent-team.vtt?v=d70bb439" srclang="en" label="English" />
  </video>
  <figcaption>Build your first Agent Team from a template (88 s) · <a href="https://cuttlely.com/media/onboarding/first-agent-team.mp4?v=551b5a3c">Open video</a> · <a href="https://cuttlely.com/media/onboarding/first-agent-team.vtt?v=d70bb439">English captions</a></figcaption>
</figure>

## Open the starter team

1. In Classic, select **Build → Harness · Agent Team**. In New UI, select **Studio → Harness · Agent Team**.
2. Select **Start from template**, choose **Chief of Staff Harness**, and select **Use Template**. The canvas opens with eight connected cards.
3. Select **Postgres (MCP)** and use **Delete** on the card. Select the **Harness Specialist** whose name is `analyst` and delete it too. Keep `researcher`, which is connected to the **In-Memory Vector Store** and the sample note on the **Plain Text** card.

## Connect the model and save

1. If **OpenAI** is already connected to **Harness Prime**, keep it and skip to step 3. If a different model card is connected, such as **xAI Grok**, select that card and use **Delete**. Open **Add Nodes** (the **+** button), type `OpenAI` in **Search nodes** and select **OpenAI**. Close **Add Nodes** with the **+** button if it stays open.
2. Use **Fit view** in the canvas controls if the cards are far apart. Drag from the output dot on the right edge of **OpenAI** to the **Chat Model** input dot on the left edge of **Harness Prime**. A line should connect the two cards.
3. Select **OpenAI** and check **Connect Credential**. If your saved credential is already selected, keep it. Otherwise pick it or choose **Create New**. For a new credential, enter a name such as `Sample note model` in **Credential Name** and your key in **OpenAI Api Key**, then select **Add**. Keep the key in the credential form.
4. If **Model Name** shows a different model or is blank, enter `gpt-4.1-mini` and press Enter. Select **Close settings**, then **Save Harness**. Name the team `sample-note-team` and select **Save**. Check for **Live** in the header. The first save of a runnable team makes it available to authorized callers.

## Ask about the note

1. Select **Chat** on the canvas. Enter “What does the sample note say the researcher reads?” and press Enter.
2. Look for an answer that mentions the in-memory vector store. On the **Run** card, expand **researcher** and check that the in-memory search tool completed.

The [Agent Teams guide](./harnesses.md) explains other models and how to run the team from your app. To give a separate team controlled access to a reporting database, [set up Query Lab](./query-lab-from-scratch.md).
