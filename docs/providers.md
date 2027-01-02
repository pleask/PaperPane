# AI providers in PaperPane

Open a paper, click its title and select **AI providers…**. You can do this while signed out of ChatGPT. Each app keeps its own profiles on this computer.

## Set up a model

1. Choose a provider and enter a model ID as it appears in your account or on your server. A display name is optional.
2. Enter the key or server address below. For an OpenAI-compatible server, select the response format it accepts.
3. Choose **Test connection**. This sends a short sample prompt that asks for a JSON response. A successful test does not check image support, search, context length or accuracy. It can incur API charges.
4. Choose **Save and use**. Use **AI model** in the title menu or the name under your question to switch models. You can return to **AI providers…** to unlock a profile, change a key, remove a profile or select ChatGPT.

| Provider                 | What to enter                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ChatGPT · Codex          | Select a built-in model, then [sign in](reading.md#chatgpt-settings). Your ChatGPT plan applies.                                                                                       |
| Anthropic · Claude       | An Anthropic API key and a model that supports structured output through Messages                                                                                                      |
| Google · Gemini          | A Gemini API key and a model ID without the models/ prefix that supports JSON schemas                                                                                                  |
| OpenAI API               | An OpenAI API key and a Chat Completions model with strict JSON schema support. API usage is billed separately.                                                                        |
| Ollama                   | A locally installed model tag and a server on this computer, usually http://127.0.0.1:11434. PaperPane checks the installed model description and rejects cloud models.                |
| OpenAI-compatible server | The API base URL including any path, for example http://127.0.0.1:1234/v1. The key is optional. Try **JSON object** or **JSON instructions only** when strict schemas are unavailable. |

Use HTTPS for remote servers. Only use servers you trust with your prompts and any key you supply. A local address can point to software that forwards requests elsewhere. Check your server’s configuration. Each provider has its own costs, terms and retention policy.

## Try it with the guide

Ask “What was the original accuracy in Table 1?” and check the excerpt under the answer. Select **80%** and choose **Explain**. If the model accepts images, add a profile with **Allow cropped PDF images** and try asking about Figure 1. Text-only profiles use available text. A selection with no readable text requires a vision model.

All models use the same local PDF index, question planner, answer checks and source links. PaperPane checks the structure and cited IDs. Check the source to judge whether a claim is supported. Small models may have trouble following the schema or fitting a long paper in context. Try a shorter selection or close extra sidebar items. PaperPane reports a failure or a missing source when it cannot complete a step. It never silently retries through another model.

## Control what is sent

- **Questions and explanations** can send the selected model your question, highlighted text, paper titles, citation details and relevant passages from the paper and sidebar. The image option allows cropped regions. **Explain selections automatically** starts off for every new provider profile. Set it separately in the title menu.
- **Conversations** remain visible in the sidebar. A model receives earlier answers only from the same profile. The built-in ChatGPT models share one history. Switching during a request changes the next request. Retrying an old question with another provider requires confirmation.
- **Follow citations** can use a locally attached or previously opened copy. **Allow public citation lookups and downloads** also permits PaperPane to send paper titles and identifiers to public indexes and publishers, including when you click a citation. This switch starts off. It does not stop requests to your selected model.
- **Web search** is optional. Choose Brave Search with its own API key, or a SearXNG base URL with JSON output enabled. The service receives a public paper title, an author’s name and field or a short topic for a definition. These may include selected words. PaperPane sends matching search results to your model, then checks the chosen links and source pages. Turn off web search when working with private material.
- **Keys** stay in this app for the session by default. If a secure system keychain is available, you can choose to remember them. After a restart, unlock a session-only profile before using it. To change a server, create a new profile and enter the key again.

## Verification

Run the following commands after installing dependencies. The UI test uses the guide, a temporary profile, a signed-out account and a loopback test server. It requires a working Electron display.

    npm run build
    node --test tests/providers.test.mjs
    node tests/provider-ui.mjs
    node tests/model-ui.mjs
