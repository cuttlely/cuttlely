# Try the demo

Ask an agent team to investigate a late espresso machine order from Larkfield Home. Three specialists check the account, trace the parcel and apply the store's policy. Harness Prime drafts a reply and shows the evidence behind it. The store, customers and orders are fictional. You need one chat model key. No customer data or database connection is required.

The same card also offers a [bakery quickstart](#the-bakery-quickstart). The screenshots in this guide show earlier runs. New demos use read-only playbooks, so the tools and charts can look different.

## Open it

1. Sign in and find **Try the demo** on the empty **Chatflows** page or the empty **Harness · Agent Team** page.

    ![The Try the demo card on the Chatflows page, above What are you building.](../images/try-the-demo/try-the-demo-card.png)

2. Pick a saved **Model key** or select **Add a model key**. Choose your provider, such as **OpenAI API**, name the credential, paste the key in the credential form and select **Add**.

    ![The Try the demo card with OpenAI demo selected, Add another key, Try the demo and Or start with the bakery quickstart.](../images/try-the-demo/try-the-demo-key.png)

3. Select **Try the demo**. Cuttlely saves **customer-care-demo** and opens the test chat. The three starters cover Maya's refund request for order LH-20417, Daniel's missing duvet set for order LH-20398 and a list of orders held in the warehouse.

    ![The customer-care-demo chat over its canvas with the three starter questions.](../images/try-the-demo/customer-care-open.png)

4. Select Maya's question. Harness Prime asks `customer` and `operations` to investigate in parallel, then sends the findings from operations to `policy`. Expand a row in the run card to inspect the task and tools.

    ![Earlier run for Maya's late espresso machine. The policy step is open and the decision lists a $9.95 shipping refund, a reship by October 8 and $55.80 in store credit.](../images/try-the-demo/customer-care-policy.png)

5. Read the **Decision**, **Reply to the customer**, **Actions** and **Evidence**. The checklist describes what a support team could do. The demo sends no customer emails and issues no refunds.

    ![Reply to Maya with the shipping refund, reship from Reno and store credit, followed by actions and evidence.](../images/try-the-demo/customer-care-answer.png)

## Why the answer is not the obvious one

Maya's tracking page has been stuck for a week. The sample records show why.

-   **Operations** finds that the parcel weighed 4.1 kg at the outbound scale, well below the expected 9.8 kg. The warehouse held it along with four others. The carrier only has a label creation event and never picked it up.
-   **Policy** assigns responsibility to Larkfield Home because the delay began before pickup. The policy allows a store credit even though Maya already received a goodwill credit.
-   **Customer** finds that Maya is a Plus member who had another late delivery 52 days ago. The 120-day repeat rule qualifies her for the Premier remedy.

Look for the choice between a full refund and an Express reship from Reno arriving October 8, 2026. The reship option includes a $9.95 shipping refund, $55.80 in store credit and a call from the Customer Care Lead. The actions should include recalling the held parcel and opening an incident for packing wave `W-0929-B`.

Try Daniel's question next. The carrier picked up his parcel before a snow closure delayed it. The expected response is a carrier trace and a $10 goodwill credit. A reship requires three business days without a scan or a declaration that the parcel is lost.

![Earlier answer to Daniel's complaint with the operations step expanded and the carrier trace and goodwill credit in the decision.](../images/try-the-demo/customer-care-carrier.png)

The third starter asks which held orders belong to Plus or Premier customers. Operations finds five held orders. The customer specialist matches LH-20417 and LH-20420 to Plus members and LH-20409 to a Premier member.

![Five orders in exception cage E-2 after failed scale checks, with each customer's name and tier.](../images/try-the-demo/customer-care-held.png)

## What the demo makes

On a new **customer-care-demo** canvas, each specialist uses `skill_view` to read its own approved playbook. `customer-facts` covers account history, `operations-facts` covers scans and stock, and `policy-facts` contains the Service Recovery Policy and precomputed remedy tables for both complaints. No Python grant or host file access is needed.

The [customer care guide](./customer-care-demo.md) shows how to check each specialist's evidence and build a similar team. **Open the demo** reopens the saved canvas with its existing settings and edits.

## The bakery quickstart

Select **Or start with the bakery quickstart** to open **bakery-demo**. Try the three starters in order.

1. Ask which products brought in the most revenue from January through June 2026. The analyst reads [`sales-facts`](../../samples/demo/bakery/sales.md) with `skill_view`. Look for an inline text bar chart with dollar labels. Croissants lead with $46,908.75 across both shops.
2. Ask about Old Town's opening hours and which items contain nuts. The librarian uses `skill_view` to read `handbook-facts`, a read-only playbook built from the [sample handbook pages](../../samples/etl/data/bakery-handbook). Check that Old Town closes on Mondays and the lemon tart contains almonds. Both kitchens handle tree nuts, so the handbook offers no nut-free guarantee.
3. Compare March 2026 croissant sales in units. Riverside sold 1,346 and Old Town sold 1,011, a difference of 335.

![The bakery-demo chat with starters for revenue, shop hours and allergens, and March croissant sales.](../images/try-the-demo/demo-open.png)

The older run below shows an image chart. New bakery demos show charts as text in the reply and produce no PNG attachment.

![Earlier bakery run with an image chart comparing 1,346 croissants at Riverside with 1,011 at Old Town.](../images/try-the-demo/demo-chart.png)

## Troubleshooting

-   **Can't find the card?** Each list shows the card only while that list is empty. **Hide** dismisses it in this browser. Open a saved demo directly from **Harness · Agent Team**.
-   **Can't start a new demo?** Select a compatible chat model key. If you cannot see or add a key, ask your administrator for help with a model credential.
-   **Seeing a Python request?** An older saved canvas keeps its original tools. Check **Additional Parameters** → **Playbooks** on the specialist. To try the new setup while keeping your existing work, use a fresh test installation. Leave execution permissions unchanged.
-   **No Bakery Handbook pipeline?** New bakery demos read the handbook directly from the librarian’s playbook. Setup creates no ETL pipeline. To explore ETL separately, [import a sample](./etl.md#import-a-sample) and choose **Bakery Handbook**.

## Use the API

With an authorized session, `POST /api/v1/demo` with `{"credentialId": "<id>"}` creates or returns the customer care team. Add `"demo": "bakery"` for the bakery. Use the saved credential ID in the request body and keep the key in **Credentials**.

## Next

-   [How the customer care demo works](./customer-care-demo.md)
-   [Build your own team](./harnesses.md#build-a-team-with-ai)
-   [Give a specialist its own tables](./analyst.md)
-   [Put a pipeline behind a team](./etl.md)
-   [Call the team from your app](./harnesses.md#call-the-harness-from-a-chatflow)
