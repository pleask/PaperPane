# PaperPane

PaperPane is a PDF reader for research papers on the Mac. Click a figure, a footnote, an appendix or a citation and it opens beside the paragraph you’re reading. You can keep several things open at once without losing your place.

**[Download PaperPane for Mac](https://github.com/pleask/PaperPane/releases/download/v0.6.3/PaperPane-0.6.3-Mac-arm64.dmg)** · Apple silicon · macOS 13 or later · [Release notes and checksum](https://github.com/pleask/PaperPane/releases/tag/v0.6.3)

[![Opening the Vision Transformer diagram beside the paragraph that cites it. Click for the full demo.](docs/demo.gif)](https://github.com/pleask/PaperPane/releases/download/v0.5.1/PaperPane-demo.mp4)

**[Watch the 90-second demo](https://github.com/pleask/PaperPane/releases/download/v0.5.1/PaperPane-demo.mp4)** · MP4 with narration and captions · 25 MB

## Getting started

Open the disk image, drag **PaperPane** into **Applications** and open it there. The download includes everything you need. You can read papers and follow references without an account.

This beta is ad-hoc signed and hasn’t been notarised by Apple. If macOS blocks the first launch, check the source of the download and review [Apple’s guidance](https://support.apple.com/en-gb/102445).

The first time you open PaperPane, you’ll see a short interactive paper with invented data.

1. Click **Figure 1** and **Table 1**. The figure shows accuracy rising from 80% to 90%. The table shows why that means half as many mistakes.
2. Click **Equation (1)** to see the calculation, then **Appendix A** to check what counts as a mistake. Click a heading in the sidebar to fold it away.
3. Follow **Vaswani et al. (2017)** to read the cited paper alongside the guide. You can follow citations in that PDF too.

To try your own paper, drop it on the window or press **⌘O**. Drag down either page margin to keep part of a page exactly as it appears in the PDF. PaperPane remembers your place and sidebar and reloads the main PDF when you rebuild it.

![PaperPane showing a paper on the left and a question, a chart and a table from other pages on the right](docs/alongside.png)

## Taking notes

Select a passage and press **⌘N** to write beside it, or **⇧⌘H** to highlight it. You can also take notes on a figure, an equation or a paper you’re reading in the sidebar. Open **Notes** with **⇧⌘N** to search across papers, jump back to a passage or export your notes as Markdown or an annotated PDF.

PaperPane follows your Mac’s appearance. In dark mode, printed pages turn deep plum while figures keep their original colours. [See the notebook in dark mode](docs/reading.md#taking-notes).

## Asking about a paper

Choose **Sign in with ChatGPT** at the bottom of the sidebar to enable questions and explanations. PaperPane includes Codex and uses your own ChatGPT plan. You don’t need a separate installation or an API key.

Select a term, equation or value for an explanation. If the authors give a setting without explaining it, PaperPane can follow the citation and show you the relevant passage in the original paper. If the papers still leave a term unexplained, PaperPane searches the web for the concept and links to the pages it used.

Press **⌘K** to ask a question. With the guide open, try _How many mistakes did the new method make?_ Then ask _If it made twice as many, how would that compare with the old method?_ You can check the answer against the original pages in the sidebar.

## What leaves your Mac

You can read, annotate and export local PDFs offline. PaperPane saves your notes on this Mac and keeps them out of AI requests. Opening a citation or following one during an explanation can send the cited paper’s identifier or title to a publisher, OpenAlex or arXiv to find a copy. If PaperPane can’t verify an open PDF and you’re signed in, Terra can search for a copy using the published title. You can also attach a PDF yourself.

When you use AI, OpenAI receives your question or selection and relevant evidence, which may include text, figures and earlier answers. **Automatic explanations and web lookup are on by default after sign-in.** For a missing definition, a separate search can receive a short topic such as _linear learning rate warmup_. PaperPane visits the results to check their contents. You can disable automatic explanations before signing in. The document title menu also lets you turn off web lookup separately. See [data and account settings](docs/reading.md#model-use-and-limits) before working with sensitive papers.

## More information

- [Reading guide, shortcuts and citation lookup](docs/reading.md)
- [Building and testing the Mac app](docs/development.md)
- [Report a problem](https://github.com/pleask/PaperPane/issues/new). If a citation fails, a public paper link, page number and citation label are especially useful. Please leave out private documents and credentials.
