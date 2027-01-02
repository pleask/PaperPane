# Reading with PaperPane

[Download and installation](../README.md#getting-started) · [Tabs](#document-tabs) · [Sidebar](#using-the-sidebar) · [Suggestions](#suggested-references) · [Notes](#taking-notes) · [Dark mode](#dark-mode) · [Citations](#opening-cited-papers) · [Shortcuts](#shortcuts)

On Linux, use **Ctrl** for **⌘**, **Shift** for **⇧** and **Alt** for **⌥**. Press **Ctrl+/** to see the shortcuts in the app.

## Document tabs

Click **+** or press **⌘T** to choose one or more PDFs and saved webpages. You can also drop files on the main reading area. Drag tabs to rearrange them. A document that’s already open comes to the front, with its reading position, zoom, sidebar and draft question intact.

To read two documents side by side, drop the second file on the sidebar or press **⇧⌘O**. When you open a cited paper in the main pane, it gets its own tab. Switching back takes you to the paragraph where you left off.

Press **⌘W** to close the active tab or **⇧⌘T** to reopen one you closed in this window. Quitting with tabs open saves the list on this computer. PaperPane loads each document when you select it again. If you move a file, open it again from its new location.

## ChatGPT settings

Choose **Sign in with ChatGPT** at the bottom of the sidebar. Check whether you want automatic explanations, then sign in through your browser using your own ChatGPT account. Return to PaperPane when sign-in completes. To disconnect, open the document title menu, choose **ChatGPT account** and select **Sign out**. Your saved excerpts and answers remain on this computer.

Click the model name below the question box or choose **AI model** in the document title menu. You can use **Astra 6.3**, **Sol 6.2**, **Terra 6.1** (the default) or **Luna 6**. PaperPane remembers your choice across tabs and restarts. It applies to new questions, explanations and citation searches. A question already in progress finishes with the model you started it with.

**After sign-in, automatic explanations are on by default.** When you select a term, the desktop app waits 230 ms before sending the selection and relevant context to your chosen model using your ChatGPT plan. For passages over 120 characters it waits 550 ms. To keep selections local, turn off **Explain selections automatically** in the document title menu before highlighting. You can still click **Explain**.

If a paper gives a value without explaining what it controls, PaperPane can follow the citation next to it. For example, selecting **β₁ = 0.9, β₂ = 0.999** in the Vision Transformer paper can bring up the update rule in the original Adam paper. Click the source to see the passage as printed or choose **Pin explanation** to keep it alongside the answer.

Select an author’s name in the byline to look up their research. PaperPane uses the paper to help distinguish people who share a name, then checks public sources for their work. The **Web** links let you check the match. If the identity is unclear, try selecting the full name, including any initials.

For short terms such as **CLIP**, PaperPane can also look for an original paper outside the bibliography. These sources are labelled **Background**.

If the papers still leave a gap, PaperPane can search the web for the concept. For instance, an article may tell you how many steps the authors spent on **linear learning rate warmup** without explaining how the rate changes. An explanation can use a textbook for the definition and the paper for the number of steps. Links marked **Web** show you where the definition came from. Click one to review the address before opening it in your browser. Pinning the explanation keeps the source links available for follow-up questions.

These options are on by default after sign-in. In the document title menu, switch off **Search the web if needed** to restrict explanations to papers. Switch off **Look up terms in other papers** to stay within the current PDF. Closing the highlight cancels any outstanding search.

## Using the sidebar

On page 2 of the built-in guide, select the last sentence of the Figure 1 caption. Choose **Add to sidebar** to keep those words in view as you scroll to the table on page 3. You can also write a note, highlight the sentence or copy it without signing in.

<p align="center">
  <a href="selection-toolbar.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="selection-toolbar-detail-dark.png">
      <source media="(max-width: 600px)" srcset="selection-toolbar-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="selection-toolbar-dark.png">
      <img src="selection-toolbar.png" alt="Selecting the caption opens a toolbar with Add to sidebar, Note, Highlight, Explain, Ask and Copy.">
    </picture>
  </a>
</p>

- Select text in either pane. After [sign-in](#chatgpt-settings), **Ask** starts a question about the selection. If you see an [automatic explanation](../README.md#select-text-for-an-explanation), choose **Pin explanation** to keep it and its sources. If automatic explanations are off, choose **Explain** to request one.
- Click either margin to select one line or drag to select a full-width strip, even across pages. The same menu opens as when you select text. Choose **Add to sidebar** to keep the original layout, including diagrams and equations. **Copy** takes the selected words, or an image if the strip contains no selectable text. Press **Esc** to dismiss the selection.
- Hover over a figure, table or equation link to preview the crop. Click the link or the object itself to keep it in the sidebar. Click the cropped image to enlarge it.
- Hover over a linked footnote number to read the printed note. Click to keep the same crop in the sidebar. When the text or marker can’t be located, follow the link to the original page.
- Sections and appendices stop at the next heading of the same or higher level. Drag a section's scrollbar to read within it. The mouse wheel scrolls the sidebar. Use **T** for reflowed text and **View in PDF** for the original layout.

Clicking a reference or saved highlight again expands it at the top of the sidebar without duplicating it. Click an item's name to collapse or expand it, or **×** to remove it. Its page number opens the source in the main pane. Drag the divider to resize the sidebar.

### Suggested references

Suggestions are off by default. To turn them on, use the wand in the question box at the bottom of the PDF sidebar. If you’re signed out, the wand is beside **Sign in with ChatGPT**. You can also choose **Suggest references as I read** in the document title menu. PaperPane remembers your choice across papers.

When you pause scrolling, up to three references mentioned in the visible text appear at the end of the sidebar. A wand beside the title marks each suggestion. Figures, tables and equations open automatically. Sections and appendices start collapsed. Click a title to expand or collapse it.

<p align="center">
  <a href="suggestions.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="suggestions-detail-dark.png">
      <source media="(max-width: 600px)" srcset="suggestions-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="suggestions-dark.png">
      <img src="suggestions.png" alt="Figure 1 pinned above a suggested table and collapsed appendix, with the wand switch in the question box">
    </picture>
  </a>
</p>

- **Pin** moves a preview to the top of your sidebar and keeps it open or collapsed as you left it. It stays there when you scroll away or switch suggestions off. Pin a multi-page table to see all its pages.
- **×** dismisses a suggestion for this tab. Turning suggestions off and back on in the tab clears its dismissals. Turning suggestions off leaves your own items in place.
- The page number opens the source in the main pane. Use **Return** to go back to your paragraph.
- Previews change as references come into view or scroll away. They stay still while you hover over one, use its keyboard controls or enlarge it.

PaperPane uses the PDF’s links, captions and numbered references on your device. It skips destinations already in view. Scans, ambiguous numbering and unusual layouts can leave gaps. Suggestions work offline without ChatGPT. A preview becomes part of the saved sidebar and its context for Ask when you pin it. Ask can still find the same material in the main paper.

## Saved webpages and folder notes

Double-click an archived webpage in PaperLedge or open the saved HTML file in PaperPane with **⌘O**. In PaperPane 0.8 and later, the article flows continuously and wraps to the width of the window. The zoom controls change the text size. Use **Contents** to jump to a heading, click a footnote link to follow it or Shift-click to read it alongside. You can search, select text, keep excerpts in the sidebar and use Ask. Embedded images stay available offline. Site scripts, videos, forms and remote resources are disabled. The layout may differ from the live site. Use **Source** in PaperLedge to return to it.

If **Open snapshot** does nothing on a Mac, check **PaperPane → About PaperPane**. Version 0.6.3 and earlier only open PDFs. Quit PaperPane with **⌘Q**, [install the current version](../README.md#getting-started) and open the snapshot again. Your saved pages stay in your library.

When a PaperLedge folder contains a Zotero import, PaperPane reads the annotations belonging to that exact PDF or snapshot. Hover over a coloured pin, a highlight or a notebook entry to preview the comment and author. Press Escape to dismiss the preview. Click the pin or open **Notes** to read the full note. General item notes stay in the notebook. A comment whose original position is unavailable has no page link. The imported notes are read-only. You can add your own comment on the same passage.

If you annotated a saved webpage in an earlier version of PaperPane, the reader looks for the quoted text in the HTML. When it can’t identify a unique match, the note is still available in the notebook. A note saved with only a printed page number may have no corresponding position in the article.

With PaperLedge 0.5.3 and PaperPane 0.7.3 or later, click a page number or **Snapshot** in PaperLedge’s **Notes** tab to open the original passage. A purple outline identifies the linked pin. Click **Return** to go back to your previous position in the document. Page links you add with **Link page** open the requested PDF page. If the file has changed, PaperPane warns you and skips the jump.

The first time you annotate a document in a connected PaperLedge library, choose **Save beside each document** or **Keep on this computer** (**Keep on this Mac** on macOS). To change the choice for future notes, open **Notes** and use **Share new notes**. For documents outside a library, this setting applies to the individual file and starts off. Changing it leaves existing notes in their original location.

Anyone with folder access can read shared notes. PaperPane writes one JSON file per document and computer, such as `paper.pdf.paperpane-<id>.json`. Keep these files with the document when sharing a folder. The original PDF or webpage stays unchanged. PaperLedge displays these annotations in its **Notes** tab. Other readers can add their own notes without editing yours. Only the computer that wrote a folder note can edit it in PaperPane.

Folder notes are tied to the exact file contents. Keep the old copy when replacing a document with a new version. If PaperPane cannot update the folder, the edit stays on your computer. Check the file and permissions before using **Retry** in Notes. Moving a shared note to Trash removes it from the current folder file. Other readers may already have copies.

## Taking notes

In the guide, open **Figure 1**, select **80%** on the first page and press **⌘N**. The editor opens below the figure so you can keep it in sight as you write. Try typing “40 mistakes out of 200. #metrics” and adding a checklist. Choose **Preview** to tick off an item. PaperPane saves as you type. Press **⌘Enter** when you’re done.

Open **Notes** with **⇧⌘N** to see your notes in page order. Here, two highlighted passages lead to a calculation and a checklist.

<p align="center">
  <a href="notebook.png">
    <picture>
      <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="notebook-detail-dark.png">
      <source media="(max-width: 600px)" srcset="notebook-detail.png">
      <source media="(prefers-color-scheme: dark)" srcset="notebook-dark.png">
      <img src="notebook.png" alt="The Notes panel shows the #accuracy tag, a calculation and a checklist beside the highlighted passages.">
    </picture>
  </a>
</p>

- Press **⇧⌘H** to highlight a selection without writing a comment. Click the highlight or its margin marker to add one later.
- Press **⌘N** with nothing selected to write about the current page. Use the note button on a sidebar item to write about a figure, equation or passage. You can also select text in a cited PDF.
- Pick a colour or pin a note you want to come back to. The editor supports Markdown headings, emphasis, inline code, lists and checkboxes.
- Search **This paper** or **All papers** for a phrase, a quotation or a tag. **To do** shows notes with unfinished tasks. Click a note’s page link to return to its source.
- Use **Trash** to restore a deleted note or remove it permanently. Clearing the recent list leaves notes in place.

For private notes on a paper you rebuild, PaperPane tries to find the original passage even if the page number changes. Check the location after substantial edits. If the source is unavailable, you can still read the saved quotation and your comment.

### Saving a copy

Use the download button at the top of Notes to export the current search results as Markdown. Under **This paper**, **Annotated PDF** saves a separate copy of the open PDF with the matching highlights and comments. The count excludes notes on other PDFs, including those open in the sidebar. The copy keeps the paper’s original colours. Open it in Preview to read the annotations. If a signed or protected PDF can’t be annotated, use Markdown instead.

Export your private notes before clearing app data or moving to another computer. You can also export annotations on a saved webpage as a PDF of the reading copy. General document notes without page locations are included in Markdown exports. PaperPane keeps the contents of your notebook out of Ask. If you’re signed in, [automatic explanations](#chatgpt-settings) can still send the original text you select.

## Dark mode

PaperPane follows the light or dark appearance reported by your desktop. In dark mode the page uses warm, light text on a plum background. Photos and figures keep their printed colours. Unlabelled diagrams, scans and unusual layouts can be hard to distinguish from text. Open the document title menu and choose **Keep original PDF colours** to see pages as printed while the rest of the app stays dark.

## How Ask works

Press **Enter** to ask or **Shift+Enter** for a new line. Select text in either pane and press **⌘K** to ask about that passage. Questions appear in order at the bottom, each with its answer. If you scroll up while an answer is on the way, PaperPane keeps your place.

With **Table 1** open in the guide, ask “How many mistakes did the new method make?” Then try “If it made twice as many, how would that compare to the old method?” PaperPane can use the previous answer to work out what “it” means and check the numbers in the table.

1. PaperPane searches the main paper and full PDFs open in the sidebar. It also checks saved passages, sections, figures, equations, tables, margin selections and evidence from earlier answers. A saved excerpt gives access to that excerpt alone. Open the PDF to search the whole paper.
2. **Follow citations** is on by default. The model can refine the search and select up to 16 references from the main paper and open PDFs. Clear this option to skip new lookups while keeping the main paper and sidebar available.
3. The model uses previous exchanges to understand follow-ups and links its findings to PDF evidence. For method comparisons it looks for the original descriptions and any changes the citing authors made.

Each question uses the sidebar as it was when you sent it. Folded items still count. Removing a card leaves it out of future questions. A passage can still turn up in a search of the paper, or in another answer you kept. Each paper has its own conversation.

A quotation opens at the relevant lines in the original PDF, with a little surrounding text. Drag its scrollbar to read further or select words to ask a follow-up. Click the section name to read the section, the page number to open the whole PDF or **Keep passage** to save the excerpt separately. **Show text** gives you a plain-text copy. If the original PDF is unavailable, PaperPane keeps the extracted text.

## Papers in your library

Open each connected library once in PaperLedge and enable **Settings → PaperPane library links**. The matching catalogue is private to this computer.

- **Follow a citation.** PaperPane checks your chosen PDF first, then looks for a strong match in a connected library before trying other copies or a publisher. Library matches use the first PDF on a record. The original paper stays in view. With duplicate identifiers, the current library and a uniquely annotated copy can help choose the right PDF.
- **Save an article.** Choose **Save to PaperLedge…** below the sidebar title. Review the library and reference details before saving. PaperLedge stores the source paper and available citing sentence locally. **In PaperLedge** takes an existing reference to its Reading tab. The main PDF’s title menu also offers saving or opening its reading details.
- **See related papers.** Choose **Related papers in PaperLedge…** in the title menu. If **Suggest references** is on, a shortcut appears above the sidebar when matches are available. Each suggestion names a citation, shared tag or title words.

Automatic assistant searches do not consult the catalogue. When you ask a question, relevant excerpts of papers already open in your sidebar can be sent with it.

## Opening cited papers

Hover over **Vaswani et al. (2017)** in the guide to preview _Attention Is All You Need_. The preview highlights the title and shows the authors, publication details and identifiers when available. Press **Esc** to close the preview or click the citation to open the cited PDF.

PaperPane first checks for an attachment or a matching PDF you’ve opened before. It never searches unrelated folders on your computer.

When you follow a reference or ask PaperPane to follow citations, it can request a PDF from a supported publisher or look up a DOI on OpenAlex. Many papers give only authors, a title and an abbreviated venue, such as “In NeurIPS”. PaperPane can look up the title on OpenAlex and, if needed, arXiv. It also tries the title if the publisher’s DOI leads to a record with no available PDF. These searches work while signed out. It compares author names and publication dates locally to distinguish papers that share a title and checks the heading of the downloaded PDF before displaying a search result.

While a citation opens, the sidebar names the service being checked, shows download progress and tells you when the model is searching academic sites or reviewing results. Each search has its own **Cancel** button.

The public indexes limit the number of searches. If OpenAlex asks PaperPane to pause, PaperPane can still search arXiv, open direct links and use PDFs that you have already saved. If the search fails while you’re signed out, the sidebar shows when to retry.

If you’re signed in and the lookup fails, your chosen model can search for an open copy using the published title. Supported sources include arXiv, OpenReview, ACL Anthology, NeurIPS, PMLR, JMLR, CVF and selected university collections. Downloads can take up to five minutes. PaperPane stops a download after 30 seconds without progress or if it exceeds 64 MB. If you already have a copy, choose **Choose a PDF**. A **Publisher** link appears when the citation or a matching record supplies one.

## Model use and limits

The macOS and Linux packages include the native [Codex](https://github.com/openai/codex) runtime. The [Codex app server](https://developers.openai.com/codex/app-server/) manages browser authentication and keeps its own profile in the `ChatGPT` folder inside [PaperPane’s local data directory](#local-files), separate from any other Codex installation. Questions, explanations and AI searches require access to the selected model through your ChatGPT plan and count against its limits. API-key sessions are disabled. Never share your PaperPane profile or its contents.

Once you’ve signed in with automatic explanations enabled, opening a paper prepares a local Codex process. This starts no model turn and sends no paper content. Each request gets a fresh temporary thread. PaperPane closes the process after five idle minutes or when you quit.

The selected model can receive your question, selection, paper title, headings, citation details, excerpts and cropped images. Questions can also include earlier exchanges from this sidebar. Automatic explanations use the selection and its paper without sending the conversation. With reference lookup enabled, an explanation can check up to two cited papers, even for a selection of numbers, symbols or several lines of text. If the first passages leave a gap, PaperPane can search the same PDF again using more specific terms. For a short named concept it can also suggest one background paper. PaperPane checks suggested copies against the heading in the PDF. Planning and answering run with web search disabled. A public paper title or identifier can be sent to a publisher or index. A separate web search can receive a published paper title to find a PDF, an author’s name and field when you select their name, or a short topic for a definition. That topic may include the words you highlighted. PaperPane asks the planner to leave out private details and only suggest established public concepts. Turn off web lookup before reading sensitive material.

When you select a researcher’s name, PaperPane searches the web for public profiles and publications. It checks the match against the paper you’re reading. If an initial profile does not establish the connection, PaperPane can try publication records. It leaves the identity unresolved when the evidence points to more than one person. Web searches for an author receive the selected name and a broad subject area. PaperPane can also check an author index by name.

For definitions, PaperPane looks for relevant pages on a list of academic, reference and documentation sites. It requests up to three pages without cookies and uses text it can read on those pages as evidence. If none yields a relevant passage, it tries once more on other sites. This can fail on sites that require a login or JavaScript, when a site blocks access or when the term is ambiguous. As with PDF sources, check any important claim against its source.

- Questions can be up to 1,400 characters long. PaperPane includes the first 2,400 characters of a selection.
- PaperPane considers up to 48 sidebar items, favouring recent exchanges and relevant items in longer sessions. Earlier answers share a budget of 20,000 characters.
- Answers can use up to 98 excerpts (93,000 characters in total) and three PDF crops. Explanations can use one crop. When supported, definition text appears as it arrives, once the cited excerpt IDs have been checked. Only a completed explanation can be pinned.
- The model has 18 seconds per explanation attempt, 12 to plan a missing definition lookup, 20 per title search, 28 per web search for a concept or author and 24 for question planning. It has 28 seconds to write the answer, or 44 when more than four additional sources are in context. Downloads take additional time.

## Local files

PaperPane opens PDFs read-only and remembers your place, excerpts and answers per paper. When the main file changes on disk, PaperPane reloads it and looks for the same passage, falling back to the previous page and position. Files open only in the sidebar are not watched. **Clear recent list** removes other papers' saved reading state. Downloads stay in the `Sources` folder inside PaperPane’s local data directory. On macOS this directory is `~/Library/Application Support/PaperPane/`. On Linux it is `~/.config/PaperPane/`, or `$XDG_CONFIG_HOME/PaperPane/` if you set a different configuration directory.

## Shortcuts

| Action                                 | Shortcut                         |
| -------------------------------------- | -------------------------------- |
| Write about a selection or page        | ⌘N                               |
| Show notes                             | ⇧⌘N                              |
| Highlight a selection                  | ⇧⌘H                              |
| Finish editing a note                  | ⌘Enter                           |
| Bold or italic in a note               | ⌘B or ⌘I                         |
| Ask about the paper or selection       | ⌘K                               |
| Send a question or insert a line break | Enter or ⇧Enter                  |
| Jump within the main paper             | ⌘-click a link                   |
| Open documents in tabs                 | ⌘O or ⌘T                         |
| Read a second document alongside       | ⇧⌘O                              |
| Next or previous tab                   | Control-Tab or Control-Shift-Tab |
| Select a tab by position               | ⌘1–8 or ⌘9 for the last tab      |
| Move a focused tab                     | ⌥⇧← or ⌥⇧→                       |
| Close a tab or reopen a closed tab     | ⌘W or ⇧⌘T                        |
| Find text or go to a page              | ⌘F or ⌘G                         |
| Show contents, figures and tables      | ⇧⌘L                              |
| Show or hide the sidebar               | ⌘\                               |
| Zoom in, zoom out, fit width           | ⌘+, ⌘−, ⌘0                       |
| Dismiss a preview or dialogue          | Esc                              |
| Show keyboard shortcuts                | ⌘/                               |

## Scope

Missing links, unusual headings and distant captions can lead to incomplete sections or crops. Text extraction can mix columns or split words. Scans need OCR for search. Unlock password-protected PDFs first. The desktop app accepts local PDFs up to 350 MB and downloads up to 64 MB.

The only bundled PDF is the four-page guide, which uses invented data.
