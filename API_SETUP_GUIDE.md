# API Setup Guide

PanelTranslate is bring-your-own-key. Your browser calls the provider directly,
with your key, and the keys live in `chrome.storage.local` on your own machine.
You need **at least one** key; which one depends on the mode you want.

## Which key do I need?

| Provider | Classic mode | AI mode | Where to get a key |
|---|---|---|---|
| Google Translate | yes | no | [Cloud Console](https://console.cloud.google.com/) |
| DeepL | yes | no | [DeepL API](https://www.deepl.com/pro-api) |
| Gemini | yes | yes | [AI Studio](https://aistudio.google.com/apikey) |
| OpenAI | yes | yes | [Platform](https://platform.openai.com/api-keys) |
| Claude | yes | yes | [Console](https://console.anthropic.com/settings/keys) |

**Classic mode** runs Tesseract OCR locally to find the text, then sends only
that text to a translator. The provider never gets the image, and with the same
provider this costs less than AI mode.

**AI mode** sends the image itself to Gemini, OpenAI, or Claude, which reads and
translates it in one call. Noticeably better on stylized fonts, vertical text,
and hand lettering.

One key is enough. If you save several, **Translation Provider** under
**General** says which one to use:

- In Classic mode, when that provider fails, the text goes to your other
  providers in turn.
- In AI mode, the image goes to that provider if it is Gemini, OpenAI or Claude
  and has a key, and otherwise to the first of those three that has one. There
  is no second try elsewhere: if your provider is out of quota, choose another
  one under **Translation Provider**.

## Adding a key

1. Open the extension's Settings page (right-click the icon, or the popup's
   Settings button).
2. Paste the key into the matching field under **API Keys**.
3. Press **Test**. This checks the key you just typed, before saving. For
   Gemini, OpenAI and Claude it also shows the provider's own error text if the
   key is rejected, and otherwise which model the key will actually use.
4. Press **Save Changes**.

Leaving a field blank and saving removes the stored key.

## Choosing a model

Each vision provider has a model field with a sensible default, and each walks a
fallback chain if the configured model is unavailable to your key. You can leave
these alone unless you want a specific model.

| Provider | Default | Falls back through |
|---|---|---|
| Gemini | `gemini-2.5-flash` | 2.0-flash, flash-latest, 1.5-flash |
| OpenAI | `gpt-4o-mini` | gpt-4o, gpt-4.1-mini, gpt-4-turbo |
| Claude | `claude-sonnet-5-5` | haiku-5-5, haiku-4-5 (retired models such as sonnet-4-5 are skipped) |

For AI mode the model must be vision-capable. A text-only model will fail on
images while still working for Classic mode.

## Common problems

**"You exceeded your current quota" with `limit: 0`.** This is not you running
out. A limit of zero means the key's project has no allowance for that model at
all, usually because billing is not enabled on it. Enable billing on the
provider's console, or add a key for a different provider.

**"Add an API key in Settings".** No provider is configured, or the key was
typed but not saved. Check the field shows a stored key after saving.

**Key is rejected but looks right.** Google Cloud keys can carry API or referrer
restrictions that block extension use. Check the key's restrictions in the Cloud
Console. For Gemini, OpenAI and Claude, the Test button shows the provider's own
error text, which usually names the cause.

**No text detected in Classic mode.** Tesseract struggles with stylized and
hand-lettered fonts. Switch to AI mode for those pages.

## Cost control

**Usage Limits** in Settings caps how many images are translated per day (100 at
first) and how many requests are made per minute (10). 0 means no limit. These
limits do not count characters or tokens, so keep an eye on your provider's own
quota and budget settings too.

Classic mode remembers recent translations until Chrome puts the extension to
sleep, so a line that comes back soon is not paid for twice. AI mode has no such
memory: translating an image again is a new request. Changing the display mode,
the colors or the text size never costs anything.

For how to test a build, see [TESTING_NOTES.md](TESTING_NOTES.md).
