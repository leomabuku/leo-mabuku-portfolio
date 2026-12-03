# Studio assistant: routing research and operating limits

Research date: 3 December 2026. This is a capability review, not a benchmark or an account-entitlement audit. A model being documented does not prove that Leo's key can invoke it, that its free quota remains, or that a provider's marketing claim is measured performance here.

## Routing decisions

Both controls start at **Auto**. Mode is chosen conservatively from the latest request: questions use Research, evaluation uses Analysis, approaches use Planning, and direct edit requests use Implementation. Explicit mode/model selections win. Research, Analysis and Planning discard model-proposed file changes on the server. Implementation still produces a reviewable proposal, not an automatic deployment.

The model router gates configured models by free eligibility/approval, modality, estimated input size, task tier and local quota before scoring documented strengths. `_routing.ts` contains inspectable relative weights, not measured quality probabilities. Coding favours Qwen Coder and GPT-OSS; reasoning favours GPT-OSS and approved Nemotron Ultra; retrieval favours approved Command A+; vision favours eligible multimodal models; short conversation favours lightweight models. Context estimates reserve output space but are not exact token counts. Provider output limits can still truncate a very large answer.

Auto never silently adds paid-only OpenAI, Anthropic or DeepSeek endpoints. Manual paid choices remain possible when configured. NVIDIA, SambaNova, Cohere and Mistral trial endpoints require an explicit per-model Auto permission, either through Chats & shared memory or `AI_AUTO_APPROVED_MODELS`. Removing a UI permission does not override an environment approval: remove that environment entry too.

**Free-tier is not a universal no-bill guarantee.** Workers AI overages can bill on paid accounts; Gemini/Groq account plans can differ; trial providers have usage and commercial-use terms. Local call counters cannot measure account-wide token/neuron spending or calls from other applications. Keep provider-side billing controls in place. Do not enable Auto for an endpoint whose account terms are unknown.

## Catalogue review

IDs below are Studio IDs; transport IDs and conservative context ceilings live in `_lib.ts`. Some catalogue aliases intentionally retain their old Studio IDs for compatibility.

| Studio models | Suitable uses | Constraints / evidence |
| --- | --- | --- |
| `workers-gpt-oss-120b`, `groq-gpt-oss-120b` | Complex reasoning, code, analysis and research synthesis | 128K conservative input ceiling. Tool support requires application wiring. Workers Responses output needs message extraction, not reasoning extraction. [Cloudflare](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/), [Groq](https://console.groq.com/docs/model/openai/gpt-oss-120b). |
| `workers-gpt-oss-20b`, `groq-gpt-oss-20b` | Short questions, lighter reasoning and efficient replies | Smaller-model preference is a latency/cost heuristic, not a speed measurement. [Workers launch and Responses API](https://blog.cloudflare.com/openai-gpt-oss-on-workers-ai/). |
| `workers-glm-4.7-flash` | Code, instruction following, general structured work | 131K conservative context. [Cloudflare release](https://developers.cloudflare.com/changelog/post/2026-02-13-glm-4.7-flash-workers-ai/). |
| `workers-qwen3-coder` | TypeScript/code investigation and implementation proposals | Actual transport is Qwen **2.5** Coder 32B. Legacy Studio ID retained; label corrected. About 33K context makes it unsuitable for oversized evidence bundles. [Cloudflare catalogue](https://developers.cloudflare.com/workers-ai/models/). |
| `workers-llama-4-scout` | Long source retrieval, image reading and general writing | Vision is explicitly registered. 131K serving ceiling, not the larger research-model headline. [Cloudflare Scout](https://developers.cloudflare.com/workers-ai/models/llama-4-scout-17b-16e-instruct/). |
| `workers-mistral-small`, `mistral-small` | Visual inspection, writing, document extraction | Workers pins Small 3.1; hosted alias may change. Hosted trial requires approval. [Cloudflare catalogue](https://developers.cloudflare.com/workers-ai/models/), [Mistral vision](https://docs.mistral.ai/capabilities/vision). |
| `workers-llama-70b`, `sambanova-llama-70b` | General writing, summaries and source-grounded explanations | Inherited catalogue IDs, not independently exercised against Leo's accounts. Workers input ceiling remains conservatively 24K. SambaNova requires approval. |
| `workers-vision-11b` | Legacy single-image fallback | Single-image legacy payload; not used for multi-image requests. Lower vision rank than newer eligible models. Account availability unverified. |
| `gemini-flash`, `gemini-flash-lite` | Long-context, multimodal tasks; Flash for harder code/reasoning, Lite for lighter questions | Serving model aliases and free entitlement must be checked in the actual project. Do not infer Google Search grounding from a Gemini name: Studio uses its own bounded web tools. [Gemini updates](https://ai.google.dev/gemini-api/docs/whats-new-gemini-3.6), [Flash serving documentation](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/gemini/3-8-flash). |
| `nvidia-nemotron-ultra` | Planning, reasoning, demanding code/research synthesis | Up to 1M documented context, not proof every endpoint permits that input. Explicit trial-use approval required. [NVIDIA research](https://research.nvidia.com/labs/nemotron/Nemotron-3-Ultra/). |
| `nvidia-nemotron-lightning` | Efficient text, code and tool orchestration | Advertised default context 256K, maximum 1M; long calls can still fail at the account endpoint. [Model card](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b/modelcard). |
| `nvidia-glm-flash` | Multimodal code/reasoning and tool requests | Text/images, documented image-count limit and reasoning controls. Model's advertised 1M limit is not a quota guarantee. [Model card](https://build.nvidia.com/z-ai/glm-5-3-flash/modelcard). |
| `cohere-command-a-plus` | Retrieval-grounded answers, multilingual writing, agentic and visual tasks | Corrected transport `command-a-plus-05-2026`, conservative 128K input; documented 64K output maximum is not necessarily requested by this app. [Cohere announcement](https://cohere.com/blog/command-a-plus), [changelog](https://docs.cohere.com/v2/changelog). |
| `cohere-command-a` | Legacy text retrieval and writing | No authoritative evidence found in this review that its March 2025 ID has retired. Retained as approval-only instead of inventing a retirement date. Shared account quota can be stricter than Studio's per-model estimate. |
| `sambanova-deepseek-v31` | Legacy code and reasoning option | November retirement claims could not be established from official documentation. Retained as approval-only, with runtime failures exposed/cooldown, not silently replaced by an unverified ID. [Official deprecations](https://docs.sambanova.ai/docs/en/models/deprecations). |
| `openrouter-free` | Opportunistic free text fallback | Underlying model changes; cannot promise a fixed quality, context or latency. Studio conservatively treats this router as text-only. [Free router](https://openrouter.ai/openrouter/free). |
| `openrouter-gemma` | Free multimodal reasoning, writing and code | `google/gemma-4-31b-it:free`, 262K documented context. Endpoint availability and shared quotas vary. [Model page](https://openrouter.ai/google/gemma-4-31b-it:free). |
| `deepseek-chat`, `claude-sonnet`, `claude-haiku`, `openai-terra` | Manual configured endpoints only | Paid-only catalogue entries, excluded from Auto. Inherited version aliases have **not** been independently verified by this free-model review. Do not describe them as connected/working without an actual successful call. |

## Images, formatting and documents

All text providers use the same Markdown renderer: headings, paragraphs, lists, code, links and tables. DOMPurify removes active model HTML, embedded images, handlers and unsafe links. Code/tables scroll inside the message and can receive keyboard focus. Longer answers are allowed, but bounded for transport and UI safety.

A text model can request an image but cannot claim one has already been generated. An explicit **Generate** click invokes Workers AI `@cf/black-forest-labs/flux-1-schnell`, four steps, with a 2,048-character prompt and a JPEG signature check. [Official Flux documentation](https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/). It may consume a billable Workers AI allowance. The local ten-attempt daily allowance is reserved atomically in D1 before the provider call. An image is saved to R2 when bound, otherwise returned for the current session. It is not automatically placed on a public page.

Documents support Markdown, text, JSON, CSV, inert downloaded HTML source, real multipage PDF and DOCX. Binary documents are built locally using lazy-loaded libraries, not fake extensions or provider-generated binary. PDF uses the bundled DM Sans font; unsupported glyphs cause an honest error instead of silent corruption. DOCX/Markdown preserve text when PDF's font is insufficient. Complex original layout is not reproduced. Native XLSX, audio, video, arbitrary executable code and unrestricted file creation are not implemented.

## Evidence and trust boundaries

Opening Assistant checks GitHub head/tree and live portfolio automatically. Every message checks again and reads a bounded set of relevant files. It does **not** continuously watch the site, understand every repository file, verify deployment merely from a commit, or run proposed code. Stale maps and failed reads remain labelled. Follow-up source reads are tied to a known commit and safe source paths.

Tools have at most two follow-up rounds per chat request and three requests per round. Web search is best effort, key-free HTML search, not a guaranteed search service or native provider grounding. Page reads accept public HTTPS text only, use DNS screening, forbid credentials/IP literals/alternate ports/redirects, and cap bytes/time. A model can only read exact owner-supplied URLs or links observed in search/page results. These measures reduce SSRF and exfiltration risk; DNS preflight is not connection pinning and lexical query filters are not a mathematical confidentiality guarantee. Do not put secrets in chats, approved memory, attachments or public source files.

Provider attempts are capped at five with an inter-model time budget and temporary failure cooldown. This is not a strict overall wall-clock timeout: a provider's tool rounds and infrastructure timeouts can extend a request. Vision chains never append a text-only fallback. No model is allowed to merge its own proposal.

## Follow-up: shared web services and official lifecycle discovery

The follow-up now adds explicit opt-in server-side Brave Search, SearchAPI.io fallback and Firecrawl extraction to the same tools used by every model. Official references checked for this wiring:

- [Brave quickstart](https://api-dashboard.search.brave.com/documentation/quickstart): Web Search uses `X-Subscription-Token`; LLM Context is also available but this implementation uses ordinary ranked search. Account activation/free credits do not establish unlimited free usage.
- [SearchAPI.io Google API](https://www.searchapi.io/docs/google): structured Google organic results are the backup, not an additional query issued alongside every Brave request.
- [Firecrawl Scrape](https://docs.firecrawl.dev/features/scrape) and [API reference](https://docs.firecrawl.dev/api-reference/endpoint/scrape): Markdown and links extraction; the target-page `metadata.statusCode` must be checked separately from the API's HTTP 200. Credits and advanced extraction options can cost money.
- [OpenRouter official model catalogue](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties): exposes pricing, input/output modalities, context, endpoints and optional `expiration_date`; supports offset/limit pagination. This makes it a suitable first adapter for safe scheduled lifecycle checks, not proof that every provider exposes equivalent retirement data.

Runtime model additions are restricted to that known OpenRouter transport, explicit `:free` routes with zero supplied price dimensions, recent official metadata and successful bounded text/JSON probes. Unknown/paid prices, incompatible modalities, malformed expiry dates and failed probes never enable a candidate. The catalogue source and probe are fixed in code; a model or scraped page cannot select another API endpoint or grant itself permissions. Model changes update a D1 registry, not the site's source code or publish gates. See the setup guide for exact variables and expiry limits.
