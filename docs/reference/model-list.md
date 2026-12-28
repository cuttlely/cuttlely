# Updating the model list

For maintainers. The model dropdowns on chat model, LLM and embedding nodes, and the cost figures in agentflow runs, come from one file that Cuttlely maintainers keep by hand: `packages/components/models.json` in this repository. It is never synced from another project. Add a model when a provider ships one people ask for, and review the file before every release.

## How servers get it

Each Cuttlely build bundles the copy of `models.json` it was built from. A running server also fetches the current file from `main`:

```
https://raw.githubusercontent.com/cuttlely/cuttlely/main/packages/components/models.json
```

So a model merged to `main` reaches running servers within a day, without a release. The fetch has a 5 second timeout and happens at most once every 24 hours, the first time a dropdown or a cost lookup needs the list. The server checks that the answer has the shape below before using it. On any failure (no network, a timeout, an error status, a file that is not a model list) it keeps the last successful copy from the canonical URL, or uses the bundled copy if there is no cached fetch. It tries again after 24 hours. While the repository is private every fetch fails, so servers use the bundled copy.

Operators control this with one setting, `MODEL_LIST_CONFIG_JSON`:

| Value       | What the server uses                                                                    |
| ----------- | --------------------------------------------------------------------------------------- |
| unset       | The list from `main` above, refreshed daily with a cached or bundled fallback.          |
| `bundled`   | Only the bundled copy. No request is made.                                              |
| a URL       | That URL instead of `main`, with the same timeout, daily refresh, check and fallback.   |
| a file path | That file, read on every list. A missing or broken file falls back to the bundled copy. |

## The format

The file has three lists, and all three must be present (an empty list is fine): `chat` (chat model nodes), `llm` (text completion nodes) and `embedding` (embedding nodes). Each entry belongs to one node, matched by the node's `name`, and holds that node's `models`. Bedrock and Vertex entries also hold `regions`.

```json
{
    "chat": [
        {
            "name": "chatOpenAI",
            "models": [
                {
                    "label": "gpt-4.1-mini",
                    "name": "gpt-4.1-mini",
                    "description": "Optional line shown under the label",
                    "input_cost": 4e-7,
                    "output_cost": 1.6e-6
                }
            ]
        }
    ],
    "llm": [],
    "embedding": []
}
```

| Field                       | Meaning                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name` (entry)              | The node's internal name, for example `chatOpenAI`, `chatAnthropic`, `awsChatBedrock`, `openAIEmbeddings`. It must match the node exactly.                                                                           |
| `label`                     | What the dropdown shows.                                                                                                                                                                                             |
| `name` (model)              | The model id sent to the provider. Copy it from the provider's model list.                                                                                                                                           |
| `description`               | Optional. A short line under the label.                                                                                                                                                                              |
| `input_cost`, `output_cost` | Optional. US dollars per token, not per thousand or per million. A price of $0.40 per million input tokens is `4e-7`. Leave both out when the price is unknown: Cuttlely then shows no cost rather than a wrong one. |
| `regions`                   | Bedrock and Vertex entries only: the regions offered in the region dropdown, each with `label` and `name`.                                                                                                           |

Keep the newest models at the top of each node's list, the order the dropdown shows them in.

## Where price estimates come from

`input_cost` and `output_cost` are the default prices. They are US dollars per token. The usage API and the Publish check turn that into US dollars per million tokens by multiplying by 1,000,000, then estimate a cost when the numbers are read. A price of $0.40 per million input tokens stays `0.0000004` in this file and is `0.4` on `GET /api/v1/model-prices`.

An organization owner can set a different input and output price for one model, in US dollars per million tokens, with `PUT /api/v1/model-prices`. `DELETE /api/v1/model-prices` clears that override and the estimate uses this file again. A model with no `input_cost` and `output_cost`, and no override, is shown as no price. It is not treated as free. Every figure that uses these prices is an estimate. The routes are in [Usage API](./usage-api.md#model-prices).

## Add a model

1. Find the node's entry in the right list (`chat`, `llm` or `embedding`). If the node has no entry yet, add one with its `name` and an empty `models` list.
2. Add the model with `label` and `name`, and `input_cost` and `output_cost` from the provider's current pricing page, converted to dollars per token.
3. Check the file still parses and is formatted:

    ```bash
    node -e "JSON.parse(require('fs').readFileSync('packages/components/models.json', 'utf8'))"
    pnpm exec prettier --check packages/components/models.json
    ```

4. Start Cuttlely from source as in [From source](../how-to/from-source.md), with `MODEL_LIST_CONFIG_JSON` set to the edited file, for example `export MODEL_LIST_CONFIG_JSON=$PWD/packages/components/models.json` before the start command. A file path is read on every list, so the running server picks up further edits without a restart. Open http://localhost:43117, open a chatflow, add the node, and open its Model Name dropdown: the new label is listed.
5. Add a line to `CHANGELOG.md` (**Added** or **Changed**), under the planned `## [X.Y.Z] - Unreleased` section when there is one, otherwise under `## [Unreleased]`, and run `pnpm verify` before the pull request. `scripts/model-list.test.mjs` checks that the file has the right shape.

Once the pull request is merged, running servers pick the model up at their next daily refresh. A server that must see it sooner can be restarted.

To retire a model the provider has shut down, remove its object. Saved flows keep the model name they were built with, so they still run while the provider accepts it.

## Review before each release

Step 2 of [Cutting a release](../releases.md#cutting-a-release) is reading `models.json` against each provider's current model and pricing pages: add the models people will look for, fix changed prices, and drop models that no longer answer.

-   Take model ids and prices only from the provider's own model, pricing and deprecation pages, or its public model list API. When a provider publishes no per-token price for a model, leave the costs out.
-   Drop a model once the provider has shut it down, or when it shuts down before the next release. Keep a deprecated model that still answers, with its retirement date in `description`. On Bedrock, keep the `(Legacy)` label and end-of-life date on models AWS lists as Legacy.
-   OpenRouter, Fireworks, Together AI and NVIDIA NIM serve hundreds of models. Their lists are a short set of popular current models; anything else can be typed on the card.
-   Check each card's default model is still in its list. `pnpm verify` fails when a default is missing or a model dropdown does not take typed names.
-   The OpenAI, Azure OpenAI and Cohere LLM (text completion) entries are empty on purpose: those providers no longer offer a completion model. `scripts/model-list.test.mjs` lists them; take one out of that list when its provider offers a completion model again.

## 1.7.6 price review

The Together AI `moonshotai/Kimi-K3` entries use the standard published rates of $3 input and $15 output per million tokens in both chat and completion lists. These are token-cost estimates; billing tiers, caching, discounts and organization overrides can change the actual cost. [Together AI pricing](https://www.together.ai/pricing).

## December 14, 2026 review

The Together AI chat and completion nodes default to `MiniMaxAI/MiniMax-M3.1-Flash` for new nodes, at $0.15 input and $0.60 output per million tokens. Together removed the previous default, `openai/gpt-oss-120b`, from serverless inference on December 9. Dedicated deployments have separate availability, and saved flows keep their selected IDs. [Together model catalog](https://docs.together.ai/docs/serverless/models), [Together retirements](https://docs.together.ai/docs/deprecations).

The new Gemini Nano Banana 3 entry stores text/thinking output rates; image output costs $30 per million tokens. DeepSeek entries use peak-hour, cache-miss rates, and `deepseek-flash` now serves V4.1 Flash 1214. OpenRouter prices reflect its public model API, which can differ from direct-provider rates. [Gemini pricing](https://aistudio.google.com/docs/pricing#gemini-nano-banana-3), [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing), [OpenRouter catalog](https://openrouter.ai/api/v1/models).

Bedrock Kimi K3.1 Pro Highspeed is excluded from this review's additions. AWS documents multi-turn Converse failures when prior reasoning is included, affecting LangChain defaults, and rejection of attached documents. The Bedrock chat node uses Converse. [AWS model card and limitations](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-moonshot-ai-kimi-k3-1-highspeed.html#model-card-moonshot-ai-kimi-k3-1-highspeed-considerations).

The Vertex list excludes Sonnet 4.5 after its December 8 shutdown and qualifies Opus 4.5 as deprecated and available only to existing customers until January 22, 2027. The Alibaba list uses Singapore pricing scope, so it excludes `qwen-turbo` after its October 10 regional retirement and records the announced 2027 retirements of retained Qwen aliases. Bedrock descriptions preserve later GovCloud dates alongside commercial-region dates. [Google partner lifecycle](https://docs.cloud.google.com/gemini/platform/models/deprecations/partner-models), [Alibaba lifecycle](https://www.alibabacloud.com/help/en/model-studio/model-depreciation), [AWS lifecycle](https://docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html).

Until the December 21, 2026 review, Together's Qwen4 Max, Qwen3.6 Plus, Qwen3.7 Max/Plus and Qwen3.8 Flash were listed as passthrough models. They require streaming and an organization administrator to enable **Prompt storage** and **Passthrough models**. This disables zero data retention: prompts and responses are stored and sent to a third-party provider. The catalog descriptions carry these conditions in both chat and completion lists. Preserving a saved model ID does not preserve provider availability; retired endpoints require migration. [Together passthrough conditions](https://docs.together.ai/docs/serverless/models#passthrough-models).

## December 21, 2026 review

Gemini Helium (`gemini-helium`) is added to the Gemini Developer API list, both Vertex AI lists, and the OpenRouter list, at $1.50 input and $7.50 output per million tokens. Azure OpenAI adds `gpt-6.3-astra`. [Gemini Helium](https://aistudio.google.com/docs/models/gemini-helium), [Gemini pricing](https://aistudio.google.com/docs/pricing#gemini-helium), [Vertex AI model versions](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/model-versions), [Vertex AI pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing), [OpenRouter catalog](https://openrouter.ai/api/v1/models), [Azure models sold by Azure](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure).

xAI `grok-build-0.1` is removed after its November 19, 2026 end of life. Together AI removes `Qwen/Qwen4-Max`, `Qwen/Qwen3.7-Plus`, `Qwen/Qwen3.8-Flash`, `Qwen/Qwen3.7-Max` and `Qwen/Qwen3.6-Plus` from both chat and completion lists after their December 18, 2026 serverless removal. Fireworks removes `accounts/fireworks/models/gpt-oss-120b`, deprecated on November 7, 2026, and new Fireworks chat and completion nodes default to `accounts/fireworks/models/kimi-k3p1-pro`. SambaNova removes `Meta-Llama-3.3-70B-Instruct`, `DeepSeek-V3.1`, `DeepSeek-V3.2`, `MiniMax-M3` and `MiniMax-M2.7` after their SambaCloud deprecation dates, adds `MiniMax-M3.1-Flash` at $0.30 input and $1.20 output and `GLM-5.3` at $2.80 input and $8.80 output per million tokens, and new SambaNova chat and completion nodes default to `MiniMax-M3.1-Flash`. Saved flows keep their selected model IDs. [xAI release notes](https://docs.x.ai/developers/release-notes), [Together retirements](https://docs.together.ai/docs/deprecations), [Fireworks gpt-oss-120b](https://app.fireworks.ai/models/fireworks/gpt-oss-120b), [SambaNova deprecations](https://docs.sambanova.ai/docs/en/models/deprecations), [SambaNova models](https://docs.sambanova.ai/docs/en/models/sambacloud-models), [SambaNova pricing](https://cloud.sambanova.ai/plans/pricing).

## December 28, 2026 review

Claude Opus 5.6 (`claude-opus-5-6`) and Claude Sonnet 5.6 (`claude-sonnet-5-6`) are GA and active, released on December 21 after that day's catalog review. The Anthropic API list adds them at $4 input and $20 output for Opus and $2 input and $10 output for Sonnet per million tokens. The Anthropic chat node offers Adaptive Thinking and Thinking Effort instead of manual Extended Thinking and Budget Tokens for these models and Claude Fable 5.2. Thinking is always on for Claude Fable 5, Fable 5.1, Fable 5.2, Opus 5.5, Opus 5.6, Sonnet 5.5 and Sonnet 5.6: the node sends adaptive thinking even when the Adaptive Thinking toggle is off and ignores saved manual thinking budgets. Enable Adaptive Thinking and choose Thinking Effort to send an explicit effort level. [Anthropic models](https://platform.claude.com/docs/en/models/overview), [Opus 5.6](https://platform.claude.com/docs/en/models/opus-5-6/overview), [Sonnet 5.6](https://platform.claude.com/docs/en/models/sonnet-5-6/overview), [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Thinking configuration](https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration).

Amazon Bedrock adds `anthropic.claude-opus-5-6` and `anthropic.claude-sonnet-5-6` at the standard global rates of $4 input and $20 output for Opus and $2 input and $10 output for Sonnet per million tokens. Opus supports the `us` and `global` inference profiles; Sonnet supports `us`, `in` and `global`. [AWS Opus 5.6 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-opus-5-6.html), [AWS Sonnet 5.6 model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-6.html), [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).

Vertex AI adds `claude-opus-5-6` and `claude-sonnet-5-6` at standard global rates of $4 input and $20 output for Opus and $2 input and $10 output for Sonnet per million tokens. With Region left blank, the Vertex AI chat node uses the global endpoint for newer Claude models, including custom model names. Opus 4.6, 4.5, 4.1 and 4, Sonnet 4.6, 4.5 and 4, and Haiku 4.5 keep the provider default; an explicit Region always takes precedence. Gemini location behavior is unchanged. [Vertex Opus 5.6](https://docs.cloud.google.com/gemini/platform/models/partner-models/claude/opus-5-6), [Vertex Sonnet 5.6](https://docs.cloud.google.com/gemini/platform/models/partner-models/claude/sonnet-5-6), [Vertex partner-model pricing](https://cloud.google.com/model-garden/partner-models/pricing).

OpenRouter adds `anthropic/claude-opus-5.6` at $4 input and $20 output and `anthropic/claude-sonnet-5.6` at $2 input and $10 output per million tokens. It also updates four existing OpenRouter prices to its public model API: `deepseek/deepseek-v4.1-flash` changes from $0.05 input and $0.48 output to $0.05 input and $0.24 output, `deepseek/deepseek-v4-pro-0813` from $0.55 input and $2 output to $1.32 input and $3.96 output, `moonshotai/kimi-k3` from $1.50 input and $7.50 output to $0.192 input and $15.90 output, and `z-ai/glm-5.3` from $0.0697 input and $1.40 output to $0.45 input and $2 output per million tokens. [OpenRouter catalog](https://openrouter.ai/api/v1/models).

CometAPI adds `claude-opus-5-6` at $3.20 input and $16 output and `claude-sonnet-5-6` at $1.60 input and $8 output per million tokens. [CometAPI Opus 5.6](https://www.cometapi.com/models/anthropic/claude-opus-5-6/), [CometAPI Sonnet 5.6](https://www.cometapi.com/models/anthropic/claude-sonnet-5-6/).

Other providers matched their official model, pricing and deprecation pages.
