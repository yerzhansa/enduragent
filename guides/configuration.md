# Configuration

The desktop app sets up your model, intervals.icu and Telegram in Settings. This page covers two
model options that have no control there. They live in `~/.enduragent/config/config.yaml`; restart
the app after you edit the file.

Provider-specific YAML (Claude Code CLI, the Codex agent lane) lives in [providers.md](./providers.md).

## Cheaper model for memory tidy-up

The coach periodically summarizes a conversation into structured memory ("memory tidy-up"). This runs on your chat model by default, but it is a mechanical extract-the-facts task that a cheaper model handles just as well. Set `llm.flush_model` in `config.yaml` (or the `LLM_FLUSH_MODEL` env var) to route only the tidy-up through a cheaper model while your chat replies keep the default model. When unset, the tidy-up reuses your chat model (no change). Suggested cheap models per provider: Anthropic — a haiku-class model such as `claude-haiku-5-5`; OpenAI — a mini-class model such as `gpt-5.4-mini` or `gpt-4o-mini`; Google — a flash-class model such as `gemini-2.5-flash`.

## Backup models on OpenRouter

On the OpenRouter lane you can list backup models in `config.yaml`. OpenRouter tries your `model` first. If that request fails, it tries the next model in `llm.fallback_models`, in order:

```yaml
llm:
  provider: openrouter
  model: deepseek/deepseek-v4.1-flash-1017
  fallback_models:
    - qwen/qwen4-max
```

- **When OpenRouter falls back.** By OpenRouter's [model fallback guide](https://openrouter.ai/docs/guides/routing/model-fallbacks), any error can trigger a fallback. Its examples are a prompt too long for the model, a moderation flag, rate limiting and downtime. If the last model also fails, you get that model's error.
- **What you pay.** OpenRouter bills the model that answered, at that model's price.
- **Prompt caching.** Cache markers follow your configured `model`. With an `anthropic/` or `qwen/` model, every request carries them on the coach's instructions and your latest message, and a backup that honours them caches too. With any other configured model no markers are sent, so an `anthropic/` or `qwen/` backup answers uncached.
- **What the ledger records.** When a model on your list answered any part of a reply, the usage ledger and Settings › Spending show that model, the last one if several did. Otherwise they show your configured `model`, even when OpenRouter names it differently, for example with a dated id. A call that failed keeps your configured `model`. The spend shown for an OpenRouter row is the cost OpenRouter reports.
- **Scope.**
  - The list applies to your chat model. When memory tidy-up or summaries run on your chat model (the default), they use the list too. A separate `flush_model` or `compact_model` gets no list.
  - It applies only while `provider` is `openrouter`. A list left in the file after you switch provider is ignored, and changing provider in the desktop app removes it.
  - Changing the model in the desktop app keeps the list.
