# PaperPane

PaperPane is a reader for research papers and saved webpages on macOS and Linux. Click a figure, a footnote, an appendix or a citation and it opens beside the paragraph you’re reading. You can keep several things open at once without losing your place.

https://github.com/user-attachments/assets/170bb59e-ea1f-43e8-a9d6-4e505076a88e

**PaperPane 0.9.1** · [Mac (Apple silicon)](https://github.com/pleask/PaperPane/releases/download/v0.9.1/PaperPane-0.9.1-Mac-arm64.dmg) · [Linux (Debian or Ubuntu, x86-64)](https://github.com/pleask/PaperPane/releases/download/v0.9.1/paperpane_0.9.1_amd64.deb) · [Release notes and checksums](https://github.com/pleask/PaperPane/releases/tag/v0.9.1)

## Getting started

**On Debian or Ubuntu**, download the x86-64 package above and run `sudo apt install ./paperpane_0.9.1_amd64.deb` in your downloads folder. Open **PaperPane** from your applications menu, use **Open With** on a PDF or saved webpage, or run `paperpane -- paper.pdf notes.html`. Use **Ctrl** in place of **⌘** in the shortcuts below.

**On an Apple silicon Mac with macOS 13 or later**, open the disk image, drag **PaperPane** into **Applications** and open it there.

The Mac beta is ad-hoc signed and hasn’t been notarised by Apple. If macOS blocks the first launch, check the source of the download and review [Apple’s guidance](https://support.apple.com/en-gb/102445).

You can read papers and follow references without an account. The first time you open PaperPane, you’ll see a short interactive paper with invented data.

1. Click **Figure 1** and **Table 1**. The figure shows accuracy rising from 80% to 90%. The table shows why that means half as many mistakes.
2. Click **Equation (1)** to see the calculation, then **Appendix A** to check what counts as a mistake. Click a heading in the sidebar to fold it away.
3. Follow **Vaswani et al. (2017)** to read the cited paper alongside the guide. You can follow citations in that PDF too.

Use the wand in the question box to turn on [**Suggestions**](docs/reading.md#suggested-references). As you scroll the PDF, previews marked with a wand appear below your own sidebar items. Choose **Pin** to keep one at the top. Suggestions work offline and are off by default.

To try your own paper, drop it on the window or press **⌘O**. Select text or drag in either margin to open the same menu. Choose **Add to sidebar** after a margin drag to keep the original PDF layout. PaperPane remembers your place and sidebar and reloads the main PDF when you rebuild it.

![PaperPane showing a paper on the left and a question, a chart and a table from other pages on the right](docs/alongside.png)

## Saved webpages and PaperLedge

In [PaperLedge](https://github.com/pleask/PaperLedge), select a saved webpage and click **Open snapshot**. You can also drag an HTML file into PaperPane. Each document opens in its own [tab](docs/reading.md#document-tabs) and keeps its sidebar and reading position. Saved articles reflow as you resize the window, and you can read and annotate them offline.

**If Open snapshot does nothing on a Mac**, check **PaperPane → About PaperPane**. Version 0.6.3 and earlier only open PDFs. Quit PaperPane with **⌘Q**, replace it in **Applications** with the download above, then open it and try the same snapshot again. Your saved pages stay in your library.

With PaperLedge 0.5.3 or later, you can also click a page number or **Snapshot** beside a note to open its original passage. [How snapshots and folder notes work](docs/reading.md#saved-webpages-and-folder-notes).

## Taking notes

Select a passage and press **⌘N** to write beside it, or **⇧⌘H** to highlight it. You can also take notes on a figure, an equation or a paper you’re reading in the sidebar. Open **Notes** with **⇧⌘N** to search across papers, jump back to a passage or export your notes as Markdown or an annotated PDF.

PaperPane follows your system’s appearance. In dark mode, printed pages turn deep plum while figures keep their original colours. [See the notebook in dark mode](docs/reading.md#taking-notes).

## Asking about a paper

Choose **Sign in with ChatGPT** at the bottom of the sidebar to enable questions and explanations. PaperPane includes Codex and uses your own ChatGPT plan. You don’t need a separate installation or an API key.

Select an author’s name to look up their research, or a term, equation or value for an explanation. If the authors give a setting without explaining it, PaperPane can follow the citation and show you the relevant passage in the original paper. If the papers still leave a term unexplained, PaperPane searches the web for the concept and links to the pages it used.

Press **⌘K** to ask a question. Click the model name below the question box to switch between Astra 6.3, Sol 6.2, Terra 6.1 (the default) and Luna 6. With the guide open, try _How many mistakes did the new method make?_ Then ask _If it made twice as many, how would that compare with the old method?_ You can check the answer against the original pages in the sidebar.

## What leaves your computer

You can read, annotate and export local PDFs offline. PaperPane stores private notes on this computer. If you choose to share new notes, it saves a separate file beside the document. Anyone with access to that folder can read it. PaperPane keeps the notebook out of its AI requests. Opening a citation or following one during an explanation can send the cited paper’s identifier or title to a publisher, OpenAlex or arXiv to find a copy. If PaperPane can’t verify an open PDF and you’re signed in, the selected model can search for a copy using the published title. You can also attach a PDF yourself.

When you use AI, OpenAI receives your question or selection and relevant evidence, which may include text, figures and earlier answers. **Automatic explanations and web lookup are on by default after sign-in.** A web search can receive a selected author’s name and research field, or a short topic such as _linear learning rate warmup_. PaperPane visits the results to check their contents. You can disable automatic explanations before signing in. The document title menu also lets you turn off web lookup separately. See [data and account settings](docs/reading.md#model-use-and-limits) before working with sensitive papers.

## More information

- [Reading guide, shortcuts and citation lookup](docs/reading.md)
- [Building and testing on macOS and Linux](docs/development.md)
- [Report a problem](https://github.com/pleask/PaperPane/issues/new). If a citation fails, a public paper link, page number and citation label are especially useful. Please leave out private documents and credentials.
