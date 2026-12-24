# Customer AI routing

For exact IDs read these three short modules. Don't maintain a second inventory in prose. The admin portal has its **own** configuration; changing this repo does not update it.

| Source | Consumers and selection |
|---|---|
| [openai_client.py](../backend/app/openai_client.py) | `CHATGPT_PAID_API_KEY`. LangChain `ChatOpenAI` for automatic scene splitting, character prompt and style drafts, scene rewrites, and Studio Help. Help uses the Base text model only, with bounded history, a completion limit and no provider retries. Base and Pro split reasoning settings are independent from general drafting. `AsyncOpenAI` Images API for scenes, thumbnails, sheets and style demos. |
| [openrouter_client.py](../backend/app/openrouter_client.py) | `OPENROUTER_PAID_API_KEY`. Separate research and script constants; generation and Improvise use the same script model. Check `routes/scriptgenerationtemplate/viralscripttopicresearch.py` for response handling. |
| [openrouter_video.py](../backend/app/openrouter_video.py) | OpenRouter Video API via `httpx`, not chat. Owns the two animation models, durations, polling timeouts and download retry policy. |

**Tier mapping:** `projects.llm_model_id`, `image_model_id`, `animation_model_id` hold `base`/`pro`, not API model IDs. New projects start on Base. `routes/project/imagegeneration.py` pairs Base/Pro with low/high quality. Character sheets use the same pairing via the Pro toggle; style demos use Base. The Images API uses `images.edit` with references and `images.generate` without; results are base64. Check both orientations and the character sheet size when changing providers.

**Video:** submit the HTTPS scene image in `frame_images` as `first_frame` plus motion prompt, duration and snapshot aspect ratio. Poll the asynchronous job, then fetch the selected content URL. Preserve query parameters, support relative paths and never forward the key to storage hosts. Retry downloads separately from creating a new paid job. Check [OpenRouter video documentation](https://openrouter.ai/docs/guides/overview/multimodal/video-generation) when changing the payload.

**When changing models:** verify official capability/parameter support, inspect all constant consumers, and update labels in `AdvancedSettingsPopUp.tsx` and `GenerateCharacterSheetPopUp.tsx` where relevant. Check structured output, image editing, first-frame video, supported durations, 16:9 and 9:16 as applicable. Don't change [prices](billing.md) implicitly. Test with mocked provider responses and distinguish that from live account access. Manual workflows and saved voice settings are not backend model calls.
