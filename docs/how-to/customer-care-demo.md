# How the customer care demo works

[Try the demo](./try-the-demo.md) opens **customer-care-demo**, a team that investigates late orders for Larkfield Home, a fictional store. To see why the two complaints call for different remedies, check whether the carrier picked up each parcel.

## The team

Each specialist on a new demo canvas uses `skill_view` to read one assigned [playbook](./harnesses.md#give-a-specialist-playbooks). The playbooks contain synthetic records as of October 6, 2026. The specialists need no Python grant or access to files on the host.

| Specialist   | Read-only playbook                                                   | What to look for                                                     |
| ------------ | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `customer`   | [`customer-facts`](../../samples/demo/customer-care/customer.md)     | Customer tier, order history, previous delays and credits            |
| `operations` | [`operations-facts`](../../samples/demo/customer-care/operations.md) | Warehouse and carrier scans, held orders, stock and arrival dates    |
| `policy`     | [`policy-facts`](../../samples/demo/customer-care/policy.md)         | Service Recovery Policy and precomputed remedies for both complaints |

To inspect one, open a **Harness Specialist** card and look under **Additional Parameters** → **Playbooks**. The [demo plan](../../packages/server/src/services/demo/plan.ts) defines the team, instructions and starter questions. Opening an older saved canvas keeps its original configuration.

## Make one step wait for another

For a complaint, Harness Prime asks `customer` for the account history and `operations` for the parcel history in parallel. Its instructions specify `"after": "operations"` for `policy`. That step needs the scans to decide who caused the delay. It can return the remedies for every tier without waiting for the customer's account history.

Select the first starter and [open the run card](./harnesses.md#read-the-run-card). Check that the policy specialist received the operations result for the same order. In the third starter, the dependency changes. Operations identifies the held orders, then customer matches those order numbers to tiers.

The screenshots below show an earlier run. Its tool names and timing can differ from a new playbook run.

![Earlier customer care run for Maya's order. Harness Prime sent work to customer, operations, then policy. The policy row is expanded.](../images/try-the-demo/customer-care-policy.png)

## Keep the amounts out of the model

The policy playbook includes a worked table for each complaint. Harness Prime combines the common steps for that order with one row selected by tier and whether the customer had another late delivery in the previous 120 days. The table supplies the amounts.

-   **LH-20417** failed a warehouse scale check before pickup (section 1.2). Maya is Plus, and her earlier order arrived late 52 days ago. The repeat rule (section 3.1) gives her the Premier remedy. The reship option includes a $9.95 shipping refund, $55.80 in store credit and a call from the Customer Care Lead (sections 2.1, 2.3). She also has the choice of a full refund (section 3.2).
-   **LH-20398** had a pickup scan before a snow closure (section 1.3). Daniel is Standard with no repeat delay. His remedy is a carrier trace and a $10 goodwill credit, with no shipping refund (sections 2.2, 2.4). The October 5 scan is too recent to justify a reship on October 6.

If the scans, order number or amounts fail to match a worked example, the policy specialist should cite the rules and flag the missing evidence.

## Tell Harness Prime what a good answer looks like

The complaint reply has four parts. **Decision** states who caused the delay and what to offer. **Reply to the customer** explains the choices. **Actions** lists the proposed next steps, including an operations incident in Maya’s case for the five orders held in packing wave `W-0929-B`. **Evidence** ties the answer to the account history, scans and policy sections. The demo drafts a reply and checklist. It sends no email, refunds no money and ships no parcels.

![Earlier run showing Maya's reply, the proposed actions and evidence from the three specialists.](../images/try-the-demo/customer-care-answer.png)

## Build a similar team

1. Under **Harness · Agent Team**, select **New agent team**. Connect a chat model to Harness Prime and add a **Harness Specialist** for each source.
2. Give each specialist a **Routing summary** and one playbook with a **Name**, **When to use** and **Content**. Start with fictional cases. Leave **Code execution** and **Files** off.
3. In **Instructions**, name the playbook to read with `skill_view`, the evidence to return and what to say when a fact is missing.
4. Tell Harness Prime which steps depend on earlier findings, how to choose a remedy and what to include in the answer.
5. Save and test in the canvas chat. Compare the two complaints with the expected outcomes above, then try an unknown order and check that the reply flags the missing evidence.

## Next

-   [Harnesses](./harnesses.md)
-   [Give a specialist its own tables](./analyst.md)
-   [Context and tokens](./context-and-tokens.md)
-   [Call the team from your app](./harnesses.md#call-the-harness-from-a-chatflow)
