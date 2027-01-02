# PaperPane

PaperPane is a reader for research papers and saved webpages on macOS and Linux. Open a figure, a footnote or a cited paper beside the paragraph you’re reading.

**PaperPane 0.9.1** · [Mac (Apple silicon)](https://github.com/pleask/PaperPane/releases/download/v0.9.1/PaperPane-0.9.1-Mac-arm64.dmg) · [Linux (Debian or Ubuntu, x86-64)](https://github.com/pleask/PaperPane/releases/download/v0.9.1/paperpane_0.9.1_amd64.deb) · [Release notes and checksums](https://github.com/pleask/PaperPane/releases/tag/v0.9.1)

[Installation](#getting-started) · [Reading guide](docs/reading.md) · [Shortcuts](docs/reading.md#shortcuts) · [Build from source](docs/development.md)

## Compare a claim with the numbers

Can accuracy rise from 80% to 90% while mistakes fall by half? In the built-in guide, click **Figure 1** to keep the chart beside the claim. Open **Table 1** to see how many questions each method got wrong.

<p align="center">
  <a href="docs/suggestions.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/suggestions-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/suggestions-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/suggestions-dark.png">
      <img src="docs/suggestions.png" alt="Figure 1 stays at the top of the sidebar. A wand marks the suggested table and folded appendix below it.">
    </picture>
  </a>
</p>

[**Suggestions**](docs/reading.md#suggested-references) work offline and are off by default. Turn them on with the wand in the question box. As you scroll, figures, tables and equations appear below your own items. Sections and appendices start folded. Choose **Pin** to keep a suggestion.

## Select text for an explanation

After you [sign in with ChatGPT](docs/reading.md#chatgpt-settings) or [set up a provider](docs/providers.md), select the claim about accuracy on page 1. The sample explanation shows why the error rate halves, with Figure 1 from page 2 right below the selected words.

<p align="center">
  <a href="docs/selection.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/selection-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/selection-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/selection-dark.png">
      <img src="docs/selection.png" alt="Below the selected sentence, an explanation shows the change from one mistake in five to one in ten, with Figure 1 and a Pin explanation button.">
    </picture>
  </a>
</p>

Choose **Pin explanation** to keep the answer and its sources together. To keep just the words you selected, choose [**Add to sidebar**](docs/reading.md#using-the-sidebar). That works offline too.

## Check an answer against its source

Press **Ctrl+K** (**⌘K** on Mac) to ask a question about the paper. The sample answer below links to the table on page 3. You can check the drop from 40 mistakes to 20 while the chart on page 2 stays in view.

<p align="center">
  <a href="docs/alongside.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/alongside-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/alongside-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/alongside-dark.png">
      <img src="docs/alongside.png" alt="The sample answer links to Table 1, which shows 40 and 20 errors out of 200.">
    </picture>
  </a>
</p>

Ask a follow-up in the same box or click the model name below it to switch models. You can also [select an equation or an author’s name](docs/reading.md#chatgpt-settings) for an explanation or research profile.

## Follow a citation without losing your place

Hover over **Vaswani et al. (2017)** in the guide to see the title, authors and publication details. Click the citation to [open the paper alongside the guide](docs/reading.md#opening-cited-papers). If you already have the PDF, you can attach your copy.

<p align="center">
  <a href="docs/citation.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/citation-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/citation-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/citation-dark.png">
      <img src="docs/citation.png" alt="The citation preview for Attention Is All You Need includes the venue, arXiv identifier and Click to read action.">
    </picture>
  </a>
</p>

## Take notes that lead back to the passage

Select text and press **Ctrl+N** (**⌘N** on Mac) to write a note. Add a tag or a checklist, then [search your notebook](docs/reading.md#taking-notes) across papers. Click a page number to return to the highlighted words. You can export your notes as Markdown or save an annotated copy of the PDF.

<p align="center">
  <a href="docs/notebook.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/notebook-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/notebook-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/notebook-dark.png">
      <img src="docs/notebook.png" alt="The notebook links a calculation tagged #accuracy and a checklist to two passages on page 1.">
    </picture>
  </a>
</p>

## Read a saved article offline

Choose **Open snapshot** in [PaperLedge](https://github.com/pleask/PaperLedge) or drop an HTML file into PaperPane. The [saved page](docs/reading.md#saved-webpages-and-folder-notes) wraps to fit the window. Highlight a sentence and switch back to your PDF. Each tab remembers your place and sidebar.

<p align="center">
  <a href="docs/snapshot.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/snapshot-detail-dark.png">
      <source media="(max-width: 600px)" srcset="docs/snapshot-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="docs/snapshot-dark.png">
      <img src="docs/snapshot.png" alt="The saved article Counting stars at dusk with a highlighted observation and the original table of star counts.">
    </picture>
  </a>
</p>

## Getting started

**Debian or Ubuntu** · Download the x86-64 package and run `sudo apt install ./paperpane_0.9.1_amd64.deb` in your downloads folder. Open **PaperPane** from the applications menu or run `paperpane -- paper.pdf notes.html`.

**Mac** · On Apple silicon with macOS 13 or later, open the disk image and drag **PaperPane** into **Applications**. The app is ad hoc signed and hasn’t been notarised by Apple. If macOS blocks the first launch, verify the download and review [Apple’s guidance](https://support.apple.com/en-gb/102445).

PaperPane opens a four-page guide with invented data on first launch. To try your own paper, drop it on the window or press **Ctrl+O** (**⌘O** on Mac). Drag down either margin and choose **Add to sidebar** to keep a passage in its original layout. If you rebuild the PDF, PaperPane reloads it and looks for the same passage.

## What leaves your computer

You can read, annotate and export local documents without an account. Private notes stay on your computer. Anyone with access to the folder can read notes you choose to [save beside the document](docs/reading.md#saved-webpages-and-folder-notes). PaperPane excludes your notebook from AI requests.

Opening citations can send titles or identifiers to publishers, OpenAlex or arXiv. Questions and explanations can use your ChatGPT plan through Codex, or [a separate API or local model](docs/providers.md). The selected model can receive your question, selection, relevant passages, figures and earlier answers. **Automatic explanations and web lookup are on by default for ChatGPT.** Both start off for new provider profiles. Web searches can include an author’s name, research field or the topic of a selection. Review the [data and account settings](docs/reading.md#model-use-and-limits) before opening sensitive material.

[Report a problem](https://github.com/pleask/PaperPane/issues/new) with a public example, page number and citation label. Please leave out private documents and credentials.
