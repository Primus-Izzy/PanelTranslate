# PanelTranslate user guide

Translate the text inside manga, comics and other images, right on the page. To install the
extension, see the [README](../README.md). Every setting is described on the
[how-to page](https://isrealoyarinde.com/tools/paneltranslate/).

## Set it up

1. Click the PanelTranslate icon, then the gear button. This opens the settings page.
2. Under **API Keys**, paste a key for at least one provider and click its **Test** button.
3. Under **General**, choose your **Default Target Language** and the **Engine Mode**:
   - **Classic** reads the text on your computer and sends only that text to your provider. It works
     with Google Translate, DeepL, Gemini, OpenAI and Claude.
   - **AI** sends the image to Gemini, OpenAI or Claude, which reads and translates it in one step.
     It is better at stylized lettering and vertical Japanese.
4. Click **Save Changes**.

## Translate

- **One image:** right-click it and choose **Translate with PanelTranslate**.
- **All large images on the page:** click the PanelTranslate icon, then **Translate Page**.
- **A site you read often:** right-click an empty part of the page and choose **Enable auto-translate
  for this site**, or use the **Auto-translate this site** switch in the popup. The images on that
  site are then translated as they load, and each one uses your provider quota. The same switch turns
  it off again, and **Settings > Auto-Translate Sites** lists all your sites.
- **An image on your computer:** click the PanelTranslate icon, then **Translate Local Image**. Drop
  the image on the page, click **Translate**, then **Download Result**.

When an image is done, a note along its bottom edge offers **Save**, which puts the translated image
in `Downloads/PanelTranslate`.

The first translation in Classic mode takes longer. The extension then downloads the data for reading
Japanese, English, Korean and Simplified Chinese: about 54 MB, once. It takes up about 120 MB on your
computer.

## Keyboard shortcuts

| Keys          | What they do                                           |
| ------------- | ------------------------------------------------------ |
| `Alt+Shift+Y` | Translate the image under the pointer                  |
| `Alt+Shift+U` | Turn auto-translate on or off, for this page only      |
| `Alt+Shift+O` | Switch between the original images and the translation |

On a Mac, `Alt` is the Option key. Chrome leaves a shortcut unset when another extension already uses
it: **Settings > Keyboard Shortcuts** lists the keys you have, and **Change shortcuts in Chrome**
lets you choose others.

## Settings worth knowing

- **Overlay > Overlay Opacity:** 1 hides the original text completely.
- **Overlay > Overlay Text Size:** makes translations larger or smaller.
- **Overlay > Display Mode:** draw over the image, show both side by side, or replace the image. Like
  colors and text size, a new display mode also applies to images you have already translated, at once
  and at no cost.
- **Overlay > Auto-Save Translated Pages:** saves every translated image.
- **Privacy & Data > Save Translation History:** off by default. When it is on, your last 100
  translations are kept on your device, with the addresses of the pages, and listed under **History**.
- **Usage Limits:** 100 images a day and 10 requests a minute, to protect your provider bill. 0 means
  no limit.

## If something goes wrong

| What you see                                    | What to do                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| "No translation providers configured"           | Save a key under **API Keys**.                                                                                                       |
| "No text found in this image"                   | In Classic mode, set **Engine Mode** to AI and try again.                                                                            |
| "Daily limit of 100 images reached"             | Change **Settings > Usage Limits**, or wait: the count starts again at midnight UTC.                                                 |
| A message about your quota or billing           | It comes from your provider. Check your account there, or save a key for another provider and choose it as **Translation Provider**. |
| The right-click item is missing or does nothing | Reload the page after installing or updating the extension.                                                                          |

## Privacy and help

Images and text go only to providers whose key you saved, straight from your browser. There is no
PanelTranslate server and no account. See the [privacy policy](../PRIVACY_POLICY.md).

Questions, bugs and ideas: <https://github.com/Primus-Izzy/PanelTranslate/issues>.
